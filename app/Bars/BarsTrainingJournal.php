<?php
declare(strict_types=1);
namespace StudPulse\Bars;
use DateTimeImmutable;
use StudPulse\Integrations\MpeiSchedule;
use StudPulse\Domain\Input;
use StudPulse\Http\ApiError;
use StudPulse\Security\Crypto;
/**
 * Адаптирует отдельный интерфейс учебного журнала БАРС и собирает его действующие реквизиты форм.
 */
final class BarsTrainingJournal
{
    private string $journal;
    private string $referer;
    public function __construct(private BarsClient $client, private array $scope)
    {
        $this->journal = BarsLesson::journalId($scope['url']);
        $this->referer = BarsJournal::JOURNAL . '?tjID=' . $this->journal;
    }
    public function day(DateTimeImmutable $date): array
    {
        return $this->range($date, $date);
    }
    public function range(DateTimeImmutable $first, DateTimeImmutable $last, bool $withAbsences = false): array
    {
        $oneDay = $first == $last;
        $items = [];
        for ($page = 1; ; ++$page) {
            $query = [
                'ID' => $this->journal,
                'State' => null,
                'SortOrder' => null,
                'Page' => $page === 1 ? '' : (string) $page,
                'PageSize' => $oneDay ? '100' : '500',
                'SearchText' => '',
                'FilterStartDate' => $first->format('d.m.Y'),
                'FilterEndDate' => $last->format('d.m.Y'),
                'DisplayModeFilter' => ['Value' => 'LIS_1;LIS_2;LIS_3;LT_1;LT_2;LT_3;LT_4;1;'],
            ];
            $path = BarsLesson::LIST . '?tjID=' . $this->journal . '&query=' . rawurlencode(json_encode($query, JSON_THROW_ON_ERROR));
            $listing = BarsLesson::listing(
                $this->client->journalPage($path, $this->referer),
                $this->journal,
                $first->format('Y-m-d'),
                $last->format('Y-m-d'),
                $withAbsences
            );
            $before = count($items);
            foreach ($listing['items'] as $row) {
                if (isset($items[$row['id']]) && $items[$row['id']] !== $row) {
                    BarsLesson::invalid();
                }
                $items[$row['id']] = $row;
            }
            if (!$listing['next'] && ($listing['total'] === null || count($items) === $listing['total'])) {
                return array_values($items);
            }
            if (count($items) === $before || $listing['total'] !== null && count($items) > $listing['total']) {
                BarsLesson::invalid();
            }
        }
    }
    public function dayForClient(DateTimeImmutable $date): array
    {
        $items = $this->range($date, $date, withAbsences: true);
        foreach ($items as &$row) {
            unset($row['attendanceNames']);
            if ($row['editable']) {
                $expires = time() + 300;
                $row['openKey'] = $expires . '.' . $this->openSignature($date, $row['id'], $expires);
            }
        }
        unset($row);
        return $items;
    }
    public function attendance(DateTimeImmutable $date, ?string $lessonId): array
    {
        $day = $this->range($date, $date, withAbsences: true);
        $items = [];
        foreach ($day as $lesson) {
            if ($lessonId !== null && $lesson['id'] !== $lessonId) {
                continue;
            }
            if ($lessonId !== null && !$lesson['absences']['complete'] && $lesson['editable']) {
                $lesson['absences'] = $this->formAbsences($date, $lesson, $day);
            }
            unset($lesson['attendanceNames']);
            $items[] = $lesson;
        }
        if ($lessonId !== null && !$items) {
            throw new ApiError(404, 'BARS_LESSON_NOT_FOUND', 'Пара не найдена в журнале группы за этот день.');
        }
        return $items;
    }
    public function readOnlyForm(DateTimeImmutable $date, string $lessonId): array
    {
        foreach ($this->range($date, $date, withAbsences: true) as $lesson) {
            if ($lesson['id'] === $lessonId && in_array($lesson['agreement'], ['agreed', 'pending'], true)) {
                return [
                    'readOnly' => true,
                    'status' => $lesson['status'],
                    'title' => $lesson['title'],
                    'attendanceCount' => $lesson['attendanceCount'],
                    'absences' => $lesson['absences'],
                    'students' => $lesson['attendanceNames'],
                ];
            }
        }
        throw new ApiError(404, 'BARS_LESSON_NOT_FOUND', 'Пара недоступна для просмотра посещаемости.');
    }
    private function formAbsences(DateTimeImmutable $date, array $lesson, array $day): array
    {
        try {
            $form = $this->readForm($date, ['lessonId' => $lesson['id']], $day);
        } catch (ApiError $error) {
            if (
                in_array($error->errorCode, ['BARS_LESSON_FORMAT', 'BARS_LESSON_NOT_EDITABLE'], true)
                || in_array($error->details['upstreamStatus'] ?? null, [403, 404], true)
            ) {
                return $lesson['absences'];
            }
            throw $error;
        }
        $items = [];
        foreach ($form['roster'] as $group) {
            foreach ($group['students'] as $id => $student) {
                if ($student['reason'] !== null) {
                    $items[] = [
                        'id' => $this->studentKey($group['sheet'], $id),
                        'personKey' => $this->personKey($id),
                        'name' => $student['name'],
                        'reasonId' => (int) $student['reason'],
                    ];
                }
            }
        }
        return ['complete' => true, 'items' => $items];
    }
    public function form(DateTimeImmutable $date, array $input, array $planned = []): array
    {
        $form = $this->readForm($date, $input);
        $public = $this->publicForm($form);
        if (
            $form['editing']
            && $planned
            && preg_match_all('/\d{2}:\d{2}/', $public['times'][$public['time']] ?? '', $times)
        ) {
            $match = BarsJournalSchedule::teacherMismatch(
                [
                    'date' => $date->format('Y-m-d'),
                    'start' => $times[0][0],
                    'end' => $times[0][1] ?? '',
                    'title' => $public['sheets'][$public['sheet']] ?? '',
                    'type' => $public['types'][$public['type']] ?? '',
                    'teacher' => preg_replace('/\s*\([^()]*\)\s*$/u', '', (string) reset($form['teachers'])),
                    'editable' => true,
                ],
                $planned
            );
            if (
                !empty($match['teacher'])
                && !BarsJournalSchedule::scheduledTeachers($form['teachers'], $match['teacher'])
            ) {
                $choices = $this->plannedTeachers($form, $match, true);
                if ($choices) {
                    $id = (string) array_key_first($choices);
                    $public['teacherSuggestion'] = [
                        'id' => $id,
                        'label' => $choices[$id],
                        'q' => isset($public['teacherOptions'][$id]) ? null : MpeiSchedule::teacherSurname($match['teacher']),
                    ];
                }
            }
        }
        return $public;
    }
    public function scheduledForm(DateTimeImmutable $date, array $lesson): array
    {
        $upstream = $this->upstreamForm($this->createPath());
        $choices = BarsJournalSchedule::choices($upstream['choices'], $lesson);
        $sheets = BarsJournalSchedule::sheets($upstream['choices']['AttendanceSheetID'], $lesson['title']);
        if (!$sheets) {
            throw new ApiError(
                422,
                'JOURNAL_SHEET_UNAVAILABLE',
                'В журнале БАРС нет листа для «' . $lesson['title']
                    . '». Пара из расписания не может быть записана в журнал.'
            );
        }
        if (!$choices['sheet'] || !$choices['type']) {
            return [
                'suggested' => $choices,
                'scheduled' => $lesson,
                'sheets' => $sheets,
                'times' => $upstream['choices']['LessonTimeID'],
                'types' => $upstream['choices']['LessonTypeID'],
                'sheet' => $choices['sheet'],
                'time' => $choices['time'],
                'type' => $choices['type'],
                'students' => [],
                'teachers' => [],
                'theme' => '',
                'version' => null,
            ];
        }
        $form = $this->readForm($date, array_filter($choices), createForm: $upstream);
        $public = $this->publicForm($form);
        $public['theme'] = '';
        $public['sheets'] = $sheets;
        $public['teachers'] = $this->plannedTeachers($form, $lesson);
        $public['teacherQueries'] = array_map(
            static fn(): string => MpeiSchedule::teacherSurname($lesson['teacher']),
            array_diff_key($public['teachers'], $public['teacherOptions'])
        );
        return $public + ['suggested' => $choices, 'scheduled' => $lesson];
    }
    private function publicForm(array $form): array
    {
        $students = [];
        foreach ($form['roster'] as $group) {
            foreach ($group['students'] as $id => $student) {
                $key = $this->studentKey($group['sheet'], $id);
                $students[$key] = [
                    'id' => $key,
                    'personKey' => $this->personKey($id),
                    'name' => $student['name'],
                    'absent' => $form['editing'] && $student['reason'] !== null,
                ];
            }
        }
        return [
            'sheets' => $form['choices']['AttendanceSheetID'],
            'times' => $form['choices']['LessonTimeID'],
            'types' => $form['choices']['LessonTypeID'],
            'statuses' => $form['choices']['LessonInfoStatusID'],
            'status' => $form['status'],
            'sheet' => $form['sheet'],
            'type' => $form['type'],
            'time' => $form['time'],
            'theme' => $form['theme'],
            'teachers' => $form['teachers'],
            'teacherOptions' => $form['choices']['Lesson_EmployeeID'] + $form['teachers'],
            'students' => array_values($students),
            'version' => $form['version'],
            'reviewStatus' => $form['reviewStatus'],
        ];
    }
    public function teachers(string $query): array
    {
        $surname = preg_split('/\s+/u', trim($query), 2)[0];
        foreach (array_unique([$query, $surname]) as $term) {
            try {
                $matches = BarsLesson::teacherSearch($this->employeeOptions($term), $query);
                if ($matches) {
                    return array_slice($matches, 0, 25, true);
                }
            } catch (ApiError $error) {
                if ($error->errorCode === 'BARS_LOGIN_REQUIRED') {
                    throw $error;
                }
            }
        }
        $form = $this->upstreamForm($this->createPath());
        return array_slice(BarsLesson::teacherSearch($form['choices']['Lesson_EmployeeID'], $query), 0, 25, true);
    }
    private function employeeOptions(string $query): array
    {
        $path = BarsLesson::EMPLOYEES . '?'
            . http_build_query(
                ['term' => $query, 'q' => $query, 'search' => $query, '_type' => 'query'],
                '',
                '&',
                PHP_QUERY_RFC3986
            );
        return BarsLesson::teachers($this->client->journalJson($path, $this->referer));
    }
    public function correctTeacher(DateTimeImmutable $date, string $id, array $planned): array
    {
        $day = $this->day($date);
        $row = array_column($day, null, 'id')[$id] ?? null;
        if ($row === null) {
            throw new ApiError(404, 'BARS_LESSON_NOT_FOUND', 'Пара не найдена в журнале группы за этот день.');
        }
        $linked = BarsJournalSchedule::links($planned, $day)[$id] ?? null;
        $match = $linked ? BarsJournalSchedule::teacherMismatch($row, [$linked]) : null;
        if (!$match) {
            return ['saved' => false, 'unchanged' => true];
        }
        $form = $this->readForm($date, ['lessonId' => $id], $day);
        $name = $match['teacherFullName'] ?? '' ?: $match['teacher'];
        if (BarsJournalSchedule::scheduledTeachers($form['teachers'], $name)) {
            return ['saved' => false, 'unchanged' => true];
        }
        if (count($form['teachers']) > 1) {
            throw new ApiError(
                409,
                'JOURNAL_TEACHER_MULTIPLE',
                'В паре несколько преподавателей. Исправьте список вручную.'
            );
        }
        $teachers = ($this->plannedTeachers($form, $match) ?: $this->teachersFromSubjectSheets($form, $match)) ?: $this->teachersFromJournal($date, $match);
        if (!$teachers) {
            throw new ApiError(
                422,
                'JOURNAL_TEACHER_UNKNOWN',
                'В справочнике и листах БАРС нет однозначной записи для «' . $name
                    . '».'
            );
        }
        $absent = array_column(
            array_filter($this->publicForm($form)['students'], static fn(array $s): bool => $s['absent']),
            'id'
        );
        $this->writeForm(
            $date,
            [
                'absent' => $absent,
                'status' => $form['status'],
                'teachers' => [['id' => (string) array_key_first($teachers)]],
            ],
            array_replace($form, ['teachers' => $teachers + $form['teachers']]),
            $day,
            preserveTheme: true
        );
        $confirmed = $this->readForm($date, ['lessonId' => $id], $day)['teachers'];
        if (!isset($confirmed[array_key_first($teachers)])) {
            throw new ApiError(
                502,
                'JOURNAL_TEACHER_UNCONFIRMED',
                'БАРС принял запрос, но преподаватель в форме пока не обновился. Повторите проверку.'
            );
        }
        return ['saved' => true, 'teacher' => $match['teacher']];
    }
    private function plannedTeachers(array $form, array $lesson, bool $optional = false): array
    {
        $name = trim($lesson['teacherFullName'] ?? '' ?: $lesson['teacher']);
        if ($name === '' || BarsJournalSchedule::hasUnassignedTeacher($lesson)) {
            return [];
        }
        $available = BarsJournalSchedule::scheduledTeachers($form['teachers'], $name);
        if (!$available) {
            $available = BarsJournalSchedule::scheduledTeachers($form['choices']['Lesson_EmployeeID'], $name);
        }
        if (!$available && ($surname = MpeiSchedule::teacherSurname($name)) !== '') {
            foreach (array_unique([$name, mb_convert_case($surname, MB_CASE_TITLE), $surname]) as $query) {
                try {
                    $available += BarsJournalSchedule::scheduledTeachers($this->employeeOptions($query), $name);
                    if (count($available) === 1) {
                        break;
                    }
                } catch (ApiError $error) {
                    if ($error->errorCode === 'BARS_LOGIN_REQUIRED') {
                        if (!$optional) {
                            throw $error;
                        }
                        return [];
                    }
                }
            }
            if (!$available) {
                try {
                    $available = BarsJournalSchedule::scheduledTeachers($this->defaultTeachers($form['sheet'], $form['type']), $name);
                } catch (ApiError $error) {
                    if (!$optional && $error->errorCode === 'BARS_LOGIN_REQUIRED') {
                        throw $error;
                    }
                }
            }
        }
        return count($available) === 1 ? $available : [];
    }
    private function defaultTeachers(string $sheet, string $type): array
    {
        $defaults = $this->client->journalJson(
            BarsLesson::BASE . 'JSON_Lesson_Default?asID=' . $sheet . '&ltID=' . $type,
            $this->referer
        );
        return BarsLesson::teachers($defaults['Lesson_Employee'] ?? []);
    }
    private function teachersFromSubjectSheets(array $form, array $lesson): array
    {
        $choices = $form['choices']['AttendanceSheetID'];
        $options = BarsJournalSchedule::sheets($choices, $lesson['title']);
        if (count($options) < 2) {
            try {
                $creation = $this->upstreamForm($this->createPath());
                $options = BarsJournalSchedule::sheets($choices + $creation['choices']['AttendanceSheetID'], $lesson['title']);
            } catch (ApiError $error) {
                if ($error->errorCode === 'BARS_LOGIN_REQUIRED') {
                    throw $error;
                }
            }
        }
        $teachers = [];
        foreach (array_diff(array_keys($options), [$form['sheet']]) as $sheet) {
            try {
                $teachers += $this->defaultTeachers((string) $sheet, $form['type']);
            } catch (ApiError $error) {
                if ($error->errorCode === 'BARS_LOGIN_REQUIRED') {
                    throw $error;
                }
            }
        }
        $matches = BarsJournalSchedule::scheduledTeachers($teachers, $lesson['teacherFullName'] ?? '' ?: $lesson['teacher']);
        return count($matches) === 1 ? $matches : [];
    }
    private function teachersFromJournal(DateTimeImmutable $date, array $lesson): array
    {
        $name = $lesson['teacherFullName'] ?? '' ?: $lesson['teacher'];
        $first = max(
            $date->modify('-21 days'),
            new DateTimeImmutable($this->scope['period']['begins_at'], $date->getTimezone())
        );
        $last = min(
            $date->modify('+21 days'),
            new DateTimeImmutable($this->scope['period']['ends_at'], $date->getTimezone())
        );
        $subject = BarsLesson::subjectKey($lesson['title']);
        $candidates = array_filter(
            $this->range($first, $last),
            static fn(array $row): bool => $row['editable'] && MpeiSchedule::sameTeacher($name, $row['teacher'])
        );
        usort(
            $candidates,
            static fn(array $a, array $b): int => (BarsLesson::subjectKey($b['title']) === $subject) <=> (BarsLesson::subjectKey($a['title']) === $subject)
        );
        $teachers = [];
        foreach (array_slice($candidates, 0, 3) as $candidate) {
            $day = new DateTimeImmutable($candidate['date'], $date->getTimezone());
            try {
                $known = $this->readForm($day, ['lessonId' => $candidate['id']], [$candidate]);
                $teachers += $known['teachers'];
            } catch (ApiError $error) {
                if ($error->errorCode === 'BARS_LOGIN_REQUIRED') {
                    throw $error;
                }
            }
        }
        $matches = BarsJournalSchedule::scheduledTeachers($teachers, $name);
        return count($matches) === 1 ? $matches : [];
    }
    public function save(DateTimeImmutable $date, array $input): array
    {
        $existing = $this->day($date);
        $form = $this->readForm($date, $input, $existing);
        if (!is_string($input['version'] ?? null) || !hash_equals($form['version'], $input['version'])) {
            throw new ApiError(
                409,
                'JOURNAL_CHANGED',
                'Пара или список студентов изменились. Откройте форму заново.'
            );
        }
        $this->writeForm($date, $input, $form, $existing);
        return ['saved' => true, 'source' => 'bars'];
    }
    public function sync(DateTimeImmutable $date, string $id, array $planned): array
    {
        foreach ($planned as $lesson) {
            if ($lesson['id'] === $id && BarsJournalSchedule::hasUnassignedTeacher($lesson)) {
                return [
                    'status' => 'skipped',
                    'reason' => 'В расписании не назначен преподаватель для этой пары.',
                ];
            }
        }
        $day = $this->range($date, $date, withAbsences: true);
        $comparison = BarsJournalSchedule::compare($planned, $day);
        $missing = array_column($comparison['days'][0]['missing'] ?? [], null, 'id');
        if (!isset($missing[$id])) {
            return ['status' => 'exists'];
        }
        $lesson = $missing[$id];
        $practice = BarsLesson::isTrainingPractice($lesson['title']);
        if (!$lesson['automatic'] && !$practice) {
            return ['status' => 'manual', 'reason' => 'Для этой пары нужно выбрать данные вручную.'];
        }
        $upstream = $this->upstreamForm($this->createPath());
        $sheets = $upstream['choices']['AttendanceSheetID'];
        if ($practice && $sheets && !BarsJournalSchedule::sheets($sheets, $lesson['title'])) {
            return ['status' => 'skipped', 'reason' => 'Для этой учебной практики нет листа в БАРС.'];
        }
        if (!$lesson['automatic']) {
            return ['status' => 'manual', 'reason' => 'Для этой пары нужно выбрать данные вручную.'];
        }
        $choice = BarsJournalSchedule::choices($upstream['choices'], $lesson);
        if (in_array('', $choice, true)) {
            return [
                'status' => 'manual',
                'reason' => 'Нет однозначного предмета, времени или типа в БАРС.',
            ];
        }
        $form = $this->readForm($date, $choice, createForm: $upstream);
        $teachers = $this->plannedTeachers($form, $lesson);
        if (!$teachers || $form['reviewStatus'] === '') {
            return [
                'status' => 'manual',
                'reason' => 'Проверьте преподавателя из расписания и статус пары.',
            ];
        }
        $earlier = array_filter(
            $planned,
            static fn(array $row): bool => $row['start'] < $lesson['start'] && !BarsJournalSchedule::hasUnassignedTeacher($row) && (!BarsLesson::isTrainingPractice($row['title']) || BarsJournalSchedule::sheets($sheets, $row['title']))
        );
        $absent = $this->retryPreviousMarks($date, $lesson['start'], $day, $form, $earlier);
        if ($absent === null) {
            return [
                'status' => 'manual',
                'reason' => 'Отметки предыдущей пары не подтверждены. Проверьте посещаемость вручную.',
            ];
        }
        $slot = BarsJournalSchedule::slotKey($lesson);
        $parallel = count(array_filter($planned, static fn(array $row): bool => BarsJournalSchedule::slotKey($row) === $slot)) > 1;
        $this->writeForm(
            $date,
            $choice + [
                'absent' => $absent,
                'teachers' => array_map(static fn($id): array => ['id' => $id], array_keys($teachers)),
            ],
            array_replace($form, ['teachers' => $teachers + $form['teachers']]),
            $day,
            parallel: $parallel
        );
        return ['status' => 'created'];
    }
    public function checkableSchedule(array $planned): array
    {
        if (
            !array_filter(
                $planned,
                static fn(array $lesson): bool => BarsLesson::isTrainingPractice($lesson['title'])
            )
        ) {
            return $planned;
        }
        try {
            $sheets = $this->upstreamForm($this->createPath())['choices']['AttendanceSheetID'];
        } catch (ApiError $error) {
            if ($error->status >= 500 || $error->errorCode === 'BARS_JOURNAL_ACCESS') {
                return $planned;
            }
            throw $error;
        }
        return $sheets ? array_values(
            array_filter(
                $planned,
                static fn(array $lesson): bool => !BarsLesson::isTrainingPractice($lesson['title']) || BarsJournalSchedule::sheets($sheets, $lesson['title'])
            )
        ) : $planned;
    }
    private function retryPreviousMarks(DateTimeImmutable $date, string $start, array $day, array $form, array $expected): ?array
    {
        for ($attempt = 0; $attempt < 2; ++$attempt) {
            try {
                if ($attempt > 0) {
                    $day = $this->range($date, $date, withAbsences: true);
                }
                $marks = $this->previousMarks($date, $start, $day, $form, $expected);
                if ($marks !== null) {
                    return $marks;
                }
            } catch (ApiError $error) {
                if ($error->status < 500 && $error->errorCode !== 'BARS_JOURNAL_ACCESS') {
                    throw $error;
                }
            }
        }
        return null;
    }
    private function previousMarks(DateTimeImmutable $date, string $start, array $day, array $form, array $expected): ?array
    {
        $earlier = array_filter($day, static fn(array $row): bool => $row['start'] < $start);
        if (!$earlier) {
            return $expected ? null : [];
        }
        $latest = max(array_column($earlier, 'start'));
        $expected = array_filter($expected, static fn(array $row): bool => $row['start'] >= $latest);
        $previous = array_filter($earlier, static fn(array $row): bool => $row['start'] === $latest);
        $links = BarsJournalSchedule::links($expected, $previous);
        if (count($previous) !== 1 || count($links) !== 1 || count($expected) !== 1) {
            return null;
        }
        $people = [];
        $names = [];
        $initials = [];
        $nameKey = static fn(string $name): string => str_replace('ё', 'е', mb_strtolower(trim(preg_replace('/\s+/u', ' ', $name))));
        foreach ($form['roster'] as $group) {
            foreach ($group['students'] as $id => $student) {
                $person = $this->personKey($id);
                $people[$person][] = $this->studentKey($group['sheet'], $id);
                $name = $nameKey($student['name']);
                $names[$name][$person] = true;
                [$surname, $first, $middle] = array_pad(explode(' ', $name), 3, '');
                if ($first !== '') {
                    $key = $surname . ' ' . mb_substr($first, 0, 1) . mb_substr($middle, 0, 1);
                    $initials[$key][$person] = true;
                }
            }
        }
        $absent = [];
        foreach ($previous as $row) {
            $marks = $row['absences'];
            if ($row['editable'] && (!$marks['complete'] || $marks['items'])) {
                $marks = $this->formAbsences($date, $row, $day);
            }
            if (!$marks['complete']) {
                return null;
            }
            foreach ($marks['items'] as $student) {
                $person = $student['personKey'] ?? null;
                if ($person === null) {
                    $name = $nameKey($student['name']);
                    $matches = $names[$name] ?? [];
                    if (!$matches && preg_match('/^([\p{L}-]+)\s+(\p{L})\.?\s*(\p{L})?\.?$/uD', $name, $initial)) {
                        $matches = $initials[$initial[1] . ' ' . $initial[2] . ($initial[3] ?? '')] ?? [];
                    }
                    if (count($matches) !== 1) {
                        return null;
                    }
                    $person = array_key_first($matches);
                }
                array_push($absent, ...$people[$person] ?? []);
            }
        }
        return array_values(array_unique($absent));
    }
    public function delete(DateTimeImmutable $date, string $lessonId): array
    {
        $before = array_column($this->day($date), null, 'id');
        if (empty($before[$lessonId]['deletable'])) {
            throw new ApiError(
                404,
                'BARS_LESSON_NOT_DELETABLE',
                'БАРС не разрешает удалить эту пару из журнала группы.'
            );
        }
        $path = BarsLesson::BASE . 'DeleteLesson?lesID=' . $lessonId . '&uip=tj';
        $form = BarsLesson::deletion($this->client->journalPage($path, $this->referer), $lessonId, $this->journal);
        try {
            $this->client->submitJournalLesson($form['path'], $this->referer, $this->journal, $form['fields'], deleting: true);
        } catch (ApiError $error) {
            if ($error->errorCode !== 'BARS_DELETE_UNCONFIRMED') {
                throw $error;
            }
        }
        try {
            $after = array_column($this->day($date), null, 'id');
            if (!isset($after[$lessonId])) {
                return ['deleted' => true, 'lessonId' => $lessonId, 'source' => 'bars'];
            }
        } catch (ApiError) {
        }
        throw new ApiError(
            502,
            'BARS_DELETE_UNCONFIRMED',
            'БАРС не подтвердил удаление. Обновите журнал и проверьте пару.'
        );
    }
    private function writeForm(
        DateTimeImmutable $date,
        array $input,
        array $form,
        array $existing,
        bool $parallel = false,
        bool $preserveTheme = false,
    ): void {
        $choices = $form['choices'];
        $inSlot = null;
        $time = $input['time'] ?? ($form['editing'] ? $form['time'] : '');
        if (!BarsLesson::number($time) || !isset($choices['LessonTimeID'][$time])) {
            $this->invalidChoice();
        }
        if (!$form['editing']) {
            if (!isset($choices['AttendanceSheetID'][$form['sheet']])) {
                BarsLesson::invalid();
            }
            preg_match('/\d{2}:\d{2}/', $choices['LessonTimeID'][$time], $start);
            if (!$start) {
                BarsLesson::invalid();
            }
            $title = BarsLesson::subjectKey($choices['AttendanceSheetID'][$form['sheet']]);
            $type = BarsJournalSchedule::typeKey($choices['LessonTypeID'][$form['type']]);
            $inSlot = static fn(array $lesson): bool => $lesson['start'] === $start[0] && BarsLesson::subjectKey($lesson['title']) === $title && (!$parallel || BarsLesson::isSharedJournalSubject($title) || BarsJournalSchedule::typeKey($lesson['type']) === $type);
            if (array_filter($existing, $inSlot)) {
                throw new ApiError(409, 'BARS_LESSON_EXISTS', 'Эта пара уже есть в журнале БАРС.');
            }
        }
        $absent = $input['absent'] ?? null;
        if (!is_array($absent) || !array_is_list($absent) || count($absent) > 500) {
            $this->invalidChoice();
        }
        $marks = [];
        foreach ($absent as $id) {
            if (!is_string($id) || !preg_match('/^[a-f0-9]{64}$/D', $id)) {
                $this->invalidChoice();
            }
            $marks[$id] = true;
        }
        $matched = [];
        $groups = [];
        foreach ($form['roster'] as $group) {
            $students = [];
            foreach ($group['students'] as $id => $student) {
                $key = $this->studentKey($group['sheet'], $id);
                $row = ['StudentID' => $id];
                if (isset($marks[$key])) {
                    $row['LessonSkipReasonID'] = $form['editing'] ? (int) ($student['reason'] ?? 1) : 1;
                    $matched[$key] = true;
                }
                $students[] = $row;
            }
            $groups[] = [
                'Students' => $students,
                'Show' => $group['show'],
                'AttendanceSheetID' => $group['sheet'],
                'Checked' => false,
            ];
        }
        if (array_diff_key($marks, $matched)) {
            $this->invalidChoice();
        }
        $status = $input['status'] ?? ($form['reviewStatus'] ?: $form['status']);
        if (
            !BarsLesson::number($status)
            || !isset($choices['LessonInfoStatusID'][$status]) && $status !== $form['status']
        ) {
            $this->invalidChoice();
        }
        $fields = array_replace(
            $form['hidden'],
            [
                'AttendanceSheetID' => $form['sheet'],
                'Date' => $date->format('d.m.Y'),
                'LessonTimeID' => $time,
                'LessonTypeID' => $form['type'],
                'Theme' => $preserveTheme ? $form['theme'] : Input::text($input + ['theme' => $form['theme']], 'theme', 200, false),
                'Lesson_EmployeeID' => $this->teacherIds(
                    $input['teachers'] ?? array_map(
                        static fn(string $id): array => ['id' => $id],
                        array_keys($form['teachers'])
                    ),
                    $form['teachers'] + $choices['Lesson_EmployeeID']
                ),
                'LessonInfoStatusID' => $status,
                'AttendanceSheetLessonStudentListSerialized' => json_encode(['AttendanceSheetLessonStudents' => $groups], JSON_THROW_ON_ERROR),
            ]
        );
        try {
            $this->client->submitJournalLesson($form['path'], $this->referer, $this->journal, $fields);
        } catch (ApiError $error) {
            if ($inSlot === null || $error->errorCode !== 'BARS_WRITE_UNCONFIRMED') {
                throw $error;
            }
            try {
                $after = $this->day($date);
            } catch (ApiError) {
                throw $error;
            }
            if (!array_filter($after, $inSlot)) {
                throw new ApiError(
                    502,
                    'BARS_WRITE_UNCONFIRMED',
                    'После отправки пара не появилась в журнале БАРС.',
                    ['retryAllowed' => true]
                );
            }
        }
    }
    private function createPath(): string
    {
        return BarsLesson::BASE . 'CreateLesson?ownerID=' . $this->journal . '&uip=tj';
    }
    private function upstreamForm(string $path): array
    {
        return BarsLesson::form($this->client->journalPage($path, $this->referer), $path, $this->journal);
    }
    private function readForm(
        DateTimeImmutable $date,
        array $input,
        ?array $existing = null,
        ?array $createForm = null,
    ): array {
        $lessonId = $input['lessonId'] ?? '';
        $editing = $lessonId !== '';
        $path = $this->createPath();
        if ($editing) {
            if (!BarsLesson::number($lessonId)) {
                $this->invalidChoice();
            }
            $lessonId = (string) $lessonId;
            if ($existing !== null || !$this->canOpen($date, $lessonId, $input['openKey'] ?? null)) {
                $lessons = array_column($existing ?? $this->day($date), null, 'id');
                if (empty($lessons[$lessonId]['editable'])) {
                    throw new ApiError(
                        404,
                        'BARS_LESSON_NOT_EDITABLE',
                        'Пара недоступна для редактирования в журнале группы.'
                    );
                }
            }
            $path = BarsLesson::BASE . 'EditLesson?lesID=' . $lessonId . '&uip=tj';
        }
        $form = $editing ? $this->upstreamForm($path) : $createForm ?? $this->upstreamForm($path);
        if ($editing && $form['closed']) {
            throw new ApiError(409, 'BARS_LESSON_NOT_EDITABLE', 'Пара закрыта для редактирования в журнале БАРС.');
        }
        $choices = $form['choices'];
        $selected = array_map(static fn(array $ids): string => (string) ($ids[0] ?? ''), $form['selected']);
        if ($editing && $form['date'] !== $date->format('d.m.Y')) {
            BarsLesson::invalid();
        }
        $sheet = $this->option($input, 'sheet', 'AttendanceSheetID', $choices, $selected);
        $type = $this->option($input, 'type', 'LessonTypeID', $choices, $selected);
        if ($editing && $sheet !== $selected['AttendanceSheetID']) {
            $this->invalidChoice();
        }
        $rosterJson = $form['initial'];
        if ($sheet !== $selected['AttendanceSheetID'] || !is_array($rosterJson)) {
            if ($editing) {
                BarsLesson::invalid();
            }
            $rosterJson = $this->client->journalJson(
                BarsLesson::BASE . 'JSON_AttendanceSheetLesson__StudentListInfo?asID=' . $sheet,
                $this->referer
            );
        }
        $roster = BarsLesson::roster($rosterJson, $sheet, $this->scope['code']);
        $teachers = array_intersect_key(
            $choices['Lesson_EmployeeID'],
            array_fill_keys($form['selected']['Lesson_EmployeeID'], true)
        );
        if (
            !$editing && ($sheet !== $selected['AttendanceSheetID'] || !$teachers)
            || $type !== $selected['LessonTypeID']
        ) {
            $teachers = $this->defaultTeachers($sheet, $type);
        }
        $time = $selected['LessonTimeID'];
        $status = $selected['LessonInfoStatusID'];
        $reviewStatus = '';
        foreach ($choices['LessonInfoStatusID'] as $id => $label) {
            if (BarsLesson::isUnderReview($label)) {
                $reviewStatus = (string) $id;
                break;
            }
        }
        $version = hash(
            'sha256',
            json_encode(
                [
                    $date->format('Y-m-d'),
                    $lessonId,
                    $sheet,
                    $type,
                    $roster,
                    $editing ? [
                        $time,
                        $status,
                        $form['theme'],
                        $selected['LessonTypeID'],
                        $choices['Lesson_EmployeeID'],
                    ] : [],
                ],
                JSON_THROW_ON_ERROR
            )
        );
        return $form + compact(
            'path',
            'sheet',
            'time',
            'type',
            'status',
            'reviewStatus',
            'editing',
            'roster',
            'teachers',
            'version'
        );
    }
    private function canOpen(DateTimeImmutable $date, string $lesson, mixed $key): bool
    {
        return is_string($key) && preg_match('/^(\d{10})\.([a-f0-9]{64})$/D', $key, $match) === 1 && (int) $match[1] >= time() && hash_equals($this->openSignature($date, $lesson, (int) $match[1]), $match[2]);
    }
    private function openSignature(DateTimeImmutable $date, string $lesson, int $expires): string
    {
        return Crypto::hash(
            'journal-open:'
                . implode(
                    ':',
                    [
                        $this->scope['actor'],
                        $this->scope['externalGroup'],
                        $this->journal,
                        $date->format('Y-m-d'),
                        $lesson,
                        $expires,
                    ]
                )
        );
    }
    private function option(array $input, string $key, string $field, array $choices, array $selected): string
    {
        $id = $input[$key] ?? $selected[$field];
        if (!BarsLesson::number($id) || !isset($choices[$field][$id]) && $id !== $selected[$field]) {
            $this->invalidChoice();
        }
        return (string) $id;
    }
    private function teacherIds(mixed $teachers, array $allowed): array
    {
        if (!is_array($teachers) || !array_is_list($teachers) || !$teachers || count($teachers) > 8) {
            $this->invalidChoice();
        }
        $ids = [];
        $results = [];
        foreach ($teachers as $teacher) {
            if (!is_array($teacher)) {
                $this->invalidChoice();
            }
            $id = $teacher['id'] ?? null;
            if (!BarsLesson::guid($id)) {
                $this->invalidChoice();
            }
            $id = strtolower($id);
            if (!isset($allowed[$id])) {
                $query = self::teacherQuery($teacher);
                $results[$query] ??= $this->teachers($query);
                if (!isset($results[$query][$id])) {
                    $this->invalidChoice();
                }
            }
            $ids[$id] = $id;
        }
        return array_values($ids);
    }
    public static function teacherQuery(array $input): string
    {
        $query = Input::text($input, 'q', 80);
        if (mb_strlen($query) < 2) {
            throw new ApiError(422, 'BARS_TEACHER_SEARCH', 'Введите хотя бы две буквы фамилии.');
        }
        return $query;
    }
    private function studentKey(string $sheet, string $id): string
    {
        return hash('sha256', $this->scope['externalGroup'] . ':' . $sheet . ':' . $id);
    }
    private function personKey(string $id): string
    {
        return Crypto::hash('journal-student:' . $this->scope['externalGroup'] . ':' . $id);
    }
    private function invalidChoice(): never
    {
        throw new ApiError(
            422,
            'BARS_LESSON_CHOICE',
            'Проверьте предмет, время, преподавателей и список студентов.'
        );
    }
}
