<?php
declare(strict_types=1);
namespace StudPulse\Bars;
/**
 * Разбирает групповой отчёт по посещаемости БАРС и связывает записи с участниками ведомости.
 */
final class BarsGroupAttendanceReport
{
    public const PATH = '/bars_web/R/StudyGroupAttendanceSheetBySemesterID/Main';
    public static function summaries(array $grids, array $roster, string $group): ?array
    {
        $students = [];
        foreach ($roster as $student) {
            foreach (BarsGroupGradeReport::nameKeys($student['display_name']) as $name) {
                $students[$name][$student['external_id']] = $student['external_id'];
            }
        }
        $summaries = [];
        $seen = [];
        foreach ($grids as $rows) {
            $titles = null;
            $columns = null;
            foreach ($rows as $row) {
                $first = trim($row[0] ?? '');
                if (self::label($first) === 'лист учебного журнала') {
                    $titles = $row;
                    $columns = null;
                    continue;
                }
                if ($first === '№' && $titles !== null) {
                    $columns = self::columns($titles, $row, $group);
                    continue;
                }
                if ($columns === null || self::number($first) === null) {
                    continue;
                }
                $id = null;
                foreach (BarsGroupGradeReport::nameKeys($row[1] ?? '') as $name) {
                    if (count($students[$name] ?? []) === 1) {
                        $id = reset($students[$name]);
                        break;
                    }
                }
                if ($id === null) {
                    continue;
                }
                if (isset($seen[$id])) {
                    unset($summaries[$id]);
                    continue;
                }
                $seen[$id] = true;
                $summary = self::student($row, $columns);
                if ($summary !== null) {
                    $summaries[$id] = $summary;
                }
            }
        }
        return $summaries ?: null;
    }
    private static function columns(array $titles, array $headers, string $group): ?array
    {
        if (BarsGroupCode::key($headers[1] ?? '') !== BarsGroupCode::key($group)) {
            return null;
        }
        $subjects = [];
        $last = max(array_keys(array_filter($headers, static fn(string $value): bool => trim($value) !== '')));
        for ($column = 2; $column < $last; $column += 2) {
            if (
                self::label($headers[$column] ?? '') !== 'проп., часов'
                || self::label($headers[$column + 1] ?? '') !== 'ув. пр., часов'
            ) {
                return null;
            }
            $title = trim($titles[$column] ?? '');
            if ($title === '') {
                return null;
            }
            if (self::label($title) === 'всего пропущено часов') {
                return $subjects && $column + 1 === $last ? [$column, $subjects] : null;
            }
            $subjects[$column] = mb_substr($title, 0, 200);
        }
        return null;
    }
    private static function student(array $row, array $columns): ?array
    {
        [$totalColumn, $titles] = $columns;
        $total = self::number($row[$totalColumn] ?? '');
        $excused = self::number($row[$totalColumn + 1] ?? '');
        if ($total === null || $excused === null || $excused > $total) {
            return null;
        }
        $subjects = [];
        $missedSum = $excusedSum = 0;
        foreach ($titles as $column => $title) {
            $missedValue = trim($row[$column] ?? '');
            $excusedValue = trim($row[$column + 1] ?? '');
            if ($missedValue === '' && $excusedValue === '') {
                continue;
            }
            $missed = self::number($missedValue);
            $excusedHours = self::number($excusedValue);
            if ($missed === null || $excusedHours === null || $excusedHours > $missed) {
                return null;
            }
            $missedSum += $missed;
            $excusedSum += $excusedHours;
            if ($missed > 0) {
                $key = self::label($title);
                $subjects[$key] ??= ['title' => $title, 'total' => 0, 'excused' => 0];
                $subjects[$key]['total'] += $missed;
                $subjects[$key]['excused'] += $excusedHours;
            }
        }
        return $missedSum === $total && $excusedSum === $excused ? [
            'unit' => 'hours',
            'total' => $total,
            'excused' => $excused,
            'subjects' => array_values($subjects),
        ] : null;
    }
    private static function label(string $value): string
    {
        return mb_strtolower(trim(preg_replace('/\s+/u', ' ', $value)));
    }
    private static function number(string $value): ?int
    {
        $value = trim($value);
        return preg_match('/^\d{1,9}$/D', $value) ? (int) $value : null;
    }
}
