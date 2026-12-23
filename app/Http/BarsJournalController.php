<?php
declare(strict_types=1);
namespace StudPulse\Http;
use DateTimeImmutable;
use StudPulse\Bars\{BarsClient, BarsJournal, BarsJournalSchedule, BarsLesson, BarsOfficialAdapter, BarsTrainingJournal};
use StudPulse\Domain\{Access, Input};
use StudPulse\Security\Auth;
/**
 * Выдаёт данные учебного журнала и принимает изменения посещаемости после проверки области доступа.
 */
final class BarsJournalController
{
    public function day(Auth $auth): array
    {
        $scope = $this->scope($auth);
        $date = $this->date($scope, $_GET['date'] ?? null);
        $scope = $this->forDate($scope, $date);
        try {
            $planned = BarsJournalSchedule::between($scope['code'], $date, $date);
        } catch (ApiError) {
            $planned = null;
        }
        [$items, $planned] = $this->run($auth, static function (BarsClient $client) use ($scope, $date, $planned): array {
            $journal = new BarsTrainingJournal($client, $scope);
            $items = $journal->dayForClient($date);
            return [$items, $planned === null ? null : $journal->checkableSchedule($planned)];
        });
        $result = BarsJournalSchedule::reconcile($planned ?? [], $items);
        $links = $result['links'];
        foreach ($items as &$row) {
            $match = $links[$row['id']] ?? null;
            if ($match) {
                $row['scheduledId'] = $match['id'];
                $row['room'] = $match['room'];
            }
            if (BarsJournalSchedule::hasUnassignedTeacher($row)) {
                continue;
            }
            if (!empty($match['teacher']) && !BarsJournalSchedule::hasUnassignedTeacher($match)) {
                $row['scheduledTeacher'] = $match['teacher'];
                $row['teacherMismatch'] = $row['teacher'] !== '' && BarsJournalSchedule::teacherMismatch($row, [$match]) !== null;
            }
        }
        unset($row);
        $comparison = $result['comparison'];
        $missing = array_column($comparison['days'][0]['missing'] ?? [], 'id');
        return ['items' => $items, 'schedule' => $planned === null ? null : $result['schedule'], 'missingIds' => $missing];
    }
    public function form(Auth $auth): array
    {
        $scope = $this->scope($auth);
        $date = $this->date($scope, $_GET['date'] ?? null);
        $scope = $this->forDate($scope, $date);
        if (($_GET['view'] ?? '') === '1') {
            $id = $this->lessonId($_GET['lessonId'] ?? null);
            return $this->run(
                $auth,
                static fn(BarsClient $client): array => (new BarsTrainingJournal($client, $scope))->readOnlyForm($date, $id)
            );
        }
        $lesson = null;
        $planned = [];
        if (isset($_GET['scheduledId'])) {
            if (!empty($_GET['lessonId'])) {
                throw new ApiError(422, 'JOURNAL_FORM_SOURCE', 'Выберите пару из расписания или из журнала.');
            }
            $id = Input::lessonId($_GET['scheduledId']);
            $planned = BarsJournalSchedule::between($scope['code'], $date, $date);
            $lesson = $id;
        } elseif (BarsLesson::number($_GET['lessonId'] ?? null)) {
            try {
                $planned = BarsJournalSchedule::between($scope['code'], $date, $date);
            } catch (ApiError) {
            }
        }
        return $this->run(
            $auth,
            static function (BarsClient $client) use ($scope, $date, $lesson, $planned): array {
                $journal = new BarsTrainingJournal($client, $scope);
                return $lesson ? $journal->scheduledForm($date, $lesson, $planned) : $journal->form($date, $_GET, $planned);
            }
        );
    }
    public function teachers(Auth $auth): array
    {
        $scope = $this->scope($auth);
        $query = BarsTrainingJournal::teacherQuery($_GET);
        if (isset($_GET['date'])) {
            $scope = $this->forDate($scope, $this->date($scope, $_GET['date']));
        }
        return $this->run(
            $auth,
            static fn(BarsClient $client): array => ['items' => (new BarsTrainingJournal($client, $scope))->teachers($query)]
        );
    }
    public function attendance(Auth $auth): array
    {
        $scope = $this->scope($auth);
        $date = $this->date($scope, $_GET['date'] ?? null);
        $scope = $this->forDate($scope, $date);
        $lesson = isset($_GET['lessonId']) ? $this->lessonId($_GET['lessonId']) : null;
        return $this->run(
            $auth,
            static fn(BarsClient $client): array => [
                'date' => $date->format('Y-m-d'),
                'items' => (new BarsTrainingJournal($client, $scope))->attendance($date, $lesson),
            ]
        );
    }
    public function check(Auth $auth): array
    {
        $scope = $this->scope($auth);
        $periods = BarsJournal::periods($scope['period']['academic_year']);
        $today = new DateTimeImmutable('today', new \DateTimeZone('Europe/Moscow'));
        [$first, $last] = $this->range($scope, $_GET['from'] ?? $periods['autumn']['begins_at'], $_GET['to'] ?? $today->format('Y-m-d'));
        $planned = BarsJournalSchedule::between($scope['code'], $first, $last);
        $ranges = [];
        foreach ($periods as $period) {
            $from = max($first->format('Y-m-d'), $period['begins_at']);
            $to = min($last->format('Y-m-d'), $period['ends_at']);
            $lessons = array_filter(
                $planned,
                static fn(array $lesson): bool => $lesson['date'] >= $from && $lesson['date'] <= $to
            );
            if ($lessons) {
                $begin = Input::day($from);
                $ranges[] = [$this->forDate($scope, $begin), $begin, Input::day($to), $lessons];
            }
        }
        [$checkable, $recorded] = $ranges ? $this->run(
            $auth,
            static function (BarsClient $client) use ($ranges): array {
                $checkable = [];
                $recorded = [];
                foreach ($ranges as [$period, $from, $to, $lessons]) {
                    $journal = new BarsTrainingJournal($client, $period);
                    $lessons = $journal->checkableSchedule($lessons);
                    if ($lessons) {
                        $checkable = [...$checkable, ...$lessons];
                        $recorded = [...$recorded, ...$journal->range($from, $to)];
                    }
                }
                return [$checkable, $recorded];
            }
        ) : [[], []];
        $result = BarsJournalSchedule::reconcile($checkable, $recorded);
        $links = $result['links'];
        $teacherMismatches = [];
        foreach ($recorded as $row) {
            $match = isset($links[$row['id']]) ? BarsJournalSchedule::teacherMismatch($row, [$links[$row['id']]]) : null;
            if ($match) {
                $teacherMismatches[] = $row + ['expectedTeacher' => $match['teacher']];
            }
        }
        return [
            'from' => $first->format('Y-m-d'),
            'to' => $last->format('Y-m-d'),
            'teacherMismatches' => $teacherMismatches,
            ...$result['comparison'],
        ];
    }
    public function correctTeacher(Auth $auth, Request $request, callable $beginWrite): array
    {
        $auth->require(Auth::JOURNAL_WRITE);
        $scope = $this->scope($auth);
        $date = $this->date($scope, $request->body['date'] ?? null);
        $scope = $this->forDate($scope, $date);
        $id = $this->lessonId($request->body['lessonId'] ?? null);
        $planned = BarsJournalSchedule::between($scope['code'], $date, $date);
        return $this->run(
            $auth,
            static fn(BarsClient $client): array => (new BarsTrainingJournal($client, $scope, $beginWrite))->correctTeacher($date, $id, $planned),
            budget: 40
        );
    }
    public function syncSubjects(Auth $auth): array
    {
        $scope = $this->scope($auth);
        [$first, $last] = $this->range($scope, $_GET['from'] ?? null, $_GET['to'] ?? null);
        $planned = BarsJournalSchedule::between($scope['code'], $first, $last);
        return ['items' => array_values(array_unique(array_column($planned, 'title')))];
    }
    public function save(Auth $auth, Request $request, callable $beginWrite): array
    {
        $auth->require(Auth::JOURNAL_WRITE);
        $scope = $this->scope($auth);
        $date = $this->date($scope, $request->body['date'] ?? null);
        $scope = $this->forDate($scope, $date);
        $planned = [];
        if (!empty($request->body['scheduledId'])) {
            Input::lessonId($request->body['scheduledId']);
            $planned = BarsJournalSchedule::between($scope['code'], $date, $date);
        }
        return $this->run(
            $auth,
            static fn(BarsClient $client): array => (new BarsTrainingJournal($client, $scope, $beginWrite))->save($date, $request->body, $planned),
            budget: 40
        );
    }
    public function sync(Auth $auth, Request $request, callable $beginWrite): array
    {
        $auth->require(Auth::JOURNAL_WRITE);
        $scope = $this->scope($auth);
        $date = $this->date($scope, $request->body['date'] ?? null);
        $scope = $this->forDate($scope, $date);
        $id = Input::lessonId($request->body['scheduledId'] ?? null);
        $planned = BarsJournalSchedule::between($scope['code'], $date, $date);
        $this->scheduledLesson($planned, $id);
        $confirmation = $request->body['review'] ?? null;
        if ($confirmation !== null && (!is_string($confirmation) || !preg_match('/^[a-f0-9]{64}$/D', $confirmation))) {
            throw new ApiError(422, 'JOURNAL_REVIEW', 'Проверьте отметки посещаемости.');
        }
        return $this->run(
            $auth,
            static fn(BarsClient $client): array => (new BarsTrainingJournal($client, $scope, $beginWrite))->sync($date, $id, $planned, $confirmation),
            budget: 40
        );
    }
    /** Проверяет результат уже отправленного запроса без повторного вызова операции записи. */
    public function confirmWrite(Auth $auth, Request $request, array $proof): array
    {
        $auth->require(Auth::JOURNAL_WRITE);
        $scope = $this->scope($auth);
        $date = $this->date($scope, $request->body['date'] ?? null);
        $scope = $this->forDate($scope, $date);
        $lesson = isset($request->body['lessonId']) ? (string) $request->body['lessonId'] : '';
        $confirmed = $this->run($auth, static fn(BarsClient $client): array =>
            (new BarsTrainingJournal($client, $scope))->confirmWrite($date, $lesson, $proof));
        return $request->path === '/api/v1/headman/bars/sync' ? ['status' => 'created'] : $confirmed;
    }
    public function delete(Auth $auth, Request $request, callable $beginWrite): array
    {
        $auth->require(Auth::JOURNAL_WRITE);
        $scope = $this->scope($auth);
        $date = $this->date($scope, $request->body['date'] ?? null);
        $scope = $this->forDate($scope, $date);
        $lesson = $this->lessonId($request->body['lessonId'] ?? null);
        $result = $this->run(
            $auth,
            static fn(BarsClient $client): array => (new BarsTrainingJournal($client, $scope, $beginWrite))->delete($date, $lesson)
        );
        Access::audit(
            $auth,
            'headman.bars_lesson_delete',
            'bars_lesson',
            $lesson,
            $request->correlationId,
            $scope['group_id']
        );
        return $result;
    }
    private function date(array $scope, mixed $value): DateTimeImmutable
    {
        $date = Input::day($value);
        $day = $date->format('Y-m-d');
        $periods = BarsJournal::periods($scope['period']['academic_year']);
        if ($day < $periods['autumn']['begins_at'] || $day > $periods['spring']['ends_at']) {
            throw new ApiError(422, 'JOURNAL_RANGE', 'Выберите дату в пределах учебного года.');
        }
        return $date;
    }
    private function range(array $scope, mixed $from, mixed $to): array
    {
        $first = $this->date($scope, $from);
        $last = $this->date($scope, $to);
        if ($last < $first) {
            throw new ApiError(422, 'JOURNAL_RANGE', 'Конец периода должен быть не раньше начала.');
        }
        return [$first, $last];
    }
    private function scope(Auth $auth): array
    {
        $scope = $auth->journal(allowToken: true);
        if (empty($scope['url'])) {
            throw new ApiError(403, 'BARS_JOURNAL_ACCESS', 'Требуется доступ к учебному журналу БАРС.');
        }
        return $scope + ['actor' => $auth->user['id']];
    }
    private function forDate(array $scope, DateTimeImmutable $date): array
    {
        $periods = BarsJournal::periods($scope['period']['academic_year']);
        $season = $date->format('Y-m-d') < $periods['spring']['begins_at'] ? 'autumn' : 'spring';
        if ($season !== $scope['period']['season']) {
            $journal = $scope['journals'][$season] ?? null;
            if (!BarsLesson::number($journal)) {
                throw new ApiError(
                    404,
                    'JOURNAL_PERIOD_UNAVAILABLE',
                    'БАРС не открыл журнал группы за этот семестр.'
                );
            }
            $scope['period'] = $periods[$season];
            $scope['url'] = 'https://bars.mpei.ru' . BarsJournal::JOURNAL . '?tjID=' . $journal . '#Lessons';
        }
        return $scope;
    }
    private function lessonId(mixed $id): string
    {
        if (!BarsLesson::number($id)) {
            throw new ApiError(422, 'BARS_LESSON_ID', 'Укажите номер пары из журнала БАРС.');
        }
        return (string) $id;
    }
    private function scheduledLesson(array $planned, string $id): array
    {
        return array_column($planned, null, 'id')[$id] ?? throw new ApiError(404, 'JOURNAL_SCHEDULE_LESSON', 'Пара не найдена в расписании группы за этот день.');
    }
    private function run(Auth $auth, callable $operation, int $budget = 25): array
    {
        return (new BarsOfficialAdapter($auth, microtime(true) + $budget))->withJournalClient($operation);
    }
}
