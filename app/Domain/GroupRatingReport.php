<?php
declare(strict_types=1);
namespace StudPulse\Domain;
use StudPulse\Bars\{BarsClient, BarsJournal, BarsOfficialAdapter, BarsStatistics};
use StudPulse\Config;
use StudPulse\Database\DB;
use StudPulse\Http\{ApiError, Request};
use StudPulse\Security\Auth;
/**
 * Собирает групповой рейтинг из официальных ведомостей и связанных учебных данных.
 */
final class GroupRatingReport
{
    private const REFRESH_SECONDS = 900;
    private const RETRY_SECONDS = 120;
    public static function get(array $scope): ?array
    {
        $report = DB::one(
            "SELECT r.roster,r.report_at,r.checked_at,r.last_error,r.source_role,r.source_user_id,
                EXISTS(SELECT 1 FROM provider_connections c JOIN provider_credentials s ON s.connection_id=c.id
                    WHERE c.user_id=r.source_user_id AND c.provider='bars' AND c.connection_status='connected'
                    AND s.expires_at>UTC_TIMESTAMP(6)) AS source_connected
            FROM group_rating_reports r WHERE r.group_id=? AND r.term_id=?",
            [$scope['group_id'], $scope['term_id']]
        );
        if ($report !== null) {
            $report['roster'] = self::entries($report);
        }
        return $report;
    }
    public static function status(?array $report): array
    {
        $error = $report['last_error'] ?? null;
        $reportAt = $report['report_at'] ?? null;
        $hasGrades = self::hasScores($report ? self::entries($report) : []);
        $state = match ($error) {
            'BARS_LOGIN_REQUIRED' => 'auth',
            'BARS_GROUP_REPORT_ACCESS' => 'no_source',
            'BARS_GROUP_REPORT_FORMAT', 'BARS_GROUP_REPORT_PERIOD', 'BARS_GROUP_ROSTER' => 'format',
            'BARS_GROUP_REPORT_INCOMPLETE' => 'partial',
            null => match (true) {
                $reportAt === null => 'pending',
                !$hasGrades => 'empty',
                strtotime($reportAt . ' UTC') <= time() - self::REFRESH_SECONDS
                    => !empty($report['source_user_id']) && empty($report['source_connected']) ? 'auth' : 'stale',
                default => 'ready',
            },
            default => 'unavailable',
        };
        return [
            'state' => $state,
            'hasGrades' => $hasGrades,
            'sourceRole' => $report['source_role'] ?? null,
            'checkedAt' => empty($report['checked_at']) ? null : gmdate('c', strtotime($report['checked_at'] . ' UTC')),
            'reportAt' => $reportAt === null ? null : gmdate('c', strtotime($reportAt . ' UTC')),
        ];
    }
    public static function due(?array $report, bool $force = false): bool
    {
        if ($report === null) {
            return true;
        }
        $now = time();
        if (strtotime($report['checked_at'] . ' UTC') > $now - self::RETRY_SECONDS) {
            return false;
        }
        return $force || !empty($report['last_error']) || !$report['report_at']
            || strtotime($report['report_at'] . ' UTC') <= $now - self::REFRESH_SECONDS;
    }
    public static function refresh(array $scope, Auth $actor, bool $force = false): ?string
    {
        return self::synchronize($scope, [static fn() => self::fetch($scope, $actor, microtime(true) + 34)], $force);
    }
    /**
     * Групповой замок охватывает выбор источника, получение и сохранение ведомости. Ручная попытка
     * без подтверждённых полномочий не может изменить статус группы или отодвинуть её обновление.
     */
    private static function synchronize(array $scope, iterable $sources, bool $force = false, bool $background = false): ?string
    {
        $lock = 'rating-report:' . substr(hash('sha256', $scope['group_id'] . ':' . $scope['term_id']), 0, 40);
        if (!(int) (DB::one('SELECT GET_LOCK(?,0) AS acquired', [$lock])['acquired'] ?? 0)) {
            return 'Ведомость группы уже обновляется.';
        }
        try {
            $previous = self::get($scope);
            if (!self::due($previous, $force)) {
                return null;
            }
            $failure = null;
            $partial = null;
            $oldEntries = $previous === null ? [] : self::entries($previous);
            foreach ($sources as $fetch) {
                try {
                    $attempt = $fetch();
                } catch (ApiError $error) {
                    self::logFailure($error->errorCode, $error->status);
                    if (!$background) {
                        throw $error;
                    }
                    if ($failure === null || $failure === 'BARS_GROUP_REPORT_ACCESS') {
                        $failure = self::reportError($error);
                    }
                    continue;
                }
                if ($attempt['error'] === null && self::lostGrades($oldEntries, $attempt, $scope)) {
                    $attempt['error'] = 'BARS_GROUP_REPORT_INCOMPLETE';
                }
                if ($attempt['error'] === null) {
                    self::store($scope, $attempt, $previous);
                    return $attempt['warning'];
                }
                $failure = $attempt['error'];
                $coverage = self::coverage($attempt);
                if ($coverage > 0 && ($partial === null || $coverage > $partial['coverage'])) {
                    $partial = [...$attempt, 'coverage' => $coverage];
                }
                self::logFailure($failure, 502);
            }
            if ($partial !== null) {
                self::store($scope, $partial, $previous);
            } elseif ($failure !== null) {
                self::recordFailure($scope, $failure);
            }
            return null;
        } finally {
            DB::run('SELECT RELEASE_LOCK(?)', [$lock]);
        }
    }
    public static function poll(float $deadline): void
    {
        if (Config::get('BARS_PROVIDER_MODE') !== 'official') {
            return;
        }
        $groups = [];
        foreach (GroupRating::reportCandidates(self::RETRY_SECONDS, self::REFRESH_SECONDS) as $candidate) {
            $groups[$candidate['group_id'] . ':' . $candidate['term_id']][] = $candidate;
        }
        foreach ($groups as $candidates) {
            if (microtime(true) + 4 >= $deadline) {
                return;
            }
            $scope = $candidates[0];
            $code = $scope['canonical_code'];
            $headman = BarsJournal::cachedHeadman($code);
            if ($headman !== null) {
                $headmanKey = BarsJournal::personKey($headman, $code);
                // Имя из кеша только упорядочивает попытки. Права каждый раз проверяются в БАРС.
                usort($candidates, static fn(array $left, array $right): int =>
                    (BarsJournal::personKey($right['display_name'], $code) === $headmanKey)
                    <=> (BarsJournal::personKey($left['display_name'], $code) === $headmanKey)
                );
            }
            $sources = (static function () use ($candidates, $scope, $deadline): iterable {
                foreach ($candidates as $candidate) {
                    if (microtime(true) + 4 >= $deadline) {
                        return;
                    }
                    $current = GroupRating::scope($candidate['id']);
                    if (!$current || $current['group_id'] !== $scope['group_id'] || $current['term_id'] !== $scope['term_id']) {
                        continue;
                    }
                    $actor = new Auth(new Request(), false);
                    $actor->user = $candidate;
                    yield static fn() => self::fetch($current, $actor, min($deadline, microtime(true) + 22));
                }
            })();
            self::synchronize($scope, $sources, background: true);
        }
    }
    private static function fetch(array $scope, Auth $actor, float $deadline): array
    {
        return (new BarsOfficialAdapter($actor, $deadline))->withGroupReportClient(
            $scope,
            static function (BarsClient $client, string $studentId, array $grant) use ($scope, $actor, $deadline): array {
                $attempt = [
                    'sourceRole' => $grant['role'],
                    'sourceUser' => $actor->user['id'],
                    'roster' => [],
                    'scores' => null,
                    'attendance' => null,
                    'error' => null,
                    'warning' => null,
                ];
                try {
                    $participants = [];
                    foreach ($client->journalRoster($grant['externalGroup'], includeExternalId: true) as $participant) {
                        $key = self::externalKey($participant['external_id'] ?? null);
                        if ($key !== null) {
                            $participants[$key] ??= $participant;
                        }
                    }
                    if (!$participants || !isset($participants[self::externalKey($studentId)])) {
                        $attempt['error'] = $participants ? 'BARS_GROUP_REPORT_ACCESS' : 'BARS_GROUP_ROSTER';
                        return $attempt;
                    }
                    $attempt['roster'] = array_values($participants);
                    $attempt['scores'] = $client->groupGradeReport($scope, $attempt['roster'], $snapshot);
                    $attempt['metrics'] = $snapshot['metrics'] ?? [];
                    if ($attempt['scores'] === null) {
                        $attempt['error'] = 'BARS_GROUP_REPORT_FORMAT';
                    } elseif (!empty($snapshot['incomplete'])) {
                        $attempt['error'] = 'BARS_GROUP_REPORT_INCOMPLETE';
                    }
                } catch (ApiError $error) {
                    if ($error->errorCode === 'BARS_LOGIN_REQUIRED') {
                        throw $error;
                    }
                    self::logFailure($error->errorCode, $error->status, $attempt['roster'] ? 'download' : 'roster');
                    $attempt['error'] = self::reportError($error);
                }
                if ($attempt['scores'] !== null && microtime(true) + 5 < $deadline) {
                    try {
                        $attempt['attendance'] = $client->groupAttendanceReport($scope, $attempt['roster']);
                    } catch (ApiError $error) {
                        self::logFailure($error->errorCode, $error->status, 'attendance');
                        $attempt['warning'] = 'Ведомость оценок сохранена. Посещаемость БАРС пока недоступна.';
                    }
                }
                return $attempt;
            }
        );
    }
    private static function reportError(ApiError $error): string
    {
        return match ($error->errorCode) {
            'BARS_LOGIN_REQUIRED', 'BARS_GROUP_REPORT_ACCESS', 'BARS_GROUP_ROSTER',
            'BARS_GROUP_REPORT_FORMAT', 'BARS_GROUP_REPORT_PERIOD' => $error->errorCode,
            default => 'BARS_GROUP_REPORT_UNAVAILABLE',
        };
    }
    private static function logFailure(string $code, int $status, string $stage = 'grades'): void
    {
        if ($code !== 'BARS_GROUP_REPORT_ACCESS' && preg_match('/^[A-Z0-9_]{1,64}$/D', $code)) {
            error_log('StudPulse group report ' . $stage . ': ' . $code . ' HTTP ' . $status);
        }
    }
    private static function hasScores(array $entries): bool
    {
        foreach ($entries as $entry) {
            if (self::publishedAverage($entry) !== null) {
                return true;
            }
            foreach (is_array($entry['subjects'] ?? null) ? $entry['subjects'] : [] as $subject) {
                if (isset($subject['current']) || isset($subject['exam']) || isset($subject['final'])
                    || isset($subject['examRetake']) || isset($subject['finalRetake'])
                    || GroupRatingGrades::publicSubject($subject)['assessments'] !== []) {
                    return true;
                }
            }
        }
        return false;
    }
    private static function coverage(array $attempt): int
    {
        $count = 0;
        foreach ($attempt['metrics'] ?? [] as $metrics) {
            if (isset($metrics['average']) || isset($metrics['studyRating'])) {
                $count++;
            }
        }
        foreach ($attempt['scores'] ?? [] as $subjects) {
            foreach ($subjects as $subject) {
                $count += 1 + count(GroupRatingGrades::publicSubject($subject)['assessments']);
            }
        }
        return $count;
    }
    /**
     * Если ответ потерял оценки студента или целого предмета, даём
     * второму ответственному получить ведомость до записи частичного ответа.
     */
    private static function lostGrades(array $oldEntries, array $attempt, array $scope): bool
    {
        $current = [];
        foreach ($attempt['roster'] as $participant) {
            $current[self::externalKey($participant['external_id'])] = $participant['external_id'];
        }
        $aliases = null;
        foreach ($oldEntries as $entry) {
            $id = $current[self::externalKey($entry['externalId'] ?? null)] ?? null;
            if ($id === null || empty($entry['subjects'])) {
                continue;
            }
            if (empty($attempt['scores'][$id])) {
                return true;
            }
            $aliases ??= self::subjectIds(self::subjectCatalog($scope));
            $subjectKey = static function (string $title) use ($aliases): string {
                $key = self::subjectTitleKey($title);
                return $aliases[$key] ?? $key;
            };
            $returned = array_map($subjectKey, array_column($attempt['scores'][$id], 'title'));
            if (array_diff(array_map($subjectKey, array_column($entry['subjects'], 'title')), $returned)) {
                return true;
            }
        }
        return false;
    }
    private static function recordFailure(array $scope, string $error): void
    {
        DB::run(
            'INSERT INTO group_rating_reports(group_id,term_id,roster,checked_at,last_error)
            VALUES(?,?,JSON_ARRAY(),UTC_TIMESTAMP(6),?) AS incoming
            ON DUPLICATE KEY UPDATE checked_at=incoming.checked_at,last_error=incoming.last_error',
            [$scope['group_id'], $scope['term_id'], $error]
        );
    }
    /** Сохраняет подтверждённый план КМ, даже если групповая ведомость оценок временно недоступна. */
    private static function store(array $scope, array $attempt, ?array $previous): void
    {
        $oldEntries = [];
        foreach ($previous ? self::entries($previous) : [] as $old) {
            $key = self::externalKey($old['externalId'] ?? null);
            if ($key !== null) {
                $oldEntries[$key] ??= $old;
            }
        }
        $now = gmdate('Y-m-d H:i:s');
        $subjectIds = $attempt['error'] === null ? [] : self::subjectIds(self::subjectCatalog($scope));
        $entries = [];
        foreach ($attempt['roster'] as $student) {
            $id = $student['external_id'];
            $key = self::externalKey($id);
            if ($key === null || isset($entries[$key])) {
                continue;
            }
            $old = $oldEntries[$key] ?? [];
            $grades = $attempt['scores'][$id] ?? [];
            $preserved = !$grades && !empty($old['subjects']);
            if ($attempt['error'] !== null && !$preserved && !empty($old['subjects'])) {
                $grades = self::mergeSubjects($grades, $old['subjects'], $subjectIds, preserveAmbiguous: true);
            }
            $entry = [
                'externalId' => $old['externalId'] ?? $id,
                'name' => $student['display_name'],
                'subjects' => $preserved ? $old['subjects'] : $grades,
                'gradesAt' => $preserved ? ($old['gradesAt'] ?? $previous['report_at'] ?? null) : $now,
            ];
            if ($preserved) {
                $attempt['error'] ??= 'BARS_GROUP_REPORT_INCOMPLETE';
            }
            $metrics = $attempt['metrics'][$id] ?? [];
            // Формат ведомости может не содержать столбец среднего балла.
            $average = array_key_exists('average', $metrics) ? $metrics['average'] : ($old['average'] ?? null);
            // Не переносим прежний рейтинг в новую ведомость с пустой или неоднозначной ячейкой.
            $studyRating = $metrics['studyRating'] ?? null;
            if ($average !== null) {
                $entry['average'] = $average;
            }
            if ($studyRating !== null) {
                $entry['studyRating'] = $studyRating;
            }
            if (isset($attempt['attendance'][$id])) {
                $entry['attendance'] = $attempt['attendance'][$id];
                $entry['attendanceAt'] = $now;
            } elseif (isset($old['attendance'])) {
                $entry['attendance'] = $old['attendance'];
                $entry['attendanceAt'] = $old['attendanceAt'] ?? null;
            }
            $entries[$key] = $entry;
        }
        $reportAt = $attempt['error'] === null ? $now : ($previous['report_at'] ?? null);
        $roster = array_values($entries);
        DB::transaction(static function () use (
            $scope,
            $attempt,
            $roster,
            $reportAt
        ): void {
            DB::run(
                'INSERT INTO group_rating_reports(
                    group_id,term_id,roster,report_at,checked_at,last_error,source_role,source_user_id
                )
                VALUES(?,?,CAST(CONVERT(? USING utf8mb4) AS JSON),?,UTC_TIMESTAMP(6),?,?,?) AS incoming
                ON DUPLICATE KEY UPDATE roster=incoming.roster,report_at=incoming.report_at,checked_at=incoming.checked_at,
                    last_error=incoming.last_error,source_role=incoming.source_role,source_user_id=incoming.source_user_id',
                [
                    $scope['group_id'], $scope['term_id'], json_encode($roster, JSON_THROW_ON_ERROR),
                    $reportAt, $attempt['error'], $attempt['sourceRole'], $attempt['sourceUser'],
                ]
            );
        });
    }
    public static function subjectCatalog(array $scope): array
    {
        return DB::all(
            'SELECT id,provider,external_id,title,short_title FROM subjects WHERE group_id=? AND term_id=? AND archived_at IS NULL ORDER BY title,id',
            [$scope['group_id'], $scope['term_id']]
        );
    }
    public static function subjectIds(array $catalog): array
    {
        $map = [];
        foreach ($catalog as $row) {
            foreach ([$row['title'], $row['short_title']] as $title) {
                $key = self::subjectTitleKey((string) $title);
                if ($key === '') {
                    continue;
                }
                if (!array_key_exists($key, $map)) {
                    $map[$key] = $row['id'];
                } elseif ($map[$key] !== $row['id']) {
                    $map[$key] = null;
                }
            }
        }
        return $map;
    }
    public static function bindSubjectIds(array $subjects, array $map): array
    {
        $subjects = array_values(
            array_filter(
                $subjects,
                static fn($subject): bool => is_array($subject) && is_string($subject['title'] ?? null)
            )
        );
        foreach ($subjects as &$subject) {
            $key = self::subjectTitleKey($subject['title']);
            $id = $key === '' ? null : $map[$key] ?? null;
            unset($subject['subjectId'], $subject['comparisonKey']);
            if (is_string($id)) {
                $subject['subjectId'] = $id;
            } elseif ($key !== '' && !array_key_exists($key, $map)) {
                $subject['comparisonKey'] = $key;
            }
        }
        unset($subject);
        return $subjects;
    }
    public static function subjectTitleKey(string $title): string
    {
        $title = str_replace('ё', 'е', mb_strtolower($title));
        return trim(preg_replace('/[^\p{L}\p{N}]+/u', ' ', $title));
    }
    public static function entries(array $report): array
    {
        $roster = $report['roster'] ?? null;
        $entries = !is_string($roster) ? $roster : json_decode($roster, true, 32, JSON_THROW_ON_ERROR);
        return is_array($entries) ? array_values(array_filter($entries['entries'] ?? $entries, 'is_array')) : [];
    }
    public static function preferredAttendance(array $entry, ?string $personalObservedAt): ?array
    {
        return is_array($entry['attendance'] ?? null) && is_int($entry['attendance']['total'] ?? null) && $entry['attendance']['total'] >= 0 && ($personalObservedAt === null || ($entry['attendanceAt'] ?? '') >= $personalObservedAt) ? $entry['attendance'] : null;
    }
    public static function merge(array $rows, array $scope, array $report, array $subjectIds = []): array
    {
        $participants = [];
        foreach (self::entries($report) as $entry) {
            $external = self::externalKey($entry['externalId'] ?? null);
            if ($external !== null) {
                $participants[$external] ??= $entry;
            }
        }
        if (!$participants) {
            return $rows;
        }
        $accounts = array_column($rows, null, 'user_id');
        $local = [];
        foreach ($rows as $row) {
            $key = self::externalKey($row['external_subject'] ?? null);
            if ($key !== null) {
                $local[$key] = $row['user_id'];
            }
        }
        foreach ($participants as $external => $entry) {
            $linked = $local[$external] ?? null;
            $subjects = is_array($entry['subjects'] ?? null) ? $entry['subjects'] : [];
            $attendance = self::preferredAttendance($entry, null);
            $studyRating = $entry['studyRating'] ?? null;
            $published = self::publishedAverage($entry);
            $reportAverage = $published ?? GroupRatingGrades::reportCurrentAverage($subjects);
            $averageSource = $published !== null ? 'bars_report' : 'bars_current';
            $gradesAt = $entry['gradesAt'] ?? $report['report_at'] ?? null;
            if ($linked === null) {
                $id = self::studentId($scope, (string) $entry['externalId']);
                $accounts[$id] = [
                    'user_id' => $id,
                    'display_name' => is_string($entry['name'] ?? null) ? $entry['name'] : '',
                    'external_subject' => (string) $entry['externalId'],
                    'study_rating' => $studyRating,
                    'report_average' => $reportAverage,
                    'report_average_source' => $averageSource,
                    'observed_at' => $gradesAt,
                    'subjects' => $subjects,
                    'attendance_json' => $attendance === null ? null : json_encode($attendance, JSON_THROW_ON_ERROR),
                    'attendance_observed_at' => $entry['attendanceAt'] ?? null,
                    'absences' => $attendance['total'] ?? null,
                ];
                continue;
            }
            $row =& $accounts[$linked];
            $reportAt = $gradesAt;
            $row['study_rating'] ??= $studyRating;
            $row['report_average'] = $reportAverage;
            $row['report_average_source'] = $averageSource;
            $preferReport = $reportAt !== null && ($row['observed_at'] === null || $reportAt >= $row['observed_at']);
            if ($subjects) {
                $personal = json_decode($row['subjects_json'] ?? 'null', true, 32, JSON_THROW_ON_ERROR);
                $personal = is_array($personal) ? $personal : [];
                $merged = $preferReport
                    ? self::mergeSubjects($subjects, $personal, $subjectIds)
                    : self::mergeSubjects($personal, $subjects, $subjectIds);
                $row['subjects'] = $merged;
                if ($preferReport) {
                    $row['observed_at'] = $reportAt;
                }
            }
            if (
                $attendance !== null
                && (($row['attendance_observed_at'] ?? null) === null || ($entry['attendanceAt'] ?? '') >= ($row['attendance_observed_at'] ?? ''))
            ) {
                $row['attendance_json'] = json_encode($attendance, JSON_THROW_ON_ERROR);
                $row['absences'] = $attendance['total'] ?? null;
                $row['attendance_observed_at'] = $entry['attendanceAt'] ?? $row['attendance_observed_at'];
            }
            unset($row);
        }
        return array_values($accounts);
    }
    private static function publishedAverage(array $entry): ?float
    {
        $average = GroupRatingGrades::current($entry['average'] ?? null);
        return $average !== null && $average > 0 ? round($average, 2) : null;
    }
    private static function mergeSubjects(array $primary, array $secondary, array $subjectIds, bool $preserveAmbiguous = false): array
    {
        $byTitle = static function (array $subjects) use ($subjectIds): array {
            $keys = [];
            foreach ($subjects as $index => $subject) {
                if (!is_string($subject['title'] ?? null)) {
                    continue;
                }
                $key = self::subjectTitleKey($subject['title']);
                if ($key !== '') {
                    $key = isset($subjectIds[$key]) ? 'id:' . $subjectIds[$key] : 'title:' . $key;
                    $keys[$key][] = $index;
                }
            }
            return $keys;
        };
        $primaryTitles = $byTitle($primary);
        $secondaryTitles = $byTitle($secondary);
        foreach ($secondaryTitles as $title => $indexes) {
            $matches = $primaryTitles[$title] ?? [];
            if (!$matches) {
                foreach ($indexes as $index) {
                    $primary[] = $secondary[$index];
                }
                continue;
            }
            if (count($matches) !== 1 || count($indexes) !== 1) {
                continue;
            }
            $primary[$matches[0]] = GroupRatingGrades::mergeMarks(
                $primary[$matches[0]],
                $secondary[$indexes[0]],
                $preserveAmbiguous,
                preferPrimaryAssessments: !$preserveAmbiguous
            );
        }
        return $primary;
    }
    public static function externalKey(mixed $value): ?string
    {
        return is_string($value) && trim($value) !== '' ? strtolower(trim($value)) : null;
    }
    private static function studentId(array $scope, string $externalId): string
    {
        $hash = hash('sha256', $scope['group_id'] . ':' . $scope['term_id'] . ':' . $externalId);
        return substr($hash, 0, 8) . '-' . substr($hash, 8, 4) . '-5' . substr($hash, 13, 3) . '-8' . substr($hash, 17, 3) . '-' . substr($hash, 20, 12);
    }
}
