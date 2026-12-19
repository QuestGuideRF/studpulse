<?php
declare(strict_types=1);
namespace StudPulse\Bars;
use DOMElement;
use DOMXPath;
use StudPulse\Config;
use StudPulse\Domain\{GroupRating, GroupRatingGrades};
use StudPulse\Http\ApiError;
use ZipArchive;
/**
 * Разбирает оценки из группового отчёта БАРС для сверки с составом учебной группы.
 */
final class BarsGroupGradeReport
{
    public const PATH = '/bars_web/R/StudyGroupControlWeekAndCurrentScoreBySemesterID/Main';
    public static function form(DOMXPath $page, array $scope, string $reportPage = self::PATH): array
    {
        $code = $scope['canonical_code'];
        $foundForm = false;
        foreach ($page->query('//form[translate(@method,"POST","post")="post"][.//select[@name="SemesterID"]]') as $form) {
            $path = self::reportPath($form->getAttribute('action'), $code, $reportPage);
            $group = $page->query('.//input[@name="StudyGroupName"]', $form)->item(0);
            if (
                !$path
                || strcasecmp((string) parse_url($path, PHP_URL_PATH), $reportPage) !== 0
                || !$group
                || $group->getAttribute('value') !== '' && BarsGroupCode::key($group->getAttribute('value')) !== BarsGroupCode::key($code)
            ) {
                continue;
            }
            $foundForm = true;
            $semesters = [];
            foreach ($page->query('.//select[@name="SemesterID"]/option', $form) as $option) {
                $id = $option->getAttribute('value');
                if (ctype_digit($id) && GroupRating::matchesTerm($scope, BarsHtml::text($option))) {
                    $semesters[$id] = $id;
                }
            }
            if (count($semesters) !== 1) {
                continue;
            }
            $fields = [];
            foreach ($page->query('.//input[@type="hidden"][@name][not(@disabled)]', $form) as $input) {
                $fields[$input->getAttribute('name')] = $input->getAttribute('value');
            }
            $fields['StudyGroupName'] = $code;
            $fields['SemesterID'] = reset($semesters);
            return [$path, $fields];
        }
        if ($foundForm) {
            throw new ApiError(502, 'BARS_GROUP_REPORT_PERIOD', 'Не удалось однозначно определить семестр в ведомости БАРС.');
        }
        throw new ApiError(403, 'BARS_GROUP_REPORT_ACCESS', 'БАРС не открыл отчёт для этой группы.');
    }
    public static function reportPath(string $href, string $code, string $reportPage = self::PATH): ?string
    {
        $url = parse_url($href);
        if (
            !$url
            || strtolower($url['scheme'] ?? 'https') !== 'https'
            || strcasecmp($url['host'] ?? 'bars.mpei.ru', 'bars.mpei.ru') !== 0
            || ($url['port'] ?? 443) !== 443
            || isset($url['pass'])
            || isset($url['user'])
            || isset($url['fragment'])
        ) {
            return null;
        }
        $path = $url['path'] ?? '';
        if (strcasecmp($path, self::TEMPORARY_FILE) === 0) {
            $fields = [];
            foreach (explode('&', $url['query'] ?? '') as $part) {
                [$name, $value] = array_pad(explode('=', $part, 2), 2, '');
                if (!in_array($name, ['resFileName', 'contentType'], true) || isset($fields[$name])) {
                    return null;
                }
                $fields[$name] = urldecode($value);
            }
            return self::temporaryFilePath($fields['resFileName'] ?? '', $fields['contentType'] ?? '');
        }
        $prefix = preg_quote(dirname($reportPage), '~');
        if (!preg_match('~^(?:' . $prefix . '/[a-z_]+|/bars_web/Report/(?:Download|Export)[a-z_]*)$~iD', $path)) {
            return null;
        }
        parse_str($url['query'] ?? '', $query);
        foreach (array_change_key_case($query) as $key => $value) {
            if (
                in_array($key, ['sgname', 'studygroupname'], true)
                && (!is_string($value) || BarsGroupCode::key($value) !== BarsGroupCode::key($code))
            ) {
                return null;
            }
        }
        return $path . (isset($url['query']) ? '?' . $url['query'] : '');
    }
    private const TEMPORARY_FILE = '/bars_web/WebDocGenerator/GetTemporaryFile';
    private const XLSX_TYPE = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
    private static function temporaryFilePath(string $name, string $contentType): ?string
    {
        if (
            $contentType !== self::XLSX_TYPE
            || !preg_match(
                '~^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}_([^/\\\\:\x00-\x1f\x7f]{1,160})\.xlsx$~iuD',
                $name
            )
        ) {
            return null;
        }
        return self::TEMPORARY_FILE . '?'
            . http_build_query(['resFileName' => $name, 'contentType' => $contentType], '', '&', PHP_QUERY_RFC3986);
    }
    public static function responseDownload(array|string $json, string $code, string $reportPage = self::PATH): ?string
    {
        if (is_string($json)) {
            return self::reportPath($json, $code, $reportPage);
        }
        if (($json['success'] ?? null) === false) {
            return null;
        }
        if (is_string($json['resFileName'] ?? null) && is_string($json['contentType'] ?? null)) {
            return self::temporaryFilePath($json['resFileName'], $json['contentType']);
        }
        $links = [];
        foreach ($json as $value) {
            if (!is_string($value) && !is_array($value)) {
                continue;
            }
            $path = self::responseDownload($value, $code, $reportPage);
            if ($path !== null) {
                $links[$path] = $path;
            }
        }
        return count($links) === 1 ? reset($links) : null;
    }
    public static function downloadLink(DOMXPath $page, string $code, string $reportPage = self::PATH): ?string
    {
        foreach ($page->query('//a[@href]') as $link) {
            $href = $link->getAttribute('href');
            $label = BarsHtml::text($link) . ' ' . $link->getAttribute('title');
            if (
                preg_match('/xlsx|excel|скачать|выгрузить/iu', $label . ' ' . $href)
                && ($path = self::reportPath($href, $code, $reportPage)) !== null
            ) {
                return $path;
            }
        }
        return null;
    }
    public static function parseSnapshot(string $response, array $roster): ?array
    {
        $evidence = [];
        $rows = self::reportRows($response, $evidence);
        return self::snapshot($rows, $roster, $evidence);
    }
    public static function reportRows(string $response, ?array &$evidence = null): array
    {
        if (str_starts_with($response, "PK\x03\x04")) {
            return self::xlsxRows($response);
        }
        $grids = [];
        $page = BarsHtml::document($response);
        foreach ($page->query('//table') as $table) {
            $grid = [];
            foreach ($page->query('./tr | ./thead/tr | ./tbody/tr | ./tfoot/tr', $table) as $rowIndex => $row) {
                if ($rowIndex >= 5000) {
                    break;
                }
                $column = 0;
                foreach ($page->query('./td | ./th', $row) as $cell) {
                    while (isset($grid[$rowIndex][$column])) {
                        $column++;
                    }
                    if ($column >= 300) {
                        break;
                    }
                    $width = max(1, min(300 - $column, (int) $cell->getAttribute('colspan')));
                    $height = max(1, min(8, (int) $cell->getAttribute('rowspan')));
                    $label = BarsHtml::text($cell);
                    $zero = str_starts_with($label, '0');
                    $confirmed = false;
                    if ($zero || $evidence !== null && ($cell->hasAttributes() || $cell->childElementCount)
                        && preg_match('/^(?:\d|К$|зач)/iu', $label)) {
                        $hints = BarsSections::gradeHints($page, $cell);
                        if (($hints['graded'] ?? null) === false
                            && ($evidence !== null || preg_match('/^0+(?:[.,]0+)?$/D', $label))) {
                            $label = '';
                        } elseif ($evidence !== null && $zero) {
                            $confirmed = !empty($hints['graded']) || isset($hints['marked_at']);
                        }
                    }
                    for ($r = $rowIndex; $r < $rowIndex + $height; $r++) {
                        for ($c = $column; $c < $column + $width; $c++) {
                            $grid[$r][$c] = $label;
                            if ($confirmed) {
                                $evidence[count($grids)][$r][$c] = true;
                            }
                        }
                    }
                    $column += $width;
                }
            }
            ksort($grid);
            $grids[] = $grid;
        }
        return $grids;
    }
    public static function scores(array $grids, array $roster): ?array
    {
        return self::snapshot($grids, $roster)['scores'] ?? null;
    }
    /**
     * Разбирает оценки и отдельные показатели ведомости. Нераспознанная ячейка
     * делает снимок частичным, даже если остальные оценки студента прочитаны.
     */
    public static function snapshot(array $grids, array $roster, array $evidence = []): ?array
    {
        $names = [];
        foreach ($roster as $student) {
            foreach (self::nameKeys($student['display_name']) as $key) {
                $names[$key][$student['external_id']] = $student['external_id'];
            }
        }
        $scores = [];
        $metrics = [];
        $unrecognized = [];
        foreach ($grids as $grid => $rows) {
            $columns = [];
            $metricColumns = [];
            $matched = [];
            foreach ($rows as $index => $row) {
                $student = null;
                foreach ($row as $value) {
                    foreach (self::nameKeys($value) as $key) {
                        if (count($names[$key] ?? []) === 1) {
                            $student = reset($names[$key]);
                            break 2;
                        }
                    }
                }
                if ($student === null) {
                    $layout = self::subjectColumns($rows, $index);
                    $summary = self::metricColumns($row);
                    if ($layout || $summary) {
                        $columns = $layout;
                        $metricColumns = $summary;
                    }
                    continue;
                }
                if ((!$columns && !$metricColumns) || isset($matched[$student])) {
                    continue;
                }
                $matched[$student] = true;
                $scores[$student] ??= [];
                foreach ($metricColumns as $metric => $column) {
                    $value = $row[$column] ?? '';
                    $number = $metric === 'average' ? GroupRatingGrades::current($value) : BarsStatistics::ratingValue($value);
                    if ($number !== null) {
                        $metrics[$student][$metric] = $number;
                    } elseif ($metric === 'average' && self::emptyMark($value)
                        && !array_key_exists('average', $metrics[$student] ?? [])) {
                        $metrics[$student]['average'] = null;
                    }
                }
                $occurrences = [];
                foreach ($columns as $layout) {
                    [$title, $controls, $currentColumn, $examColumn, $finalColumn] = $layout;
                    $labels = $layout[5] ?? [];
                    $current = GroupRatingGrades::current(GroupRatingGrades::marks($row[$currentColumn ?? -1] ?? '')[0]);
                    [$exam, $examRetake, $examAttempts] = GroupRatingGrades::observations($row[$examColumn ?? -1] ?? '');
                    [$final, $finalRetake, $finalAttempts] = GroupRatingGrades::observations($row[$finalColumn ?? -1] ?? '');
                    $assessments = [];
                    foreach ($controls as $at => $label) {
                        $cell = $row[$at] ?? '';
                        [$mark, $retake, $attempts] = GroupRatingGrades::observations($cell);
                        if ($mark === null && $retake === null && !self::emptyMark($cell)) {
                            continue;
                        }
                        // При выгрузке XLSX признаки из HTML недоступны. Для КМ проверяем дату самой оценки.
                        if ($mark === '0' && empty($evidence[$grid][$index][$at])
                            && BarsHtml::score($cell)[1] === null) {
                            $mark = $retake = null;
                            $attempts = [];
                        }
                        $assessments[] = [
                            'title' => $label,
                            'kind' => GroupRatingGrades::assessmentKind($label),
                            'mark' => $mark,
                            'retake' => $retake,
                            'attempts' => $attempts,
                        ];
                    }
                    foreach ([...array_keys($controls), $currentColumn, $examColumn, $finalColumn] as $at) {
                        $value = $row[$at ?? -1] ?? '';
                        if (!self::emptyMark($value) && GroupRatingGrades::marks($value) === [null, null]) {
                            $unrecognized[$student] = true;
                        }
                    }
                    $number = $occurrences[$title] = ($occurrences[$title] ?? 0) + 1;
                    if ($current !== null || $exam !== null || $final !== null || $examRetake !== null || $finalRetake !== null || $assessments) {
                        $rankKey = hash('sha256', $title . "\0" . $number);
                        $subject = [
                            'rankKey' => $rankKey,
                            'reportSubject' => true,
                            'title' => $title,
                            'current' => $current,
                            'exam' => $exam,
                            'examTitle' => $labels['exam'] ?? null,
                            'examRetake' => $examRetake,
                            'examAttempts' => $examAttempts,
                            'final' => $final,
                            'finalTitle' => $labels['final'] ?? null,
                            'finalRetake' => $finalRetake,
                            'finalAttempts' => $finalAttempts,
                            'assessments' => $assessments,
                        ];
                        if (isset($scores[$student][$rankKey])) {
                            $subject = GroupRatingGrades::mergeMarks($scores[$student][$rankKey], $subject, fillMissing: true);
                        }
                        $scores[$student][$rankKey] = $subject;
                    }
                }
            }
        }
        foreach ($unrecognized as $student => $_) {
            if (!$scores[$student] && empty($metrics[$student])) {
                unset($scores[$student]);
            }
        }
        return $scores ? [
            'scores' => array_map('array_values', $scores),
            'metrics' => $metrics,
            'incomplete' => $unrecognized !== [] || count($scores) < count($roster),
        ] : null;
    }
    private static function emptyMark(string $cell): bool
    {
        return preg_match('/^(?:[-–—−]+|нет оценки|не выставлен[ао]?|не оцен[её]н[ао]?|ожидается|неявка|н\/?а|pending|ungraded)?$/iuD', trim($cell)) === 1;
    }
    private static function metricColumns(array $row): array
    {
        $columns = [];
        $labels = [
            'average' => '/^средний\s+балл(?:\s+по\s+дисциплинам)?$/iuD',
            'studyRating' => '/^учебный\s+рейтинг(?:\s+студента)?$/iuD',
        ];
        $hasName = false;
        foreach ($row as $column => $value) {
            $value = trim($value);
            $hasName = $hasName || preg_match('/^(?:ФИО|Ф\.\s*И\.\s*О\.|Фамилия(?:\s+И\.\s*О\.)?|Студент(?:ы)?)$/iuD', $value);
            foreach ($labels as $metric => $pattern) {
                if (preg_match($pattern, $value)) {
                    $columns[$metric] = $column;
                }
            }
        }
        return $hasName ? $columns : [];
    }
    private static function subjectColumns(array $rows, int $index): array
    {
        $marks = array_keys(array_filter(
            $rows[$index],
            static fn(string $label): bool => self::columnKind(trim($label), false) === 'current'
        ));
        $columns = [];
        $first = 0;
        $disciplineRow = null;
        for ($header = $index - 1; $header >= max(0, $index - 8); $header--) {
            if (mb_strtolower(trim($rows[$header][0] ?? '')) === 'дисциплина') {
                $disciplineRow = $header;
                break;
            }
        }
        if ($disciplineRow === null) {
            // В выгрузках без подписи «Дисциплина» объединённые заголовки видны по соседним колонкам.
            for ($header = $index - 1; $header >= max(0, $index - 3); $header--) {
                foreach ($marks as $column) {
                    $title = trim($rows[$header][$column] ?? '');
                    if (
                        $title !== '' && self::columnKind($title, false) === null
                        && in_array($title, [$rows[$header][$column - 1] ?? '', $rows[$header][$column + 1] ?? ''], true)
                    ) {
                        $disciplineRow = $header;
                        break 2;
                    }
                }
            }
        }
        if ($disciplineRow !== null) {
            $headings = $rows[$disciplineRow];
            // В некоторых XLSX название стоит только в первой ячейке блока, без mergeCells.
            $subject = null;
            foreach ($rows[$index] as $column => $label) {
                $title = trim($headings[$column] ?? '');
                if ($title === '' && $subject !== null && isset($columns[$first])) {
                    $title = $subject;
                }
                if ($title !== $subject) {
                    $subject = $title;
                    if ($title !== '' && !preg_match('/^(?:Дисциплина|Средний\s+балл|Учебный\s+рейтинг|Студент|ФИО)/iu', $title)) {
                        $columns[$column] = [mb_substr($title, 0, 200), [], null, null, null];
                        $first = $column;
                    }
                }
                if ($title === '' || !isset($columns[$first]) || $columns[$first][0] !== mb_substr($title, 0, 200)) {
                    continue;
                }
                $label = trim($label);
                if ($label === '' || preg_match('/^(?:№\s*)?\d+$/uD', $label)) {
                    for ($parent = $index - 1; $parent > $disciplineRow; $parent--) {
                        $heading = trim($rows[$parent][$column] ?? '');
                        if (self::columnKind($heading, false) === 'assessment') {
                            $label = trim($heading . ' ' . $label);
                            break;
                        }
                    }
                }
                self::collectColumn($columns[$first], $column, $label, true);
            }
            if ($columns) {
                $firstColumn = array_key_first($columns);
                $studentFields = array_filter($rows[$index], static fn(int $at): bool => $at < $firstColumn, ARRAY_FILTER_USE_KEY);
                if (array_filter($studentFields, static fn(string $label): bool => ctype_digit(trim($label)))) {
                    return [];
                }
                $recognized = array_filter($columns, static fn(array $layout): bool => $layout[1] || isset($layout[2]) || isset($layout[3]) || isset($layout[4]));
                if ($recognized) {
                    return $recognized;
                }
            }
        }
        // Некоторые старые выгрузки дают только колонки ТБ как границы дисциплин.
        foreach ($marks as $column) {
            $title = self::subjectTitle($rows, $index, $column, $first, $disciplineRow);
            $layout = [mb_substr($title ?? '', 0, 200), [], $column, null, null];
            for ($at = $first; $at < $column; $at++) {
                self::collectColumn($layout, $at, trim($rows[$index][$at] ?? ''), false);
            }
            $next = $column + 1;
            for (; $next <= $column + 2; $next++) {
                $label = trim($rows[$index][$next] ?? '');
                if (!in_array(self::columnKind($label, false), ['exam', 'final'], true)) {
                    break;
                }
                self::collectColumn($layout, $next, $label, false);
            }
            if ($title !== null && !preg_match('/^средний\s+балл\b/iu', $title)) {
                $columns[$column] = $layout;
            }
            $first = $next;
        }
        return $columns;
    }
    private static function collectColumn(array &$layout, int $column, string $label, bool $withinSubject): void
    {
        $kind = self::columnKind($label, $withinSubject);
        $field = ['current' => 2, 'exam' => 3, 'final' => 4][$kind] ?? null;
        if ($field !== null && $layout[$field] === null) {
            $layout[$field] = $column;
            if ($kind !== 'current') {
                $layout[5][$kind] = $label;
            }
        } elseif ($kind === 'assessment' || $field !== null && $field !== 2) {
            $layout[1][$column] = $label;
        }
    }
    private static function columnKind(string $label, bool $withinSubject): ?string
    {
        $kind = GroupRatingGrades::assessmentKind($label);
        if ($kind !== 'assessment') {
            return $kind === 'control_week' ? 'assessment' : $kind;
        }
        if (
            preg_match(
                '/^(?:КН|КМ|ЛР|ПР|КР|РГР)(?:\s*№?\s*\d+)?$|^(?:контрольн|лаборатор|практич|тест|коллоквиум|домашн|курсов|самостоятельн|индивидуальн|расч[её]тн)/iu',
                $label
            )
        ) {
            return 'assessment';
        }
        if (
            $withinSubject
            && preg_match('/\p{L}/u', $label)
            && !preg_match(
                '/^(?:№|№\s*п\/п|ФИО|Фамилия|Имя|Отчество|Группа|Учебная группа|Студент|Семестр|Дисциплина|Оценки|Сумма|Средний балл(?: по дисциплинам)?|Учебный рейтинг(?: студента)?|Макс\.? балл|Вес|Коэффициент|Дата|Посещаемость)$/iuD',
                $label
            )
        ) {
            return 'assessment';
        }
        return null;
    }
    private static function subjectTitle(array $rows, int $index, int $column, int $first, ?int $disciplineRow): ?string
    {
        $start = $disciplineRow ?? $index - 1;
        $end = $disciplineRow ?? max(0, $index - 3);
        for ($row = $start; $row >= $end; $row--) {
            for ($at = $column; $at >= $first; $at--) {
                $value = trim($rows[$row][$at] ?? '');
                if (
                    mb_strlen($value) >= 3
                    && preg_match('/\p{L}/u', $value)
                    && !preg_match(
                        '/^(?:ТБ|КН|ИБ|№|ФИО|Фамилия|Группа|Учебная группа|Оценки|Студент|Семестр|Текущий|Дисциплина)(?:\b|\.)/iu',
                        $value
                    )
                ) {
                    return $value;
                }
            }
        }
        return null;
    }
    public static function nameKeys(string $value): array
    {
        $value = str_replace(
            [
                'ё',
                '‐',
                '‑',
                '–',
                '—',
            ],
            [
                'е',
                '-',
                '-',
                '-',
                '-',
            ],
            mb_strtolower($value)
        );
        $words = preg_split('/[\s.]+/u', trim($value), -1, PREG_SPLIT_NO_EMPTY);
        if (count($words) < 2 || count($words) > 4 || !preg_match('/^\p{L}[\p{L}-]+$/uD', $words[0])) {
            return [];
        }
        foreach ($words as $word) {
            if (!preg_match('/^[\p{L}-]+$/uD', $word)) {
                return [];
            }
        }
        return array_unique(
            [
                implode(' ', $words),
                $words[0] . ' ' . implode(
                    '',
                    array_map(
                        static fn(string $word): string => mb_substr($word, 0, 1),
                        array_slice($words, 1)
                    )
                ),
            ]
        );
    }
    private static function xlsxRows(string $bytes): array
    {
        $storage = Config::storage();
        if (!is_dir($storage) || !is_writable($storage)) {
            return [];
        }
        $temp = tempnam($storage, 'bars-report-');
        if ($temp === false) {
            return [];
        }
        $zip = new ZipArchive();
        $opened = false;
        try {
            if (
                file_put_contents($temp, $bytes) !== strlen($bytes)
                || $zip->open($temp, ZipArchive::RDONLY) !== true
            ) {
                return [];
            }
            $opened = true;
            $shared = [];
            $strings = self::sheetXml($zip, 'xl/sharedStrings.xml');
            if ($strings) {
                foreach ($strings->query('//*[local-name()="si"]') as $node) {
                    $shared[] = self::sheetText($strings, $node);
                }
            }
            $grids = [];
            for ($i = 0; $i < min($zip->numFiles, 100); $i++) {
                $name = $zip->getNameIndex($i);
                if (
                    !preg_match('~^xl/worksheets/sheet[0-9]+\.xml$~D', (string) $name)
                    || !($sheet = self::sheetXml($zip, $name))
                ) {
                    continue;
                }
                $rows = [];
                foreach ($sheet->query('//*[local-name()="sheetData"]/*[local-name()="row"]') as $row) {
                    $index = (int) $row->getAttribute('r') - 1;
                    if ($index < 0 || $index >= 5000) {
                        continue;
                    }
                    foreach ($sheet->query('./*[local-name()="c"]', $row) as $cell) {
                        $column = self::column($cell->getAttribute('r'));
                        if ($column === null || $column >= 300) {
                            continue;
                        }
                        $value = (string) $sheet->query('./*[local-name()="v"]', $cell)->item(0)?->textContent;
                        $rows[$index][$column] = match ($cell->getAttribute('t')) {
                            's' => $shared[(int) $value] ?? '',
                            'inlineStr' => self::sheetText($sheet, $cell),
                            default => $value,
                        };
                    }
                }
                foreach ($sheet->query('//*[local-name()="mergeCell"]') as $merge) {
                    if (
                        !preg_match(
                            '/^([A-Z]+)(\d+):([A-Z]+)(\d+)$/D',
                            str_replace('$', '', $merge->getAttribute('ref')),
                            $address
                        )
                    ) {
                        continue;
                    }
                    $first = self::column($address[1]);
                    $last = self::column($address[3]);
                    $row = (int) $address[2] - 1;
                    if ($first !== null && $last !== null && isset($rows[$row][$first])) {
                        for ($column = $first + 1; $column <= min(299, $last); $column++) {
                            $rows[$row][$column] ??= $rows[$row][$first];
                        }
                    }
                }
                ksort($rows);
                $grids[] = $rows;
            }
            return $grids;
        } finally {
            if ($opened) {
                $zip->close();
            }
            unlink($temp);
        }
    }
    private static function sheetXml(ZipArchive $zip, string $name): ?DOMXPath
    {
        $stat = $zip->statName($name);
        if (!$stat || $stat['size'] > 4194304) {
            return null;
        }
        $contents = $zip->getFromName($name);
        $doc = new \DOMDocument();
        if (
            !is_string($contents)
            || !$doc->loadXML($contents, LIBXML_NONET | LIBXML_NOERROR | LIBXML_NOWARNING)
            || $doc->doctype
        ) {
            return null;
        }
        return new DOMXPath($doc);
    }
    private static function sheetText(DOMXPath $page, DOMElement $node): string
    {
        $text = '';
        foreach ($page->query('.//*[local-name()="t"]', $node) as $part) {
            $text .= $part->textContent;
        }
        return $text;
    }
    private static function column(string $address): ?int
    {
        if (!preg_match('/^\$?([A-Z]{1,3})(?:\$?\d+)?$/D', $address, $match)) {
            return null;
        }
        $column = 0;
        foreach (str_split($match[1]) as $letter) {
            $column = $column * 26 + ord($letter) - 64;
        }
        return $column - 1;
    }
}
