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
                ];
            }
        }
        return array_values($items);
    }
    public static function compare(array $planned, array $recorded): array
    {
        $saved = [];
        $expected = [];
        $savedSlots = array_fill_keys(array_map(self::slotKey(...), $recorded), true);
        $expectedSlots = array_count_values(array_map(self::slotKey(...), $planned));
        $recordedDays = array_count_values(array_column($recorded, 'date'));
        foreach ($recorded as $row) {
            $saved[self::key($row)][$row['id']] = self::teacherKey($row['teacher']);
        }
        foreach ($planned as $row) {
            if (self::hasUnassignedTeacher($row)) {
                continue;
            }
            $expected[self::key($row)][] = $row;
        }
        $days = [];
        foreach ($expected as $key => $rows) {
            $available = $saved[$key] ?? [];
            $matched = [];
            if (count($rows) > 1) {
                foreach ($rows as $row) {
                    $teacher = self::teacherKey($row['teacher']);
                    $id = $teacher !== '' ? array_search($teacher, $available, true) : false;
                    if ($id !== false) {
                        $matched[$row['id']] = true;
                        unset($available[$id]);
                    }
                }
            }
            foreach ($rows as $row) {
                $date = $row['date'];
                $days[$date] ??= ['date' => $date, 'planned' => 0, 'saved' => 0, 'missing' => []];
                ++$days[$date]['planned'];
                if (isset($matched[$row['id']])) {
                    ++$days[$date]['saved'];
                    continue;
                }
                if ($available) {
                    unset($available[array_key_first($available)]);
                    ++$days[$date]['saved'];
                    continue;
                }
                $slot = self::slotKey($row);
                if ($expectedSlots[$slot] === 1 && isset($savedSlots[$slot])) {
                    ++$days[$date]['saved'];
                    continue;
                }
                $row['automatic'] = count($rows) === 1 && self::canWriteType($row['type']);
                $days[$date]['missing'][] = $row;
            }
        }
        ksort($days);
        $summary = ['complete' => 0, 'empty' => 0, 'partial' => 0, 'missing' => 0];
        $gaps = [];
        foreach ($days as $date => $day) {
            if (!$day['missing']) {
                ++$summary['complete'];
                continue;
            }
            $day['status'] = empty($recordedDays[$date]) ? 'empty' : 'partial';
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
            static fn(string $time): bool => preg_match('/\d{2}:\d{2}/', $time, $match) && $match[0] === $lesson['start']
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
            preg_match('/лекц|^лек(?:[.\s]|$)/u', $type) === 1 => 'lecture',
            preg_match('/практ|семинар|^пр(?:[.\s]|$)/u', $type) === 1 => 'practice',
            preg_match('/лаборат|^лаб(?:[.\s]|$)/u', $type) === 1 => 'lab',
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
        $matches = array_filter(
            $planned,
            static fn(array $lesson): bool => self::key($lesson) === self::key($recorded) && (empty($recorded['end']) || $lesson['end'] === $recorded['end'])
        );
        if (count($matches) === 1) {
            return reset($matches);
        }
        $teacher = $recorded['teacher'];
        $match = array_filter(
            $matches,
            static fn(array $lesson): bool => MpeiSchedule::sameTeacher($lesson['teacher'], $teacher)
        );
        return count($match) === 1 ? reset($match) : null;
    }
    public static function teacherMismatch(array $row, array $planned): ?array
    {
        if (!$row['editable'] || self::hasUnassignedTeacher($row)) {
            return null;
        }
        $sameType = array_filter(
            $planned,
            static fn(array $lesson): bool => self::typeKey($lesson['type']) === self::typeKey($row['type']) && $row['end'] === $lesson['end']
        );
        $match = self::matchRecorded($row, $sameType);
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
        $subject = BarsLesson::subjectKey($lesson['title']);
        $type = BarsLesson::isSharedJournalSubject($subject) ? '' : self::typeKey($lesson['type']);
        return self::slotKey($lesson) . '|' . $type;
    }
    private static function teacherKey(string $name): string
    {
        $name = preg_replace('/\b(?:доц|ассист|проф|ст|преп)\./ui', '', $name);
        return preg_replace('/[^\p{L}]/u', '', mb_strtolower($name));
    }
}
