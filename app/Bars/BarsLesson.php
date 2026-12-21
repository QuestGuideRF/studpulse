<?php
declare(strict_types=1);
namespace StudPulse\Bars;
use DOMXPath;
use StudPulse\Http\ApiError;
/**
 * Идентифицирует занятия в журнале БАРС и сопоставляет их реквизиты с данными расписания.
 */
final class BarsLesson
{
    public const BASE = '/bars_web/SG/Lesson/';
    public const LIST = self::BASE . '_PartialListTrainingJournal_Lessons';
    public const EMPLOYEES = '/bars_web/Journal/JSON/JSON_Employee';
    public static function journalId(string $url): string
    {
        parse_str((string) parse_url($url, PHP_URL_QUERY), $query);
        $id = $query['tjID'] ?? null;
        if (!self::number($id)) {
            self::invalid();
        }
        return $id;
    }
    public static function listing(
        DOMXPath $page,
        string $journal,
        string $first,
        string $last,
        bool $withAbsences = false,
    ): array {
        $table = $page->query('//*[@id="tbl__PartialListTrainingJournal_Lessons"]')->item(0);
        if (!$table || $table->getAttribute('data-q-id') !== $journal) {
            self::invalid();
        }
        $lessons = [];
        foreach ($page->query('./tbody/tr[@data-les-id]', $table) as $row) {
            $id = $row->getAttribute('data-les-id');
            $label = $page->query('./td[1]/label', $row)->item(0);
            if (!self::number($id) || !$label) {
                self::invalid();
            }
            $description = BarsHtml::text($label);
            if (
                !preg_match(
                    '/^(\d{2}\.\d{2}\.\d{2,4}),\s*(\d+)\s+пара\s*\((\d{2}:\d{2})\s*[-–—]\s*(\d{2}:\d{2})\),\s*([^,(]+?)(?:\s*\(([^)]+)\))?,\s*(.+)$/uD',
                    $description,
                    $match
                )
            ) {
                self::invalid();
            }
            [
                ,
                $date,
                $slot,
                $start,
                $end,
                $type,
                $teacher,
                $title,
            ] = $match;
            $format = strlen($date) === 8 ? 'd.m.y' : 'd.m.Y';
            $parsed = \DateTimeImmutable::createFromFormat('!' . $format, $date);
            $day = $parsed ? $parsed->format('Y-m-d') : '';
            if (
                !$parsed
                || $parsed->format($format) !== $date
                || $day < $first
                || $day > $last
                || !preg_match('/^(?:[01]\d|2[0-3]):[0-5]\d$/D', $start)
                || !preg_match('/^(?:[01]\d|2[0-3]):[0-5]\d$/D', $end)
                || $start >= $end
            ) {
                self::invalid();
            }
            $status = '';
            foreach ($page->query('.//span[contains(concat(" ", normalize-space(@class), " "), " badge ")]', $row) as $badge) {
                $label = BarsHtml::text($badge);
                if ($status === '' || self::isUnderReview($label) || self::isClosed($label)) {
                    $status = $label;
                }
                if (self::isClosed($label)) {
                    break;
                }
            }
            $closed = self::isClosed($status);
            $operations = [];
            foreach (
                $page->query(
                    './/a[@href and not(@aria-disabled="true") and not(@disabled) and not(contains(concat(" ", normalize-space(@class), " "), " disabled "))]',
                    $row
                ) as $link
            ) {
                $href = $link->getAttribute('href');
                foreach (['EditLesson', 'DeleteLesson'] as $operation) {
                    $query = self::actionQuery($href, $operation);
                    if (($query['lesid'] ?? '') === $id && ($query['uip'] ?? '') === 'tj') {
                        $operations[$operation] = true;
                    }
                }
            }
            $lesson = [
                'id' => $id,
                'date' => $day,
                'slot' => (int) $slot,
                'title' => trim($title),
                'subgroup' => self::subgroup($title),
                'start' => $start,
                'end' => $end,
                'type' => trim($type),
                'teacher' => trim($teacher),
                'status' => $status,
                'agreement' => match (true) {
                    self::titleKey($status) === 'согласовано' => 'agreed',
                    self::isUnderReview($status) => 'pending',
                    default => null,
                },
                'editable' => !$closed && isset($operations['EditLesson']),
                'deletable' => !$closed && isset($operations['DeleteLesson']),
            ];
            $lesson += self::attendanceList($page, $row, $withAbsences);
            // Повтор той же строки безопасен. При конфликте одного ID нельзя
            // выбирать отметки для редактирования по порядку строк в HTML.
            if (isset($lessons[$id]) && $lessons[$id] !== $lesson) {
                self::invalid();
            }
            $lessons[$id] = $lesson;
        }
        $pager = $page->query('//*[@id="TrainingJournal_Lessons__Pager"]')->item(0);
        $next = $pager ? $page->query('.//a[@rel="next"]', $pager)->item(0)?->getAttribute('href') : null;
        $total = $pager && preg_match('/из\s+(\d+)/u', BarsHtml::text($pager), $match) ? (int) $match[1] : null;
        return ['items' => array_values($lessons), 'next' => $next, 'total' => $total];
    }
    public static function isClosed(string $status): bool
    {
        return in_array(self::titleKey($status), ['согласовано', 'закрыто'], true);
    }
    public static function isUnderReview(string $status): bool
    {
        return self::titleKey($status) === 'на рассмотрении';
    }
    private static function attendanceCount(string $summary): ?array
    {
        if (!preg_match('/присутств\p{L}*\s*[:—-]?\s*(\d+)\s*(?:чел|студент)/ui', $summary, $present)) {
            return null;
        }
        if (preg_match('/(?:отсутств|пропуск)\p{L}*\s*[:—-]?\s*(\d+)\s*(?:чел|студент)/ui', $summary, $absent)) {
            $missing = (int) $absent[1];
        } elseif (preg_match('/нет пропусков|отсутствующих нет|все присутствовали/ui', $summary)) {
            $missing = 0;
        } else {
            return null;
        }
        $presentCount = (int) $present[1];
        return ['present' => $presentCount, 'absent' => $missing, 'total' => $presentCount + $missing];
    }
    private static function attendanceList(DOMXPath $page, \DOMNode $row, bool $withNames): array
    {
        $headers = $absences = $marks = [];
        $status = '';
        $names = $withNames ? ' or ((self::span or self::a) and contains(concat(" ", normalize-space(@class), " "), " ls-item "))' : '';
        foreach ($page->query('./td[1]//*[contains(concat(" ", normalize-space(@class), " "), " ls-header ")' . $names . ']', $row) as $node) {
            $label = trim(preg_replace('/[\p{Z}\s]+/u', ' ', BarsHtml::text($node)));
            if (preg_match('/(?:^|\s)ls-header(?:\s|$)/', $node->getAttribute('class'))) {
                $headers[] = $label;
                $status = match (true) {
                    preg_match('/(?:^|[,;])\s*(?:отсутств|пропуск)/ui', $label) === 1 => 'Отсутствовал',
                    preg_match('/^присутств/ui', $label) === 1 => 'Присутствовал',
                    default => '',
                };
                continue;
            }
            $name = rtrim($label, ' ;,.');
            if ($status === '' || !preg_match('/^\p{L}[\p{L}\s.\-‐‑–—]{3,119}$/uD', $name)) {
                continue;
            }
            $absent = $status === 'Отсутствовал';
            $reason = trim($node->getAttribute('data-reason'));
            if ($absent) {
                $absences[$name] = ['name' => $name, 'reasonId' => null] + ($reason === '' ? [] : ['status' => $reason]);
            }
            $marks[$status . ':' . $name] = [
                'name' => $name, 'absent' => $absent, 'status' => $reason ?: $status,
            ];
        }
        $summary = implode(' ', $headers);
        $count = self::attendanceCount($summary);
        $result = ['attendanceCount' => $count];
        if ($withNames) {
            $expected = $count['absent'] ?? null;
            if ($expected === null && preg_match('/(?:отсутств|пропуск)\p{L}*\s*[:—-]?\s*(\d+)\s*(?:чел|студент)/ui', $summary, $match)) {
                $expected = (int) $match[1];
            } elseif ($expected === null && preg_match('/нет пропусков|отсутствующих нет|все присутствовали/ui', $summary)) {
                $expected = 0;
            }
            $result += [
                'absences' => ['complete' => $expected === count($absences), 'items' => array_values($absences)],
                'attendanceNames' => array_values($marks),
            ];
        }
        return $result;
    }
    private static function actionQuery(string $action, string $operation): ?array
    {
        $url = parse_url($action);
        if (
            !$url
            || ($url['path'] ?? '') !== self::BASE . $operation
            || isset($url['user'])
            || isset($url['pass'])
            || isset($url['fragment'])
            || isset($url['host']) && strtolower($url['host']) !== 'bars.mpei.ru'
            || ($url['port'] ?? 443) !== 443
            || ($url['scheme'] ?? 'https') !== 'https'
        ) {
            return null;
        }
        parse_str($url['query'] ?? '', $query);
        return array_change_key_case($query, CASE_LOWER);
    }
    public static function deletion(DOMXPath $page, string $lesson, string $journal): array
    {
        foreach ($page->query('//form[translate(@method,"POST","post")="post" and .//input[@name="__RequestVerificationToken"]]') as $form) {
            $action = $form->getAttribute('action');
            $query = self::actionQuery($action, 'DeleteLesson');
            if ($query === null) {
                continue;
            }
            $fields = self::hiddenFields($page, $form);
            $lower = array_change_key_case($fields, CASE_LOWER);
            if (
                empty($fields['__RequestVerificationToken'])
                || ($query['lesid'] ?? $lower['lesid'] ?? $lower['lessonid'] ?? $lower['id'] ?? '') !== $lesson
                || ($query['uip'] ?? 'tj') !== 'tj'
                || ($lower['uipath'] ?? 'tj') !== 'tj'
                || ($lower['trainingjournalid'] ?? $journal) !== $journal
                || ($query['tjid'] ?? $journal) !== $journal
                || array_diff_key($query, array_fill_keys(['lesid', 'uip', 'tjid', '_'], true))
            ) {
                continue;
            }
            foreach (['lesid', 'lessonid', 'id'] as $key) {
                if (isset($lower[$key]) && $lower[$key] !== $lesson) {
                    continue 2;
                }
            }
            $actionQuery = parse_url($action, PHP_URL_QUERY);
            return [
                'path' => self::BASE . 'DeleteLesson' . ($actionQuery ? '?' . $actionQuery : ''),
                'fields' => $fields,
            ];
        }
        throw new ApiError(502, 'BARS_DELETE_FORM', 'БАРС не открыл форму удаления для этой пары.');
    }
    public static function form(DOMXPath $page, string $path, string $journal): array
    {
        $form = $page->query('//form[.//*[@name="LessonTimeID"] and .//input[@name="__RequestVerificationToken"]]')->item(0);
        $action = $form?->getAttribute('action') ?? '';
        if (
            !$form
            || strtolower($form->getAttribute('method')) !== 'post'
            || (parse_url($action, PHP_URL_HOST) ?? 'bars.mpei.ru') !== 'bars.mpei.ru'
            || parse_url($action, PHP_URL_PATH) !== parse_url($path, PHP_URL_PATH)
        ) {
            self::invalid();
        }
        parse_str((string) parse_url($action, PHP_URL_QUERY), $actual);
        parse_str((string) parse_url($path, PHP_URL_QUERY), $expected);
        if (array_intersect_key($actual, $expected) != $expected) {
            self::invalid();
        }
        $hidden = self::hiddenFields($page, $form);
        if (
            empty($hidden['__RequestVerificationToken'])
            || ($hidden['UIPath'] ?? '') !== 'tj'
            || isset($hidden['TrainingJournalID']) && $hidden['TrainingJournalID'] !== $journal
        ) {
            self::invalid();
        }
        $choices = [];
        $selected = [];
        foreach (
            [
                'AttendanceSheetID',
                'LessonTimeID',
                'LessonTypeID',
                'Lesson_EmployeeID',
                'LessonInfoStatusID',
            ] as $name
        ) {
            foreach (
                $page->query(
                    './/select[@name="' . $name . '"]//option[not(@disabled) and not(parent::optgroup[@disabled])]',
                    $form
                ) as $option
            ) {
                $id = $option->getAttribute('value');
                if ($name === 'Lesson_EmployeeID' ? self::guid($id) : self::number($id)) {
                    if ($name === 'Lesson_EmployeeID') {
                        $id = strtolower($id);
                    }
                    $choices[$name][$id] = BarsHtml::text($option);
                    if ($option->hasAttribute('selected')) {
                        $selected[$name][] = $id;
                    }
                }
            }
            $choices[$name] ??= [];
            $selected[$name] ??= [];
            if ($name !== 'Lesson_EmployeeID' && !$selected[$name]) {
                $selected[$name] = isset($hidden[$name]) ? [$hidden[$name]] : array_slice(array_keys($choices[$name]), 0, 1);
            }
        }
        $theme = $page->query('.//input[@name="Theme"]', $form)->item(0)?->getAttribute('value') ?? '';
        $date = $page->query('.//input[@name="Date"]', $form)->item(0)?->getAttribute('value') ?? '';
        $initial = json_decode($hidden['AttendanceSheetLessonStudentListSerialized'] ?? '', true);
        unset($hidden['AttendanceSheetLessonStudentListSerialized']);
        $statusOption = $page->query('.//select[@name="LessonInfoStatusID"]//option[@selected]', $form)->item(0);
        $status = $statusOption ? BarsHtml::text($statusOption) : $choices['LessonInfoStatusID'][$selected['LessonInfoStatusID'][0] ?? ''] ?? '';
        $closed = self::isClosed($status);
        return compact('choices', 'selected', 'hidden', 'theme', 'date', 'initial', 'closed');
    }
    private static function hiddenFields(DOMXPath $page, \DOMNode $form): array
    {
        $hidden = [];
        foreach ($page->query('.//input[@type="hidden" and @name and not(@disabled)]', $form) as $field) {
            $name = $field->getAttribute('name');
            if (preg_match('/^[a-zA-Z_][a-zA-Z0-9_]{0,100}$/D', $name)) {
                $hidden[$name] = $field->getAttribute('value');
            }
        }
        return $hidden;
    }
    public static function roster(array $source, string $sheet, string $group): array
    {
        $groups = $source['AttendanceSheetLessonStudents'] ?? null;
        if (!is_array($groups) || !$groups) {
            self::invalid();
        }
        $result = [];
        foreach ($groups as $row) {
            $rowGroup = $row['StudyGroupName'] ?? null;
            if (
                !self::number($row['AttendanceSheetID'] ?? null)
                || !is_string($rowGroup)
                || BarsGroupCode::key($rowGroup) !== BarsGroupCode::key($group)
                || !is_array($row['Students'] ?? null)
            ) {
                self::invalid();
            }
            $students = [];
            foreach ($row['Students'] as $student) {
                $id = $student['StudentID'] ?? null;
                $name = $student['DisplayName'] ?? null;
                $reason = $student['LessonSkipReasonID'] ?? null;
                if (
                    !self::guid($id)
                    || !is_string($name)
                    || trim($name) === ''
                    || $reason !== null && !self::number($reason)
                ) {
                    self::invalid();
                }
                $students[$id] = ['name' => $name, 'reason' => $reason];
            }
            $result[] = [
                'sheet' => (string) $row['AttendanceSheetID'],
                'show' => (string) ($row['Show'] ?? 's'),
                'students' => $students,
            ];
        }
        if (!in_array($sheet, array_column($result, 'sheet'), true)) {
            self::invalid();
        }
        if (!array_filter(array_column($result, 'students'))) {
            self::invalid();
        }
        return $result;
    }
    public static function teachers(array $options): array
    {
        $items = [];
        foreach ($options as $key => $option) {
            if (self::guid($key) && is_string($option) && trim($option) !== '') {
                $items[strtolower($key)] = trim($option);
                continue;
            }
            if (!is_array($option)) {
                continue;
            }
            $option = array_change_key_case($option, CASE_LOWER);
            if (!empty($option['disabled'])) {
                continue;
            }
            if (is_array($option['children'] ?? null)) {
                $items += self::teachers($option['children']);
                continue;
            }
            $ids = array_filter(
                [
                    $option['employeeid'] ?? null,
                    $option['id'] ?? null,
                    $option['value'] ?? null,
                    $key,
                ],
                self::guid(...)
            );
            $id = reset($ids);
            $label = $option['fio'] ?? $option['fullname'] ?? $option['text'] ?? $option['label'] ?? $option['name'] ?? null;
            if (self::guid($id) && is_string($label)) {
                $label = trim(html_entity_decode(strip_tags($label), ENT_QUOTES | ENT_HTML5, 'UTF-8'));
                if ($label !== '') {
                    $items[strtolower($id)] = trim(preg_replace('/\s*\(\)\s*$/u', '', $label));
                }
            } else {
                $items += self::teachers($option);
            }
        }
        return $items;
    }
    public static function teacherSearch(array $labels, string $query): array
    {
        $normalize = static function (string $text): array {
            preg_match_all('/[\p{L}\p{N}_-]+/u', str_replace('ё', 'е', mb_strtolower($text)), $words);
            return $words[0];
        };
        $words = $normalize($query);
        return $words ? array_filter(
            $labels,
            static function (string $label) use ($words, $normalize): bool {
                $name = $normalize($label);
                foreach ($words as $word) {
                    if (!array_filter($name, static fn(string $part): bool => str_starts_with($part, $word))) {
                        return false;
                    }
                }
                return true;
            }
        ) : [];
    }
    public static function titleKey(string $title): string
    {
        $title = preg_replace('/\s*\((?:зач[её]т|экзамен|защита).*$/ui', '', $title);
        return str_replace('ё', 'е', mb_strtolower(trim(preg_replace('/\s+/u', ' ', $title), ' .')));
    }
    // Считываем только явно подписанную подгруппу. Номер в названии курса не является подгруппой.
    private const SUBGROUP = '/(?:\s+|[,(\[]\s*)(?:подгруппа|п\s*\/\s*г\.?)\s*№?\s*(\d+)\s*[)\]]?$/uiD';

    public static function subgroup(string $title): string
    {
        return preg_match(self::SUBGROUP, self::titleKey($title), $parts) ? (string) (int) $parts[1] : '';
    }

    public static function subjectKey(string $title): string
    {
        $key = rtrim(preg_replace(self::SUBGROUP, '', self::titleKey($title)), " ,");
        return match (true) {
            in_array(
                $key,
                [
                    'английский',
                    'английский язык',
                    'иностранный язык',
                    'иностранный язык (английский)',
                    'иностранный язык (английский язык)',
                ],
                true
            ) => 'иностранный язык',
            in_array($key, ['черчение', 'инженерная графика', 'инженерная и компьютерная графика'], true) => 'инженерная и компьютерная графика',
            in_array(
                $key,
                ['спортивные секции', 'элективные дисциплины по физической культуре и спорту'],
                true
            ) => 'спортивные секции',
            $key === 'офз' => 'основы фундаментальных знаний',
            preg_match('/^(?:учебная практика\s*:\s*)?ознакомительная практика(?:$|[, (])/u', $key) === 1 => 'ознакомительная практика',
            preg_match('/^физика\s*(?:[.(\-–—]\s*)?лаб(?:\.|ораторн).*$/uD', $key) === 1 => 'физика',
            default => $key,
        };
    }
    public static function isSharedJournalSubject(string $key): bool
    {
        return in_array($key, ['спортивные секции', 'основы фундаментальных знаний'], true);
    }
    public static function isTrainingPractice(string $title): bool
    {
        $key = self::subjectKey($title);
        return $key === 'ознакомительная практика' || preg_match('/^учебная практика(?:$|[: (])/u', $key) === 1;
    }
    public static function number(mixed $id): bool
    {
        return (is_string($id) || is_int($id)) && preg_match('/^[1-9]\d{0,12}$/D', (string) $id) === 1;
    }
    public static function guid(mixed $id): bool
    {
        return is_string($id) && preg_match('/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/iD', $id) === 1;
    }
    public static function invalid(): never
    {
        throw new ApiError(
            502,
            'BARS_LESSON_FORMAT',
            'БАРС вернул неожиданную форму занятия. Откройте журнал БАРС и проверьте запись.'
        );
    }
}
