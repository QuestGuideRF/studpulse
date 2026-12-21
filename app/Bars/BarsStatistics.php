<?php
declare(strict_types=1);
namespace StudPulse\Bars;
/**
 * Преобразует данные учебной статистики БАРС в показатели, которые использует интерфейс.
 */
final class BarsStatistics
{
    public static function attendance(array $blocks): array
    {
        $subjects = [];
        $courses = [];
        $absences = [];
        $detailsFound = false;
        foreach ($blocks as $block) {
            if (($block['kind'] ?? '') !== 'table') {
                continue;
            }
            $rows = array_map(static fn(array $row): array => array_column($row, 'text'), $block['rows']);
            $summary = self::attendanceSummaryColumns($rows);
            if ($summary) {
                [
                    $i,
                    $subject,
                    $total,
                    $excused,
                    $planned,
                ] = $summary;
                foreach (array_slice($rows, $i + 1) as $row) {
                    $missed = self::count($row[$total] ?? '');
                    $valid = self::count($row[$excused] ?? '');
                    $name = self::attendanceTitle($row[$subject] ?? '');
                    if (
                        $missed === null
                        || $valid === null
                        || $valid > $missed
                        || $name === ''
                        || preg_match('/^(?:всего|итого)\b/ui', $name)
                    ) {
                        continue;
                    }
                    $key = self::label($name);
                    $subjects[$key] ??= ['title' => $name, 'total' => 0, 'excused' => 0];
                    $subjects[$key]['total'] += $missed;
                    $subjects[$key]['excused'] += $valid;
                    if ($planned !== null && ($plan = self::count($row[$planned] ?? '')) !== null && $plan > 0) {
                        $courses[] = [
                            'title' => $name,
                            'total' => $missed,
                            'excused' => $valid,
                            'planned' => $plan,
                        ];
                    }
                }
                continue;
            }
            foreach (array_slice($rows, 0, 8, true) as $i => $head) {
                $headers = array_map(self::label(...), $head);
                $lesson = array_search('занятие', $headers, true);
                if ($lesson !== false) {
                    foreach (array_slice($rows, $i + 1) as $row) {
                        $absence = self::packedAbsence($row[$lesson] ?? '', $row[$lesson + 1] ?? '');
                        if ($absence !== null) {
                            $absences[] = $absence;
                        }
                    }
                    break;
                }
                $date = self::column($headers, '/^дата(?: занятия| пропуска| и время|\/время)?$/uD');
                $subject = self::column($headers, '/^(?:предмет|дисциплина|лист журнала)$/uD');
                $reason = self::column(
                    $headers,
                    '/^(?:причина(?: пропуска| отсутствия)?|уважительная причина|по уважительной причине|уп|уваж\. причина|отметка|статус|пропуск|отсутствие)$/uD'
                );
                if ($date === null || $subject === null || $reason === null) {
                    continue;
                }
                $detailsFound = $detailsFound || count($rows) === $i + 1;
                $type = self::column($headers, '/^(?:вид|тип)(?: занятия)?$/uD');
                $teacher = self::column($headers, '/^преподавател[ьи](?:\s*\(-и\))?$/uD');
                $time = self::column($headers, '/^время(?: занятия)?$/uD');
                $slot = self::column($headers, '/^(?:пара|номер пары|№ пары)$/uD');
                foreach (array_slice($rows, $i + 1) as $row) {
                    $day = self::date($row[$date] ?? '');
                    $name = self::attendanceTitle($row[$subject] ?? '');
                    $status = self::label($row[$reason] ?? '');
                    $excused = self::absenceReason($status);
                    if (
                        $excused === null
                        && in_array(
                            $headers[$reason],
                            [
                                'по уважительной причине',
                                'уважительная причина',
                                'уваж. причина',
                                'уп',
                            ],
                            true
                        )
                    ) {
                        $excused = match ($status) {
                            'да', '1', '+' => true,
                            'нет', '0', '−', '-' => false,
                            default => null,
                        };
                    }
                    if (
                        $day === null
                        || $name === ''
                        || $excused === null && !preg_match('/^(?:пропуск|отсутствовал(?:а)?)$/uD', $status)
                    ) {
                        continue;
                    }
                    $timeText = $time === null ? $row[$date] ?? '' : $row[$time] ?? '';
                    preg_match('/\b\d{2}:\d{2}\s*[-–—]\s*\d{2}:\d{2}\b/u', $timeText, $interval);
                    preg_match('/\b(\d{1,2})\s*(?:-?я\s*)?пар[аы]\b/ui', $timeText, $pair);
                    $absences[] = [
                        'date' => $day,
                        'title' => $name,
                        'excused' => $excused,
                        'type' => $type === null ? '' : $row[$type] ?? '',
                        'teacher' => $teacher === null ? '' : $row[$teacher] ?? '',
                        'time' => $interval[0] ?? ($time === null ? '' : $timeText),
                        'slot' => $slot !== null ? self::count($row[$slot] ?? '') : (isset($pair[1]) ? (int) $pair[1] : null),
                    ];
                }
                break;
            }
        }
        $summaryFromTotals = $subjects !== [];
        $detailsFound = $detailsFound || $absences !== [];
        if ($summaryFromTotals) {
            self::resolveAbsenceReasons($absences, $subjects);
        } else {
            foreach ($absences as $item) {
                $key = self::label($item['title']);
                $subjects[$key] ??= ['title' => $item['title'], 'total' => 0, 'excused' => 0, 'unclassified' => 0];
                ++$subjects[$key]['total'];
                $subjects[$key]['excused'] += (int) ($item['excused'] === true);
                $subjects[$key]['unclassified'] += (int) ($item['excused'] === null);
            }
        }
        $subjects = array_values($subjects);
        usort($subjects, static fn(array $a, array $b): int => $b['total'] <=> $a['total']);
        usort(
            $absences,
            static fn(array $a, array $b): int => [$b['date'], $b['time']] <=> [$a['date'], $a['time']]
        );
        return [
            'summaryAvailable' => $summaryFromTotals || $detailsFound,
            'summaryFromTotals' => $summaryFromTotals,
            'detailsAvailable' => $detailsFound && ($absences !== [] || array_sum(array_column($subjects, 'total')) === 0),
            'total' => array_sum(array_column($subjects, 'total')),
            'excused' => array_sum(array_column($subjects, 'excused')),
            'unclassified' => array_sum(array_column($subjects, 'unclassified')),
            'subjects' => array_values(array_filter($subjects, static fn(array $row): bool => $row['total'] > 0)),
            'courses' => $courses,
            'absences' => $absences,
        ];
    }
    private static function packedAbsence(string $text, string $mark): ?array
    {
        $description = preg_split('/\s+(?:Запись занятия создана|Последнее изменение)\s*:/ui', $text, 2)[0];
        $excused = self::absenceReason($mark);
        if (
            preg_match(
                '/\s+пропуск(?:\s*\(([^)]+)\)|\s+((?:по|без)\s+(?:не)?уважительной причин[еы]))?$/uiD',
                $description,
                $status,
                PREG_OFFSET_CAPTURE
            )
        ) {
            $description = substr($description, 0, $status[0][1]);
            $excused ??= self::absenceReason($status[1][0] ?? '' ?: $status[2][0] ?? '');
        } elseif ($excused === null && self::label($mark) !== 'пропуск') {
            return null;
        }
        if (
            !preg_match(
                '/^(\d{2}\.\d{2}\.\d{2,4}),\s*(\d{1,2})\s+пар[аы]\s*\((\d{2}:\d{2}\s*[-–—]\s*\d{2}:\d{2})\),\s*([^,(]+?)(?:\s*\(([^)]+)\))?,\s*(.+)$/uiD',
                $description,
                $match
            )
        ) {
            return null;
        }
        [
            ,
            $date,
            $slot,
            $time,
            $type,
            $teacher,
            $subject,
        ] = $match;
        $day = self::date($date);
        $subject = preg_replace(
            '/,\s*[\p{L}\p{N}]{1,12}[-‐‑–]\d{1,3}[-‐‑–]\d{2,4}(?:\s*\([^)]*\))?\s*$/uD',
            '',
            $subject
        );
        $title = self::attendanceTitle($subject);
        return $day === null || $title === '' ? null : [
            'date' => $day,
            'title' => $title,
            'excused' => $excused,
            'type' => trim($type),
            'teacher' => trim($teacher),
            'time' => $time,
            'slot' => (int) $slot,
        ];
    }
    private static function absenceReason(string $status): ?bool
    {
        $status = trim(preg_replace('/^пропуск\s+/u', '', self::label($status)), ' ()');
        return match ($status) {
            'без уп', 'без уважительной причины', 'по неуважительной причине', 'неуважительная' => false,
            'уп', 'уважительная', 'уважительная причина', 'по уважительной причине' => true,
            default => null,
        };
    }
    private static function attendanceTitle(string $text): string
    {
        return trim(preg_replace('/\s*\((?:зач[её]т|экзамен|защита)\b.*\)\s*$/ui', '', $text));
    }
    private static function resolveAbsenceReasons(array &$absences, array $subjects): void
    {
        $known = [];
        $unknown = [];
        foreach ($absences as $index => $item) {
            $key = self::label($item['title']);
            if ($item['excused'] === null) {
                $unknown[$key][] = $index;
            } else {
                $reason = (int) $item['excused'];
                $known[$key][$reason] = ($known[$key][$reason] ?? 0) + 1;
            }
        }
        foreach ($unknown as $key => $indexes) {
            if (!isset($subjects[$key])) {
                continue;
            }
            $excused = $subjects[$key]['excused'] - ($known[$key][1] ?? 0);
            $unexcused = $subjects[$key]['total'] - $subjects[$key]['excused'] - ($known[$key][0] ?? 0);
            if (
                $excused < 0
                || $unexcused < 0
                || $excused > 0 && $unexcused > 0
                || count($indexes) > $excused + $unexcused
            ) {
                continue;
            }
            foreach ($indexes as $index) {
                $absences[$index]['excused'] = $excused > 0;
            }
        }
    }
    public static function attendanceSummaryColumns(array $rows): ?array
    {
        foreach (array_slice($rows, 0, 8, true) as $index => $row) {
            $headers = array_map(self::label(...), $row);
            $total = self::column(
                $headers,
                '/^(?:проп\.|пропущено(?: занятий)?|кол(?:ичество|[.-]?\s*во) пропусков)$/uD'
            );
            $excused = self::column(
                $headers,
                '/^(?:из них )?(?:ув\.|по уважительной причине|уважительные(?: причины)?|уп)$/uD'
            );
            if ($total === null || $excused === null) {
                continue;
            }
            $subject = self::column($headers, '/^(?:дисциплина|дис\.|предмет)$/uD');
            $lessons = array_keys(array_intersect($headers, ['занятий', 'зан.']));
            if ($subject === null && ($headers[0] ?? '') !== '' && !in_array(0, $lessons, true)) {
                continue;
            }
            $shift = $subject === null && in_array(0, $lessons, true) ? 1 : 0;
            $planned = count($lessons) > 1 ? end($lessons) + $shift : null;
            return [
                $index,
                $subject ?? 0,
                $total + $shift,
                $excused + $shift,
                $planned,
            ];
        }
        return null;
    }
    public static function rating(ProviderResult $source): array
    {
        $labels = [
            'study' => ['Учебный рейтинг', 'Учебный', 'Учебный за семестр'],
            'assessments' => ['Средний балл КМ'],
            'composite' => ['Комплексный рейтинг', 'Комплексный', 'Комплексный за семестр'],
            'research' => ['Научно-инновационный рейтинг', 'Научно-инновационный'],
            'community' => ['Общественный рейтинг', 'Общественный'],
            'culture' => ['Культурно-творческий рейтинг', 'Культурно-творческий'],
            'sports' => ['Спортивный рейтинг', 'Спортивный'],
            'discipline' => ['Дисциплинарный рейтинг', 'Дисциплинарный'],
        ];
        $keys = [];
        foreach ($labels as $id => $aliases) {
            foreach ($aliases as $alias) {
                $keys[self::label($alias)] = $id;
            }
        }
        $metrics = [];
        $add = static function (mixed $label, mixed $score) use (&$metrics, $keys, $labels): void {
            if (!is_string($label)) {
                return;
            }
            $key = self::label($label);
            $id = $keys[$key] ?? null;
            if ($id && ($value = self::ratingValue($score)) !== null) {
                // В шапке БАРС одновременно присутствуют накопленный и семестровый рейтинги.
                if (!isset($metrics[$id]) || $key === 'учебный за семестр') {
                    $metrics[$id] = ['id' => $id, 'label' => $labels[$id][0], 'value' => $value];
                }
            }
        };
        foreach ($source->items as $item) {
            if (!is_array($item)) {
                continue;
            }
            $add($item['label'] ?? '', $item['value'] ?? null);
        }
        $semester = $source->details['semester'] ?? '';
        $text = is_string($semester) ? [$semester] : [];
        $blocks = $source->details['blocks'] ?? [];
        foreach (is_array($blocks) ? $blocks : [] as $block) {
            if (!is_array($block)) {
                continue;
            }
            if (is_string($block['text'] ?? null)) {
                $text[] = $block['text'];
            }
            $header = [];
            $rows = $block['rows'] ?? [];
            foreach (is_array($rows) ? $rows : [] as $row) {
                if (!is_array($row)) {
                    continue;
                }
                $cells = array_map(static fn($cell) => is_array($cell) ? $cell['text'] ?? null : null, $row);
                foreach ($cells as $i => $cell) {
                    if (!is_string($cell)) {
                        continue;
                    }
                    $text[] = $cell;
                    $add($cell, is_int($i) ? $cells[$i + 1] ?? null : null);
                    if (isset($keys[self::label($cell)]) && ($row[$i]['header'] ?? false)) {
                        $header[$i] = $cell;
                    } elseif (isset($header[$i])) {
                        $add($header[$i], $cell);
                    }
                }
            }
        }
        $joined = implode("\n", $text);
        $names = array_map(static fn(string $name): string => preg_quote($name, '~'), array_keys($keys));
        preg_match_all(
            '~(' . implode('|', $names) . ')\s*:\s*(-?\d+(?:[,.]\d+)?)(?![\d.,])~u',
            self::label($joined),
            $pairs,
            PREG_SET_ORDER
        );
        foreach ($pairs as [, $label, $value]) {
            $add($label, $value);
        }
        $semester = self::semesterKey($source->details['semester'] ?? '') ?: self::semesterKey($joined);
        return [
            'metrics' => array_values(array_replace(array_intersect_key($labels, $metrics), $metrics)),
            'semester' => $semester,
        ];
    }
    private static function column(array $headers, string $pattern): ?int
    {
        foreach ($headers as $i => $label) {
            if (preg_match($pattern, $label)) {
                return $i;
            }
        }
        return null;
    }
    private static function date(string $text): ?string
    {
        if (!preg_match('/\b(\d{2}\.\d{2}\.(?:\d{4}|\d{2}))\b/', $text, $match)) {
            return null;
        }
        $format = strlen($match[1]) === 8 ? 'd.m.y' : 'd.m.Y';
        $date = \DateTimeImmutable::createFromFormat('!' . $format, $match[1]);
        return $date && $date->format($format) === $match[1] ? $date->format('Y-m-d') : null;
    }
    private static function count(string $value): ?int
    {
        return preg_match('/^\d{1,6}$/D', $value) ? (int) $value : null;
    }
    public static function ratingValue(mixed $score): ?string
    {
        if (!is_string($score) && !is_int($score) && !is_float($score)) {
            return null;
        }
        $value = trim((string) $score);
        return preg_match('/^-?\d{1,8}(?:[,.]\d{1,6})?$/D', $value) ? str_replace(',', '.', $value) : null;
    }
    public static function semesterKey(mixed $text): string
    {
        if (!is_string($text)) {
            return '';
        }
        if (preg_match(BarsHtml::SEMESTER_PATTERN, $text, $term)) {
            [, $first, $last, $season] = $term;
        } elseif (preg_match(BarsHtml::SEMESTER_REVERSED_PATTERN, $text, $term)) {
            [, $season, $first, $last] = $term;
        } else {
            return '';
        }
        return $first . '/' . $last . ', ' . (str_starts_with(mb_strtolower($season), 'ос') ? 'осень' : 'весна');
    }
    private static function label(string $value): string
    {
        return str_replace('ё', 'е', mb_strtolower(trim(preg_replace('/[\s\p{Z}]+/u', ' ', $value) ?? '')));
    }
}
