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
    private ?array $creation = null;
    public function __construct(private BarsClient $client, private array $scope, private ?\Closure $beginWrite = null)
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
            && count($form['teachers']) <= 1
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
    public function scheduledForm(DateTimeImmutable $date, string $id, array $planned): array
    {
        $lesson = $this->missingLesson($id, $planned, $this->day($date));
        $upstream = $this->upstreamForm($this->createPath());
        $choices = BarsJournalSchedule::choices($upstream['choices'], $lesson);
        $sheets = BarsJournalSchedule::lessonSheets($upstream['choices']['AttendanceSheetID'], $lesson);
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
        $linked = BarsJournalSchedule::links($this->checkableSchedule($planned), $day)[$id] ?? null;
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
        $teachers = $this->plannedTeachers($form, $match, correcting: true);
        if (!$teachers) {
            $teachers = $this->teachersFromSubjectSheets($form, $match) ?: $this->teachersFromJournal($date, $match);
        }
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
                'lessonId' => $id,
                'absent' => $absent,
                'status' => $form['status'],
                'teachers' => [['id' => (string) array_key_first($teachers)]],
            ],
            array_replace($form, ['teachers' => $teachers + $form['teachers']]),
            $day,
            preserveTheme: true
        );
        return ['saved' => true, 'teacher' => $match['teacher']];
    }
    private function plannedTeachers(array $form, array $lesson, bool $optional = false, bool $correcting = false): array
    {
        if (BarsJournalSchedule::multipleTeachers($lesson)) {
            return [];
        }
        $name = trim($lesson['teacherFullName'] ?? '' ?: $lesson['teacher']);
        if ($name === '' || BarsJournalSchedule::hasUnassignedTeacher($lesson)) {
            return [];
        }
        $available = BarsJournalSchedule::scheduledTeachers($form['teachers'] + $form['choices']['Lesson_EmployeeID'], $name);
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
        if ($correcting && count($available) > 1) {
            throw new ApiError(409, 'JOURNAL_TEACHER_MULTIPLE', 'Найдено несколько преподавателей. Выберите нужного в форме пары.');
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
    private function missingLesson(string $id, array $planned, array $existing): array
    {
        $comparison = BarsJournalSchedule::compare($this->checkableSchedule($planned), $existing);
        $missing = array_column($comparison['days'][0]['missing'] ?? [], null, 'id');
        return $missing[$id] ?? throw new ApiError(409, 'JOURNAL_CHANGED', 'Пара уже заполнена или расписание изменилось. Обновите журнал.');
    }
    public function save(DateTimeImmutable $date, array $input, array $planned = []): array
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
        if (!$form['editing'] && !isset($input['sheet'], $input['type'], $input['time'])) {
            $this->invalidChoice();
        }
        if (!empty($input['scheduledId'])) {
            $lesson = $this->missingLesson($input['scheduledId'], $planned, $existing);
            $chosen = [];
            foreach (['AttendanceSheetID' => 'sheet', 'LessonTypeID' => 'type', 'LessonTimeID' => 'time'] as $field => $key) {
                $id = $input[$key] ?? null;
                if (!BarsLesson::number($id) || !isset($form['choices'][$field][$id])) {
                    $this->invalidChoice();
                }
                $chosen[$field] = [$id => $form['choices'][$field][$id]];
            }
            if ($form['editing'] || in_array('', BarsJournalSchedule::choices($chosen, $lesson), true)) {
                throw new ApiError(409, 'JOURNAL_CHANGED', 'Предмет, подгруппа, время или тип не совпадают с РУЗ.');
            }
        }
        $this->writeForm($date, $input, $form, $existing);
        return ['saved' => true, 'source' => 'bars'];
    }
    public function sync(DateTimeImmutable $date, string $id, array $planned, ?string $confirmation): array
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
        $result = BarsJournalSchedule::reconcile($this->checkableSchedule($planned), $day);
        $planned = $result['schedule'];
        $comparison = $result['comparison'];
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
        // Даже точное совпадение предыдущей пары не доказывает явку на текущую.
        $review = hash('sha256', json_encode([$id, $form['version'], $choice, $teachers, $absent], JSON_THROW_ON_ERROR));
        if ($confirmation === null) {
            $students = $this->publicForm($form)['students'];
            $names = array_column(array_filter($students, static fn(array $row): bool => in_array($row['id'], $absent, true)), 'name');
            return [
                'status' => 'review', 'review' => $review, 'teacher' => implode(', ', $teachers),
                'total' => count($students), 'absent' => $names,
            ];
        }
        if (!hash_equals($review, $confirmation)) {
            return ['status' => 'manual', 'reason' => 'Состав пары или отметки изменились. Проверьте их вручную.'];
        }
        $this->writeForm(
            $date,
            $choice + [
                'absent' => $absent,
                'teachers' => array_map(static fn($id): array => ['id' => $id], array_keys($teachers)),
            ],
            array_replace($form, ['teachers' => $teachers + $form['teachers']]),
            $day
        );
        return ['status' => 'created'];
    }
    public function checkableSchedule(array $planned): array
    {
        foreach ($planned as &$row) {
            if (empty($row['subgroup'])) {
                $row['subgroup'] = BarsLesson::subgroup($row['title']);
            }
        }
        unset($row);
        if (!array_filter($planned, static fn(array $row): bool =>
            BarsLesson::isTrainingPractice($row['title']) || !empty($row['subgroup']))) {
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
        if (!$sheets) {
            return $planned;
        }
        $result = [];
        foreach ($planned as $lesson) {
            $matching = BarsJournalSchedule::sheets($sheets, $lesson['title']);
            if (!$matching && BarsLesson::isTrainingPractice($lesson['title'])) {
                continue;
            }
            if (!empty($lesson['subgroup']) && $matching) {
                $lesson['separateSheet'] = (bool) array_filter($matching, BarsLesson::subgroup(...));
                if (!$lesson['separateSheet'] && count($matching) === 1) {
                    $lesson['sharedSheet'] = true;
                }
            }
            $result[] = $lesson;
        }
        return $result;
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
            return null;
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
                if (!isset($people[$person])) {
                    return null;
                }
                array_push($absent, ...$people[$person]);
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
        if (!$this->reserveWrite(['lesson', $lessonId], function () use ($date, $lessonId, $before): bool {
            $fresh = array_column($this->day($date), null, 'id');
            if (!isset($fresh[$lessonId])) {
                return false;
            }
            if ($before[$lessonId] !== $fresh[$lessonId]) {
                throw new ApiError(409, 'JOURNAL_CHANGED', 'Перед удалением проверьте изменившуюся пару.');
            }
            return true;
        }, ['delete' => $this->effectKey(['lesson', $lessonId])])) {
            return ['deleted' => true, 'lessonId' => $lessonId, 'source' => 'bars'];
        }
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
    /** В квитанции остаются только отпечатки, без имён, текста занятия и списка студентов. */
    private static function formProof(
        string $sheet,
        string $type,
        string $time,
        string $status,
        string $theme,
        array $teachers,
        array $absent
    ): string {
        sort($teachers, SORT_STRING);
        sort($absent, SORT_STRING);
        return hash('sha256', json_encode(
            [$sheet, $type, $time, $status, $theme, $teachers, $absent], JSON_THROW_ON_ERROR
        ));
    }
    private function actualProof(array $form): string
    {
        $absent = [];
        foreach ($form['roster'] as $group) {
            foreach ($group['students'] as $id => $student) {
                if ($student['reason'] !== null) {
                    $absent[] = $this->studentKey($group['sheet'], $id);
                }
            }
        }
        return self::formProof(
            $form['sheet'], $form['type'], $form['time'], $form['status'], $form['theme'],
            array_keys($form['teachers']), $absent
        );
    }
    private function slotProof(string $start, string $title, string $type): string
    {
        return hash('sha256', json_encode([$this->journal, $start, $title, $type], JSON_THROW_ON_ERROR));
    }
    public function confirmWrite(DateTimeImmutable $date, string $lessonId, array $proof): array
    {
        $rows = $this->day($date);
        if (isset($proof['delete'])) {
            if ($lessonId !== '' && hash_equals($proof['delete'], $this->effectKey(['lesson', $lessonId]))
                && !isset(array_column($rows, null, 'id')[$lessonId])) {
                return ['deleted' => true, 'lessonId' => $lessonId, 'source' => 'bars'];
            }
        } else {
            foreach ($rows as $row) {
                if (!$row['editable'] || ($lessonId !== '' && (string) $row['id'] !== $lessonId)) {
                    continue;
                }
                $slot = $this->slotProof(
                    $row['start'], BarsLesson::subjectKey($row['title']), BarsJournalSchedule::typeKey($row['type'])
                );
                if (!hash_equals($proof['slot'], $slot)) {
                    continue;
                }
                $actual = $this->readForm($date, ['lessonId' => (string) $row['id']], $rows);
                if (hash_equals($proof['form'], $this->actualProof($actual))) {
                    return ['saved' => true, 'source' => 'bars'];
                }
            }
        }
        throw new ApiError(409, 'JOURNAL_OUTCOME_UNKNOWN',
            'Не удалось однозначно подтвердить результат в БАРС. Повторно ничего не отправлено. Проверьте журнал.');
    }
    private function effectKey(array $identity): string
    {
        return hash('sha256', json_encode([$this->journal, $identity], JSON_THROW_ON_ERROR));
    }
    /** false означает, что повторное чтение уже подтвердило нужный результат. */
    private function reserveWrite(array $identity, callable $verify, array $proof): bool
    {
        if ($this->beginWrite === null) {
            throw new \LogicException('Journal write requires an active reservation');
        }
        return ($this->beginWrite)($this->effectKey($identity), $verify, $proof);
    }
    private function writeForm(
        DateTimeImmutable $date,
        array $input,
        array $form,
        array $existing,
        bool $preserveTheme = false,
    ): void {
        $choices = $form['choices'];
        $time = $input['time'] ?? ($form['editing'] ? $form['time'] : '');
        if (!BarsLesson::number($time) || !isset($choices['LessonTimeID'][$time])) {
            $this->invalidChoice();
        }
        $sheetTitle = $choices['AttendanceSheetID'][$form['sheet']] ?? '';
        $typeLabel = $choices['LessonTypeID'][$form['type']] ?? '';
        if (!$sheetTitle || !$typeLabel || !preg_match_all('/\d{2}:\d{2}/', $choices['LessonTimeID'][$time], $times)) {
            BarsLesson::invalid();
        }
        $title = BarsLesson::subjectKey($sheetTitle);
        $subgroup = BarsLesson::subgroup($sheetTitle);
        $type = BarsJournalSchedule::typeKey($typeLabel);
        // Преподаватель может измениться при замене, поэтому проверяем реквизиты самой пары.
        $inSlot = static fn(array $row): bool => $row['start'] === $times[0][0]
            && BarsLesson::subjectKey($row['title']) === $title
            && BarsJournalSchedule::typeKey($row['type']) === $type
            && ($subgroup === '' || empty($row['subgroup']) || $row['subgroup'] === $subgroup);
        $lessonId = (string) ($input['lessonId'] ?? '');
        foreach ($existing as $row) {
            if ((string) $row['id'] !== $lessonId && $inSlot($row)) {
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
        if (BarsLesson::isClosed($choices['LessonInfoStatusID'][$status] ?? '')) {
            $this->invalidChoice();
        }
        $hidden = $form['hidden'];
        $fields = [
            'AttendanceSheetID' => $form['sheet'],
            'Date' => $date->format('d.m.Y'),
            'LessonTimeID' => $time,
            'LessonTypeID' => $form['type'],
            'Theme' => $preserveTheme ? $form['theme'] : Input::text($input + ['theme' => $form['theme']], 'theme', 200, false),
            'Lesson_EmployeeID' => $this->teacherIds(
                $input['teachers'] ?? null,
                $form['teachers'] + $choices['Lesson_EmployeeID']
            ),
            'LessonInfoStatusID' => $status,
            'AttendanceSheetLessonStudentListSerialized' => json_encode(['AttendanceSheetLessonStudents' => $groups], JSON_THROW_ON_ERROR),
        ];
        $identity = $form['editing'] ? ['lesson', $lessonId] : ['slot', $fields['Date'],
            (string) $form['sheet'], (string) $time, (string) $form['type']];
        $proof = [
            'slot' => $this->slotProof($times[0][0], $title, $type),
            'form' => self::formProof(
                (string) $form['sheet'], (string) $form['type'], (string) $time, (string) $status,
                $fields['Theme'], $fields['Lesson_EmployeeID'], array_keys($marks)
            ),
        ];
        if (!$this->reserveWrite($identity, function () use ($date, $input, $form, $inSlot, $lessonId, $proof, &$hidden): bool {
            $fresh = $this->day($date);
            foreach ($fresh as $row) {
                if ((string) $row['id'] !== $lessonId && $inSlot($row)) {
                    throw new ApiError(409, 'BARS_LESSON_EXISTS', 'Пара уже появилась в БАРС. Обновите журнал.');
                }
            }
            // Получаем новый экземпляр формы вместе с её актуальными скрытыми полями.
            $this->creation = null;
            $actual = $this->readForm($date, $lessonId === '' ? $input : ['lessonId' => $lessonId], $fresh);
            if ($actual['editing'] && hash_equals($proof['form'], $this->actualProof($actual))) {
                return false;
            }
            if (!hash_equals($form['version'], $actual['version'])) {
                throw new ApiError(409, 'JOURNAL_CHANGED', 'Данные БАРС изменились. Проверьте форму заново.');
            }
            $hidden = $actual['hidden'];
            return true;
        }, $proof)) {
            return;
        }
        try {
            $this->client->submitJournalLesson($form['path'], $this->referer, $this->journal, array_replace($hidden, $fields));
        } catch (ApiError $error) {
            if ($error->errorCode !== 'BARS_WRITE_UNCONFIRMED') {
                throw $error;
            }
        }
        $after = $this->range($date, $date, withAbsences: true);
        $matches = array_filter($after, static fn(array $row): bool =>
            $inSlot($row) && ($lessonId === '' || (string) $row['id'] === $lessonId)
            && (!isset($times[0][1]) || $times[0][1] === $row['end'])
            && ($subgroup === '' || $row['subgroup'] === $subgroup)
            && (!isset($row['attendanceCount']['absent']) || $row['attendanceCount']['absent'] === count($marks)));
        $unconfirmed = new ApiError(502, 'BARS_WRITE_UNCONFIRMED', 'Не удалось подтвердить пару и отметки. Обновите журнал перед повтором.');
        if (count($matches) !== 1) {
            throw $unconfirmed;
        }
        $saved = reset($matches);
        if ($saved['editable']) {
            // Одинаковое количество пропусков ещё не означает, что отмечены те же студенты.
            $actual = $this->readForm($date, ['lessonId' => $saved['id']], $after);
            if ($actual['sheet'] !== $form['sheet'] || $actual['type'] !== $form['type'] || $actual['time'] !== (string) $time) {
                throw $unconfirmed;
            }
            $teachers = array_fill_keys($fields['Lesson_EmployeeID'], true);
            if (array_fill_keys(array_keys($actual['teachers']), true) != $teachers) {
                throw new ApiError(502, 'JOURNAL_TEACHER_UNCONFIRMED', 'БАРС не подтвердил список преподавателей. Обновите журнал.');
            }
            $students = $this->publicForm($actual)['students'];
            $absences = array_column(array_filter($students, static fn(array $student): bool => $student['absent']), 'id');
            if (array_fill_keys($absences, true) != $marks) {
                throw $unconfirmed;
            }
            return;
        }
        // Для закрытой записи доступны только сведения из списка. Форму редактирования не открываем.
        $absences = $saved['absences'];
        if (!$absences['complete']) {
            throw $unconfirmed;
        }
        $expected = array_filter($this->publicForm($form)['students'], static fn(array $student): bool => isset($marks[$student['id']]));
        $normalize = static fn(string $name): string => BarsLesson::titleKey($name);
        $expectedNames = array_map($normalize, array_column($expected, 'name'));
        $actualNames = array_map($normalize, array_column($absences['items'], 'name'));
        if (array_count_values($expectedNames) != array_count_values($actualNames)) {
            throw $unconfirmed;
        }
    }
    private function createPath(): string
    {
        return BarsLesson::BASE . 'CreateLesson?ownerID=' . $this->journal . '&uip=tj';
    }
    private function upstreamForm(string $path): array
    {
        if ($path === $this->createPath() && $this->creation !== null) {
            return $this->creation;
        }
        $result = BarsLesson::form($this->client->journalPage($path, $this->referer), $path, $this->journal);
        if ($path === $this->createPath()) {
            $this->creation = $result;
        }
        return $result;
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
                        $form['selected']['Lesson_EmployeeID'],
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
