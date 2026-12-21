<?php
declare(strict_types=1);
namespace StudPulse\Bars;
use DateTimeImmutable;
use DateTimeZone;
use StudPulse\Http\ApiError;
use StudPulse\Integrations\{MpeiSchedule, ScheduleSubgroups};
/**
 * Сопоставляет занятия журнала БАРС с расписанием РУЗ в пределах учебного периода.
 */
final class BarsJournalSchedule
{
    public static function between(string $group, DateTimeImmutable $first, DateTimeImmutable $last): array
    {
        $utc = new DateTimeZone('UTC');
        $items = [];
        for ($from = $first; $from <= $last; $from = $until) {
            $until = min($from->modify('+90 days'), $last->modify('+1 day'));
            $result = MpeiSchedule::forGroup(
                $group,
                $from->setTimezone($utc)->format('Y-m-d H:i:s'),
                $until->setTimezone($utc)->format('Y-m-d H:i:s')
            );
            if (!empty($result->details['stale'])) {
                throw new ApiError(
                    503,
                    'JOURNAL_SCHEDULE_STALE',
                    'РУЗ сейчас недоступен. Повторите проверку, когда расписание обновится.'
                );
            }
            foreach (ScheduleSubgroups::combineParallel($result)->items as $row) {
                if ($row['status'] === 'cancelled') {
                    continue;
                }
                $start = (new DateTimeImmutable($row['start_at'], $utc))->setTimezone($first->getTimezone());
                $end = (new DateTimeImmutable($row['end_at'], $utc))->setTimezone($first->getTimezone());
                $items[$row['id']] = [
                    'id' => $row['id'],
                    'date' => $start->format('Y-m-d'),
                    'start' => $start->format('H:i'),
                    'end' => $end->format('H:i'),
                    'title' => $row['subject_title'],
                    'type' => $row['class_type'],
                    'teacher' => $row['teacher_name'],
                    'teacherFullName' => $row['teacher_name'] === '' ? '' : $row['teacher_full_name'] ?? '',
                    'room' => $row['official_room_code'] ?? '',
                    'group' => $group,
                    'subgroup' => $row['subgroup_name'] ?? '',
                    'externalId' => $row['provider_external_id'] ?? null,
                ];
            }
        }
        return array_values($items);
    }
    /** Идентификаторы БАРС и РУЗ принадлежат разным системам.
     * Возвращаем связь только при единственном соответствии в обе стороны.
     * Две строки с разными ID БАРС нельзя разрешать по статусу или порядку.
     */
    public static function links(array $planned, array $recorded): array
    {
        $index = $links = $counts = [];
        foreach ($planned as $lesson) {
            $index[self::key($lesson)][] = $lesson;
        }
        foreach ($recorded as $row) {
            $lesson = self::matchCandidates($row, $index[self::key($row)] ?? []);
            if ($lesson) {
                $links[$row['id']] = $lesson;
                $counts[$lesson['id']][$row['id']] = true;
            }
        }
        return array_filter($links, static fn(array $lesson): bool => count($counts[$lesson['id']]) === 1);
    }
    public static function compare(array $planned, array $recorded, ?array $links = null): array
    {
        $links ??= self::links($planned, $recorded);
        $matched = array_column($links, null, 'id');
        $occupied = [];
        foreach ($recorded as $row) {
            $occupied[$row['date']][] = [$row['start'], $row['end']];
        }
        $slots = array_count_values(array_map(self::slotKey(...), $planned));
        $days = [];
        foreach ($planned as $row) {
            if (self::hasUnassignedTeacher($row)) {
                continue;
            }
            $date = $row['date'];
            $days[$date] ??= ['date' => $date, 'planned' => 0, 'saved' => 0, 'missing' => []];
            ++$days[$date]['planned'];
            if (isset($matched[$row['id']])) {
                ++$days[$date]['saved'];
                continue;
            }
            // При конфликте можно только проверить журнал вручную. Не предлагаем
            // создать ещё одну запись, пока этот интервал занят.
            $row['automatic'] = $slots[self::slotKey($row)] === 1 && self::canWriteType($row['type']);
            foreach ($occupied[$date] ?? [] as [$start, $end]) {
                if ($start < $row['end'] && $end > $row['start']) {
                    $row['automatic'] = false;
                    break;
                }
            }
            $days[$date]['missing'][] = $row;
        }
        ksort($days);
        $summary = ['complete' => 0, 'empty' => 0, 'partial' => 0, 'missing' => 0];
        $gaps = [];
        foreach ($days as $date => $day) {
            if (!$day['missing']) {
                ++$summary['complete'];
                continue;
            }
            $day['status'] = empty($occupied[$date]) ? 'empty' : 'partial';
            ++$summary[$day['status']];
            $summary['missing'] += count($day['missing']);
            $gaps[] = $day;
        }
        return ['days' => $gaps, 'summary' => $summary];
    }
    public static function choices(array $choices, array $lesson): array
    {
        $sheets = self::sheets($choices['AttendanceSheetID'], $lesson['title']);
        $times = array_filter(
            $choices['LessonTimeID'],
            static fn(string $time): bool => preg_match_all('/\d{2}:\d{2}/', $time, $match)
                && $match[0][0] === $lesson['start']
                && (!isset($match[0][1]) || $match[0][1] === $lesson['end'])
        );
        $types = array_filter(
            $choices['LessonTypeID'],
            static fn(string $type): bool => self::typeKey($type) === self::typeKey($lesson['type'])
        );
        return [
            'sheet' => count($sheets) === 1 ? (string) array_key_first($sheets) : '',
            'time' => count($times) === 1 ? (string) array_key_first($times) : '',
            'type' => count($types) === 1 ? (string) array_key_first($types) : '',
        ];
    }
    public static function sheets(array $options, string $title): array
    {
        $key = BarsLesson::subjectKey($title);
        if ($key === 'спортивные секции') {
            $sections = array_filter($options, static fn(string $option): bool => BarsLesson::titleKey($option) === $key);
            if ($sections) {
                return $sections;
            }
        }
        $exact = array_filter(
            $options,
            static fn(string $option): bool => BarsLesson::titleKey($option) === BarsLesson::titleKey($title)
        );
        return $exact ?: array_filter($options, static fn(string $option): bool => BarsLesson::subjectKey($option) === $key);
    }
    public static function typeKey(string $value): string
    {
        $type = mb_strtolower(trim($value));
        return match (true) {
            preg_match('/лекц|^(?:лек|лк)(?:[.\s]|$)/u', $type) === 1 => 'lecture',
            preg_match('/практ|семинар|^(?:пр|пз)(?:[.\s]|$)/u', $type) === 1 => 'practice',
            preg_match('/лаборат|^(?:лаб|лб|лр)(?:[.\s]|$)/u', $type) === 1 => 'lab',
            str_contains($type, 'консульт') => 'consultation',
            default => $type,
        };
    }
    public static function canWriteType(string $value): bool
    {
        return in_array(self::typeKey($value), ['lecture', 'practice', 'lab', 'consultation'], true);
    }
    public static function scheduledTeachers(array $teachers, string $name): array
    {
        if (trim($name) === '') {
            return $teachers;
        }
        $matches = $full = [];
        $normalize = static fn(string $value): string => str_replace('ё', 'е', mb_strtolower(trim(preg_replace('/\s+/u', ' ', $value))));
        foreach ($teachers as $id => $label) {
            if (!BarsLesson::guid($id)) {
                continue;
            }
            $label = strip_tags($label);
            $label = html_entity_decode($label, ENT_QUOTES | ENT_HTML5, 'UTF-8');
            $label = trim(
                preg_replace(
                    '/(?:\s*\([^()]*\)|\s*<[^<>]*>|\s*\[[^\[\]]*\]|[,;]?\s+\S+@mpei\.ru)+\s*$/ui',
                    '',
                    $label
                )
            );
            if (!MpeiSchedule::sameTeacher($name, $label)) {
                continue;
            }
            $matches[strtolower($id)] = $teachers[$id];
            if ($normalize($label) === $normalize($name)) {
                $full[strtolower($id)] = $teachers[$id];
            }
        }
        return $full ?: $matches;
    }
    public static function matchRecorded(array $recorded, array $planned): ?array
    {
        return self::matchCandidates($recorded, $planned, self::key($recorded));
    }

    /** В links() ключ уже проверен выбором корзины. При прямом вызове сверяем его здесь. */
    private static function matchCandidates(array $recorded, array $planned, ?string $key = null): ?array
    {
        if (!$planned || empty($recorded['end'])) {
            return null;
        }
        $match = null;
        $subgroup = ScheduleSubgroups::comparisonLabel($recorded['subgroup'] ?? '');
        foreach ($planned as $lesson) {
            if ($lesson['end'] !== $recorded['end'] || ($key !== null && self::key($lesson) !== $key)) {
                continue;
            }
            if (!empty($recorded['group']) && !empty($lesson['group'])
                && BarsGroupCode::key($recorded['group']) !== BarsGroupCode::key($lesson['group'])) {
                continue;
            }
            if ($subgroup !== '' && $subgroup !== ScheduleSubgroups::comparisonLabel($lesson['subgroup'] ?? '')) {
                continue;
            }
            if (isset($recorded['slot'], $lesson['slot']) && (int) $recorded['slot'] !== (int) $lesson['slot']) {
                continue;
            }
            if ($match !== null) {
                return null;
            }
            $match = $lesson;
        }
        return $match;
    }
    public static function teacherMismatch(array $row, array $planned): ?array
    {
        if (!$row['editable'] || self::hasUnassignedTeacher($row)) {
            return null;
        }
        $match = self::matchRecorded($row, $planned);
        return !empty($match['teacher']) && !self::hasUnassignedTeacher($match) && !MpeiSchedule::sameTeacher($row['teacher'], $match['teacher']) ? $match : null;
    }
    public static function hasUnassignedTeacher(array $lesson): bool
    {
        if (
            !in_array(
                BarsLesson::subjectKey($lesson['title']),
                ['спортивные секции', 'иностранный язык', 'физическая культура и спорт'],
                true
            )
        ) {
            return false;
        }
        foreach ([$lesson['teacher'], $lesson['teacherFullName'] ?? ''] as $teacher) {
            $label = BarsLesson::titleKey(html_entity_decode($teacher, ENT_QUOTES | ENT_HTML5, 'UTF-8'));
            if (
                preg_match(
                    '/^(?:!\s*)?(?:не определен[ао]?|вакансия)(?:\s+!\s*(?:не определен[ао]?|вакансия))*$/uD',
                    $label
                )
            ) {
                return true;
            }
        }
        return false;
    }
    public static function slotKey(array $lesson): string
    {
        return implode('|', [$lesson['date'], $lesson['start'], BarsLesson::subjectKey($lesson['title'])]);
    }
    private static function key(array $lesson): string
    {
        return self::slotKey($lesson) . '|' . self::typeKey($lesson['type']);
    }
}
