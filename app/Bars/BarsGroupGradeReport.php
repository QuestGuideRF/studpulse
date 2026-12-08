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
        foreach ($page->query('//form[translate(@method,"POST","post")="post"][.//select[@name="SemesterID"]]') as $form) {
            $path = self::reportPath($form->getAttribute('action'), $code, $reportPage);
            $group = $page->query('.//input[@name="StudyGroupName"]', $form)->item(0);
            if (
                !$path
                || strcasecmp((string) parse_url($path, PHP_URL_PATH), $reportPage) !== 0
                || !$group
                || $group->getAttribute('value') !== '' && BarsJournal::groupKey($group->getAttribute('value')) !== BarsJournal::groupKey($code)
            ) {
                continue;
            }
            $semesters = [];
            foreach ($page->query('.//select[@name="SemesterID"]/option', $form) as $option) {
                $id = $option->getAttribute('value');
                if (ctype_digit($id) && GroupRating::matchesTerm($scope, BarsHtml::text($option))) {
                    $semesters[$id] = $id;
                }
            }

            if (count($semesters) !== 1) {
                break;
            }
            $fields = [];
            foreach ($page->query('.//input[@type="hidden"][@name][not(@disabled)]', $form) as $input) {
                $fields[$input->getAttribute('name')] = $input->getAttribute('value');
            }

            $fields['StudyGroupName'] = $code;
            $fields['SemesterID'] = reset($semesters);

            return [$path, $fields];
        }

        throw new ApiError(403, 'BARS_GROUP_REPORT_ACCESS', 'БАРС не открыл отчёт для этой группы и семестра.');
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
                && (!is_string($value) || BarsJournal::groupKey($value) !== BarsJournal::groupKey($code))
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

    public static function reportRows(string $response): array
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
                    for ($r = $rowIndex; $r < $rowIndex + $height; $r++) {
                        for ($c = $column; $c < $column + $width; $c++) {
                            $grid[$r][$c] = $label;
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
        $names = [];
        foreach ($roster as $student) {
            foreach (self::nameKeys($student['display_name']) as $key) {
                $names[$key][] = $student['external_id'];
            }
        }

        $scores = [];
        $found = false;
        foreach ($grids as $rows) {
            $columns = [];
            $matched = [];
            foreach ($rows as $index => $row) {
                $student = null;
                foreach ($row as $value) {
                    foreach (self::nameKeys($value) as $key) {
                        if (count($names[$key] ?? []) === 1) {
                            $student = $names[$key][0];
                            break 2;
                        }
                    }
                }

                if ($student === null) {
                    $marks = [];
                    foreach ($row as $column => $value) {
                        if (preg_match('/^(?:ТБ|Текущий\s+балл(?:\s*\(ТБ\))?)$/iuD', trim($value))) {
                            $marks[] = $column;
                        }
                    }

                    if ($marks) {
                        $columns = self::subjectColumns($rows, $index, $marks);
                    }
                    continue;
                }
                if (!$columns || isset($matched[$student])) {
                    continue;
                }
                $matched[$student] = true;
                $found = true;
                $scores[$student] ??= [];
                foreach ($columns as $column => [$title, $controls, $examColumn, $finalColumn]) {
                    $current = GroupRatingGrades::current(GroupRatingGrades::marks($row[$column] ?? '')[0]);
                    $exam = $examColumn === null ? null : GroupRatingGrades::marks($row[$examColumn] ?? '')[0];
                    $final = $finalColumn === null ? null : GroupRatingGrades::marks($row[$finalColumn] ?? '')[0];
                    $assessments = [];
                    foreach ($controls as $at => $label) {
                        $mark = GroupRatingGrades::marks($row[$at] ?? '')[0];
                        if ($mark !== null) {
                            $assessments[] = ['title' => $label, 'mark' => $mark];
                        }
                    }

                    if ($current !== null || $exam !== null || $final !== null || $assessments) {
                        $rankKey = hash(
                            'sha256',
                            json_encode([$title, $column, array_values($controls)], JSON_THROW_ON_ERROR)
                        );
                        $scores[$student][$rankKey] = [
                            'rankKey' => $rankKey,
                            'reportSubject' => true,
                            'title' => $title,
                            'current' => $current,
                            'exam' => $exam,
                            'final' => $final,
                            'assessments' => $assessments,
                        ];
                    }
                }
            }
        }

        return $found ? array_map('array_values', $scores) : null;
    }

    private static function subjectColumns(array $rows, int $index, array $marks): array
    {
        $columns = [];
        $first = 0;
        $disciplineRow = null;
        for ($header = $index - 1; $header >= max(0, $index - 8); $header--) {
            if (mb_strtolower(trim($rows[$header][0] ?? '')) === 'дисциплина') {
                $disciplineRow = $header;
                break;
            }
        }
        foreach ($marks as $column) {
            $title = self::subjectTitle($rows, $index, $column, $first, $disciplineRow);
            $exam = $final = null;
            $controls = [];
            for ($at = $first; $at < $column; $at++) {
                $label = trim($rows[$index][$at] ?? '');
                $heading = $disciplineRow === null ? '' : trim($rows[$disciplineRow][$at] ?? '');
                if ($heading !== '' && $heading !== $title) {
                    continue;
                }
                switch (self::columnKind($label, $heading !== '')) {
                    case 'exam':
                        $exam = $at;
                        break;
                    case 'final':
                        $final = $at;
                        break;
                    case 'assessment':
                        $controls[$at] = $label;
                        break;
                }
            }

            $next = $column + 1;
            for (; $next <= $column + 2; $next++) {
                $heading = $disciplineRow === null ? '' : trim($rows[$disciplineRow][$next] ?? '');
                if ($heading !== '' && $heading !== $title) {
                    break;
                }
                $kind = self::columnKind(trim($rows[$index][$next] ?? ''), false);
                if ($kind === 'exam') {
                    $exam = $next;
                } elseif ($kind === 'final') {
                    $final = $next;
                } else {
                    break;
                }
            }

            if ($title !== null && !preg_match('/^средний\s+балл\b/iu', $title)) {
                $columns[$column] = [mb_substr($title, 0, 200), $controls, $exam, $final];
            }
            $first = $next;
        }

        return $columns;
    }

    private static function columnKind(string $label, bool $withinSubject): ?string
    {
        if (
            preg_match(
                '/^(?:ПА|Оценка ПА|Промежуточная аттестация|Экзамен|Зач[её]т(?: с оценкой)?)$/iuD',
                $label
            )
        ) {
            return 'exam';
        }
        if (preg_match('/^(?:ИБ|Итогов(?:ый балл|ая оценка)(?:\s*\(ИБ\))?)$/iuD', $label)) {
            return 'final';
        }
        if (
            preg_match(
                '/^(?:КН|КМ)\s*(?:№\s*)?\d+$|^(?:контрольн|лаборатор|практич|тест|коллоквиум|домашн|курсов)/iu',
                $label
            )
        ) {
            return 'assessment';
        }
        if (
            $withinSubject
            && preg_match('/\p{L}/u', $label)
            && !preg_match(
                '/^(?:№|№\s*п\/п|ФИО|Фамилия|Имя|Отчество|Группа|Учебная группа|Студент|Семестр|Дисциплина|Оценки|Сумма|Средний балл|Макс\.? балл)$/iuD',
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
