<?php
declare(strict_types=1);
namespace StudPulse\Http;
use StudPulse\Bars\{BarsGroupCode, BarsOfficialAdapter, BarsSections, BarsStatistics, ProviderFactory, ProviderResult, RatingHistory};
use StudPulse\Database\DB;
use StudPulse\Domain\{Access, ControlAssessments, GroupRating, GroupRatingReport, Input, LessonLibrary};
use StudPulse\Security\{Auth, RateLimit};
use StudPulse\Integrations\{Calendar, MpeiSchedule, ScheduleSubgroups};
/**
 * Обслуживает учебные экраны StudPulse через настроенный провайдер БАРС и РУЗ.
 */
final class StudyController
{
    public function campus(Auth $a): array
    {
        return [
            'items' => require ROOT . '/config/campus.php',
            'source' => 'План кампуса НИУ МЭИ и OpenStreetMap',
            'verifiedAt' => '2026-11-14',
            'mapProvider' => 'openfreemap',
        ];
    }
    public static function range(): array
    {
        $tz = new \DateTimeZone('Europe/Moscow');
        $today = (new \DateTimeImmutable('now', $tz))->format('Y-m-d');
        $from = $_GET['from'] ?? $today;
        $to = $_GET['to'] ?? $from;
        foreach ([$from, $to] as $s) {
            if (
                !is_string($s)
                || !preg_match('/^\d{4}-\d{2}-\d{2}$/', $s)
                || !($d = \DateTimeImmutable::createFromFormat('!Y-m-d', $s, $tz))
                || $d->format('Y-m-d') !== $s
            ) {
                throw new ApiError(422, 'INVALID_RANGE', 'Некорректный диапазон дат');
            }
        }
        $start = new \DateTimeImmutable($from, $tz);
        $end = (new \DateTimeImmutable($to, $tz))->modify('+1 day');
        if ($end <= $start || $end > $start->modify('+92 days')) {
            throw new ApiError(422, 'INVALID_RANGE', 'Диапазон не более 92 дней');
        }
        return [
            $start->setTimezone(new \DateTimeZone('UTC'))->format('Y-m-d H:i:s'),
            $end->setTimezone(new \DateTimeZone('UTC'))->format('Y-m-d H:i:s'),
        ];
    }
    public function schedule(Auth $a): mixed
    {
        [$from, $to] = self::range();
        $provider = ProviderFactory::make($a);
        if (($_GET['journal'] ?? '') === '1') {
            $a->require('headman:write');
            $group = $a->journal();
            if ($provider instanceof BarsOfficialAdapter) {
                return ScheduleSubgroups::combineParallel(MpeiSchedule::forGroup($group['canonical_code'], $from, $to));
            }
        }
        $user = $a->user['id'];
        $scope = $a->apiToken ? null : GroupRating::scope($user);
        if ($provider instanceof BarsOfficialAdapter || $scope !== null) {
            [$events, $selection] = $scope === null ? [[], ScheduleSubgroups::selection($user)]
                : ControlAssessments::forUser($scope, $user, $from, $to);
            $data = $scope === null ? $provider->getMySchedule($from, $to, true)
                : MpeiSchedule::forGroup($scope['canonical_code'], $from, $to);
            $schedule = ScheduleSubgroups::filter(LessonLibrary::mark($a, $data), $selection);
            if ($scope === null) {
                return self::offlineSchedule($a, ScheduleSubgroups::combineParallel($schedule, preserveMaterials: true));
            }
            $aliases = [];
            if ($events && BarsGroupCode::key($schedule->details['group'] ?? '') === BarsGroupCode::key($scope['canonical_code'])) {
                $aliases = GroupRatingReport::subjectIds(GroupRatingReport::subjectCatalog($scope));
            } else {
                $events = [];
            }
            $schedule = ControlAssessments::schedule($events, $schedule, $aliases, $from, $to);
            return self::offlineSchedule($a, ScheduleSubgroups::combineParallel($schedule, preserveMaterials: true));
        }
        return self::offlineSchedule($a, $provider->getMySchedule($from, $to));
    }
    public function lectureNumber(Auth $a): array
    {
        $reference = Input::text($_GET, 'lesson', 3000);
        $lesson = LessonLibrary::resolve($a, $reference);
        $scope = LessonLibrary::scope($a);
        if (!$scope) {
            return ['number' => null];
        }
        $term = DB::one('SELECT begins_at FROM terms WHERE id=?', [$scope['term_id']]);
        $provider = ProviderFactory::make($a);
        if (!$term || !$provider instanceof BarsOfficialAdapter) {
            return ['number' => null];
        }
        $utc = new \DateTimeZone('UTC');
        $start = (new \DateTimeImmutable($term['begins_at'], new \DateTimeZone('Europe/Moscow')))->setTimezone($utc);
        $target = new \DateTimeImmutable($lesson['start_at'], $utc);
        if ($target < $start || $target > $start->modify('+8 months')) {
            return ['number' => null];
        }
        RateLimit::check('lecture-number:' . $a->user['id'], 12, 60);
        $schedule = $provider->getMySchedule($start->format('Y-m-d H:i:s'), $target->modify('+1 second')->format('Y-m-d H:i:s'));
        if (!empty($schedule->details['stale'])) {
            return ['number' => null];
        }
        $starts = [];
        $title = mb_strtolower(trim($lesson['subject_title']));
        foreach ($schedule->items as $item) {
            if (
                ($item['status'] ?? null) === 'cancelled'
                || mb_strtolower(trim($item['subject_title'])) !== $title
                || !preg_match('/(?:^|\s)лекц/ui', $item['class_type'] ?? '')
            ) {
                continue;
            }
            $key = (new \DateTimeImmutable($item['start_at'], $utc))->getTimestamp();
            if ($key <= $target->getTimestamp()) {
                $starts[$key] = true;
            }
        }
        return ['number' => isset($starts[$target->getTimestamp()]) ? count($starts) : null];
    }
    private static function offlineSchedule(Auth $a, ProviderResult $schedule): ProviderResult
    {
        return new ProviderResult(
            $schedule->items,
            $schedule->source,
            $schedule->observedAt,
            [...$schedule->details, 'offlineContext' => $a->offlineContext()]
        );
    }
    public function subgroups(Auth $a): array
    {
        $provider = ProviderFactory::make($a);
        if (!$provider instanceof BarsOfficialAdapter) {
            return ['items' => []];
        }
        $start = new \DateTimeImmutable('monday this week', new \DateTimeZone('Europe/Moscow'));
        $utc = new \DateTimeZone('UTC');
        $from = $start->modify('-14 days')->setTimezone($utc)->format('Y-m-d H:i:s');
        $to = $start->modify('+28 days')->setTimezone($utc)->format('Y-m-d H:i:s');
        return ScheduleSubgroups::options($provider->getMySchedule($from, $to, true));
    }
    public function ruzTeacher(Auth $a): ProviderResult
    {
        [$from, $to] = self::range();
        if (strtotime($to) - strtotime($from) > 7 * 86400) {
            throw new ApiError(422, 'INVALID_RANGE', 'Выберите одну учебную неделю.');
        }
        RateLimit::check('ruz-teacher:' . $a->user['id'], 20, 300);
        return MpeiSchedule::forTeacher(Input::text($_GET, 'name', 120), $from, $to);
    }
    public function subjects(Auth $a): array
    {
        $m = $a->membership;
        if ($m === null) {
            return ['items' => []];
        }
        $favorites = json_decode(
            DB::one('SELECT preferences FROM user_preferences WHERE user_id=?', [$a->user['id']])['preferences'] ?? '{}',
            true
        )['favorites'] ?? [];
        $items = DB::all(
            'SELECT s.* FROM subjects s WHERE s.group_id=? AND s.term_id=? AND s.archived_at IS NULL ORDER BY s.title',
            [$a->membership['group_id'], $a->membership['term_id']]
        );
        foreach ($items as &$item) {
            $item['favorite'] = in_array($item['id'], $favorites, true) || in_array($item['title'], $favorites, true);
        }
        unset($item);
        return ['items' => $items];
    }
    public function subject(Auth $a, string $id): array
    {
        $s = Access::subject($a, $id);
        $s['topics'] = json_decode($s['topics'] ?? '[]', true);
        $s['assessments'] = DB::all('SELECT * FROM assessments WHERE subject_id=?', [$id]);
        return $s;
    }
    public function grades(Auth $a): ProviderResult
    {
        $provider = ProviderFactory::make($a);
        $term = $a->membership['term_id'] ?? '';
        $grades = $provider instanceof BarsOfficialAdapter
            ? $provider->getGradesAndAssessments($term, $this->fresh($a, 'grades'))
            : $provider->getGradesAndAssessments($term);
        return ($_GET['view'] ?? '') === 'cards' ? self::gradeCards($grades) : $grades;
    }
    public function decideExamAuto(Auth $a, Request $r): array
    {
        $a->browserOnly();
        $course = $r->body['courseId'] ?? null;
        $offer = $r->body['offer'] ?? null;
        $decision = $r->body['decision'] ?? null;
        if (count($r->body) !== 4 || ($r->body['confirm'] ?? null) !== true
            || !in_array($decision, ['accept', 'decline'], true)
            || !is_string($course) || !preg_match('/^[a-f0-9]{64}$/D', $course)
            || !is_string($offer) || !preg_match('/^[a-f0-9]{64}$/D', $offer)) {
            throw new ApiError(422, 'BARS_AUTO_INPUT', 'Подтвердите предложение в карточке дисциплины.');
        }
        RateLimit::check('bars-auto:' . $a->user['id'], 6);
        $grades = $this->bars($a)->decideExamAuto($course, $offer, $decision);
        $actual = array_column($grades->details['subjects'], 'exam_auto', 'id')[$course]['status'] ?? null;
        return [
            'confirmed' => $actual === ($decision === 'accept' ? 'accepted' : 'declined'),
            'decision' => $decision, 'actualStatus' => $actual, 'grades' => self::gradeCards($grades),
        ];
    }
    /** Проекция для карточек после обработки истории, рейтинга и календаря полной ведомости. */
    private static function gradeCards(ProviderResult $grades): ProviderResult
    {
        $details = $grades->details;
        $courses = array_column($details['subjects'] ?? [], null, 'id');
        $rows = [];
        foreach ($grades->items as $index => $item) {
            $id = $item['course_id'] ?? '';
            $key = $item['assessment_id'] ?? $index;
            if (!isset($courses[$id], $item['kind'], $item['assessment_title'])) {
                $rows[$key] = $item;
                continue;
            }
            if (isset($item['subject_id'])) {
                $courses[$id]['subject_id'] = $item['subject_id'];
            }
            $row = ['course_id' => $id, 'assessment_title' => $item['assessment_title'], 'kind' => $item['kind']];
            foreach (['grade_state', 'graded', 'marked_at', 'week', 'week_start', 'week_end', 'weight', 'max_score'] as $field) {
                if (isset($item[$field])) {
                    $row[$field] = $item[$field];
                }
            }
            $score = $item['display_score'] ?? $item['raw_score'] ?? null;
            if (!isset($item['marked_at']) && !empty($item['marked_time'])) {
                $row['marked_time'] = $item['marked_time'];
            }
            if ($score !== null) {
                $row['display_score'] = $score;
            }
            // Исходный текст нужен для пересдач и для неоднозначных записей старого кеша.
            $source = $item['source_score'] ?? '';
            if ($source !== '' && ($source !== $score || !array_key_exists('graded', $item))) {
                $row['source_score'] = $source;
            }
            if (!empty($item['control_closed']) || !empty($item['control_event']['completed'])) {
                $row['control_closed'] = true;
            }
            if (!empty($item['control_event']['cancelled'])) {
                $row['graded'] = false;
                $row['cancelled'] = true;
                $row['control_closed'] = true;
            }
            if (($item['source_weight'] ?? '') !== '' && $item['source_weight'] !== ($item['weight'] ?? '') . '%') {
                $row['source_weight'] = $item['source_weight'];
            }
            if (!isset($item['max_score']) && !isset($item['week']) && !empty($item['source_maximum'])) {
                $row['source_maximum'] = $item['source_maximum'];
            }
            $rows[$key] = $row;
        }
        $details['subjects'] = array_values($courses);
        return new ProviderResult(array_values($rows), $grades->source, $grades->observedAt, $details);
    }
    public function rating(Auth $a): ProviderResult
    {
        $provider = ProviderFactory::make($a);
        $term = $a->membership['term_id'] ?? '';
        $force = $this->fresh($a, 'rating');
        $grades = null;
        if ($provider instanceof BarsOfficialAdapter) {
            try {
                $grades = $provider->getGradesAndAssessments($term, $force, calendar: false);
            } catch (ApiError $error) {
                if ($error->status === 401) {
                    throw $error;
                }
            }
        }
        $result = $provider instanceof BarsOfficialAdapter ? $provider->getRating($term, $force) : $provider->getRating($term);
        $rating = BarsStatistics::rating($result);
        $gradeTime = $grades?->observedTime();
        $ratingTime = $result->observedTime();
        if (
            $rating['semester'] === ''
            && $gradeTime
            && $ratingTime
            && empty($grades->details['stale'])
            && abs($gradeTime->getTimestamp() - $ratingTime->getTimestamp()) <= 120
        ) {
            $rating['semester'] = BarsStatistics::semesterKey($grades->details['semester'] ?? '');
        }
        $user = $a->user['id'];
        $history = RatingHistory::history($user, $rating['semester'], $result, $rating);
        $details = [...$result->details, ...$rating, 'history' => $history];
        $cards = ($_GET['view'] ?? '') === 'cards' && !empty($rating['metrics']);
        if ($cards) unset($details['blocks']);
        return new ProviderResult($cards ? [] : $result->items, $result->source, $result->observedAt, $details);
    }
    public function attendance(Auth $a): ProviderResult
    {
        $provider = ProviderFactory::make($a);
        $term = $a->membership['term_id'] ?? '';
        $result = $provider instanceof BarsOfficialAdapter ? $provider->getAttendance($term, $this->fresh($a, 'attendance')) : $provider->getAttendance($term);
        $details = $result->details;
        $details['attendance'] ??= BarsStatistics::attendance($details['blocks'] ?? []);
        if (($_GET['view'] ?? '') === 'cards'
            && (!empty($details['attendance']['summaryAvailable']) || !empty($details['attendance']['detailsAvailable']))) {
            unset($details['blocks']);
        }
        return new ProviderResult($result->items, $result->source, $result->observedAt, $details);
    }
    public function attendanceQr(Auth $a, #[\SensitiveParameter] Request $r): array
    {
        $a->browserOnly();
        $raw = $r->body['raw'] ?? null;
        if (!is_string($raw)) {
            throw new ApiError(422, 'BARS_QR_INVALID', 'Отсканируйте QR-код БАРС МЭИ.');
        }
        RateLimit::check('bars-qr:' . $a->user['id'], 8);
        $result = $this->bars($a)->verifyAttendanceQr($raw);
        return [
            'confirmed' => ($result->details['confirmed'] ?? false) === true,
            'confirmedAt' => $result->observedAt,
            ...array_intersect_key(
                $result->details,
                array_flip(
                    [
                        'alreadyConfirmed',
                        'subject',
                        'event',
                        'teacher',
                        'eventDate',
                        'registrationDate',
                    ]
                )
            ),
        ];
    }
    private function fresh(Auth $a, string $resource): bool
    {
        if (($_GET['fresh'] ?? '') !== '1') {
            return false;
        }
        RateLimit::check('refresh:' . $resource . ':' . $a->user['id'], 1, 30);
        return true;
    }
    public function barsSections(Auth $a): ProviderResult
    {
        return $this->bars($a)->sections();
    }
    public function barsSection(Auth $a): ProviderResult
    {
        $id = $_GET['section'] ?? '';
        if (!is_string($id)) {
            throw new ApiError(422, 'BARS_SECTION_UNKNOWN', 'Выберите вкладку БАРС.');
        }
        BarsSections::authorize($a, $id);
        $result = $this->bars($a)->section($id);
        if ($id !== 'profile') {
            return $result;
        }
        return new ProviderResult(
            $result->items,
            $result->source,
            $result->observedAt,
            [...$result->details, 'avatarVersion' => $a->user['avatar_version'] ?? null]
        );
    }
    private function bars(Auth $a): BarsOfficialAdapter
    {
        $provider = ProviderFactory::make($a);
        if (!$provider instanceof BarsOfficialAdapter) {
            throw new ApiError(503, 'BLOCKED_EXTERNAL', 'Для кабинета нужен профиль БАРС.');
        }
        return $provider;
    }
    public function teacher(Auth $a, string $id): array
    {
        $m = $a->group();
        $teacher = DB::one(
            'SELECT DISTINCT t.* FROM teachers t JOIN lesson_teachers lt ON lt.teacher_id=t.id JOIN class_meetings c ON c.id=lt.meeting_id WHERE t.id=? AND c.group_id=? AND c.term_id=?',
            [$id, $m['group_id'], $m['term_id']]
        );
        if (!$teacher) {
            throw new ApiError(404, 'NOT_FOUND', 'Преподаватель не найден');
        }
        [$from, $to] = self::range();
        return [
            'teacher' => $teacher,
            'schedule' => ProviderFactory::make($a)->getTeacherSchedule($id, $from, $to),
        ];
    }
    public function room(Auth $a, string $id): array
    {
        $m = $a->group();
        $room = DB::one(
            'SELECT DISTINCT r.*,b.name AS building_name,b.address,b.lat,b.lon,b.location_verified AS building_verified FROM rooms r JOIN buildings b ON b.id=r.building_id JOIN class_meetings c ON c.room_id=r.id WHERE r.id=? AND c.group_id=? AND c.term_id=?',
            [$id, $m['group_id'], $m['term_id']]
        );
        if (!$room) {
            throw new ApiError(404, 'NOT_FOUND', 'Аудитория не найдена');
        }
        return $room;
    }
    public function syncStatus(Auth $a): array
    {
        return [
            'provider' => $this->providerState($a),
            'capabilities' => ProviderFactory::make($a)->capabilities(),
            'runs' => DB::all(
                'SELECT id,provider,resource,trigger_type,started_at,ended_at,status,rows_changed,error_code,redacted_message FROM sync_runs WHERE user_id=? ORDER BY started_at DESC LIMIT 30',
                [$a->user['id']]
            ),
        ];
    }
    private function providerState(Auth $a): string
    {
        return $a->publicUser()['barsConnected'] ?? false ? 'connected' : 'disconnected';
    }
    public function refresh(Auth $a, ?Request $request = null): array
    {
        RateLimit::check('sync:' . $a->user['id'], 1, 300);
        $p = ProviderFactory::make($a);
        if ($p instanceof BarsOfficialAdapter) {
            $a->require('grades:read');
            $grades = $p->getGradesAndAssessments($a->membership['term_id'] ?? '', true);
            $stale = !empty($grades->details['stale']);
            $message = $stale ? 'БАРС сейчас недоступен. Показаны последние полученные оценки.' : 'Оценки и КМ получены из БАРС.';
            DB::run(
                "INSERT INTO sync_runs(id,user_id,provider,resource,trigger_type,ended_at,status,rows_changed,redacted_message) VALUES(?,?,'bars','grades','manual',UTC_TIMESTAMP(6),?,?,?)",
                [
                    DB::id(),
                    $a->user['id'],
                    $stale ? 'stale' : 'success',
                    $stale ? 0 : count($grades->items),
                    $message,
                ]
            );
            $response = ['status' => $stale ? 'stale' : 'connected', 'message' => $message];
            if (!$stale && ($request?->body['view'] ?? null) === 'cards') {
                $response['grades'] = self::gradeCards($grades);
            }
            return $response;
        }
        DB::run(
            "INSERT INTO sync_runs(id,user_id,provider,resource,trigger_type,ended_at,status,error_code,redacted_message)
            VALUES(?,?,'bars','all','manual',UTC_TIMESTAMP(6),'blocked','BLOCKED_EXTERNAL','Подключение не настроено')",
            [DB::id(), $a->user['id']]
        );
        return [
            'status' => 'BLOCKED_EXTERNAL',
            'message' => 'БАРС не подключён; запросов в университет не было.',
        ];
    }
    public function ics(Auth $a): never
    {
        [$from, $to] = self::range();
        $meetings = ProviderFactory::make($a)->getMySchedule($from, $to)->items;
        $homework = [];
        if (($_GET['homework'] ?? '') === '1') {
            $a->require('homework:read');
            [$scope, $params] = Access::homeworkScope($a);
            $homework = DB::all(
                "SELECT h.* FROM homework h WHERE $scope AND h.deleted_at IS NULL AND h.due_at>=? AND h.due_at<?",
                [...$params, $from, $to]
            );
        }
        header('Content-Type: text/calendar; charset=utf-8');
        header('Content-Disposition: attachment; filename="studpulse.ics"');
        header('Cache-Control: private, no-store');
        echo Calendar::export($meetings, $homework);
        exit;
    }
}
