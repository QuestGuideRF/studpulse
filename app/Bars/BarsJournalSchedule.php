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
    /**
     * План журнала строится отдельно от карточек РУЗ. Параллельные строки преподавателей
     * относятся к одному занятию. Явные подгруппы сохраняем до сверки с общим листом.
     */
    public static function requirements(array $planned, array $recorded = []): array
    {
        $groups = $shared = $split = [];
        foreach ($recorded as $row) {
            $key = self::key($row) . '|' . $row['end'];
            if (self::subgroup($row) !== '') {
                $split[$key] = true;
            } else {
                $shared[$key][] = $row;
            }
        }
        foreach ($planned as $row) {
            if (($row['status'] ?? '') === 'cancelled' || self::hasUnassignedTeacher($row)) {
                continue;
            }
            $key = self::key($row) . '|' . $row['end'];
            $subgroup = self::subgroup($row);
            if (!isset($split[$key]) && empty($row['separateSheet'])) {
                if (!empty($row['sharedSheet'])) {
                    $subgroup = '';
                }
                foreach ($shared[$key] ?? [] as $entry) {
                    if (self::compatible($entry, $row)) {
                        $subgroup = '';
                        break;
                    }
                }
            }
            $key .= '|' . BarsGroupCode::key($row['group'] ?? '') . '|' . ($row['slot'] ?? '') . '|' . $subgroup;
            $groups[$key][$row['id']] = $row;
        }
        ksort($groups);
        $result = [];
        foreach ($groups as $rows) {
            ksort($rows, SORT_STRING);
            $lesson = reset($rows);
            $lesson['subgroup'] = self::subgroup($lesson);
            if (count($rows) > 1) {
                $teachers = array_unique(array_filter(array_column($rows, 'teacher')));
                $lesson['teacher'] = implode(', ', $teachers);
                $lesson['teacherFullName'] = '';
                $lesson['joint'] = count($teachers) !== 1 || self::multipleTeachers($lesson);
                if (count(array_unique(array_map(self::subgroup(...), $rows))) > 1) {
                    $lesson['subgroup'] = '';
                }
                $lesson['room'] = implode(', ', array_unique(array_filter(array_column($rows, 'room'))));
            }
            $result[] = $lesson;
        }
        return $result;
    }

    private static function subgroup(array $row): string
    {
        return ScheduleSubgroups::comparisonLabel((string) ($row['subgroup'] ?? '')) ?: BarsLesson::subgroup($row['title']);
    }

    private static function compatible(array $row, array $lesson): bool
    {
        return $row['end'] !== '' && $lesson['end'] === $row['end']
            && (empty($row['group']) || empty($lesson['group']) || BarsGroupCode::key($row['group']) === BarsGroupCode::key($lesson['group']))
            && (!isset($row['slot'], $lesson['slot']) || (int) $row['slot'] === (int) $lesson['slot'])
            && (self::subgroup($row) === '' && empty($lesson['separateSheet']) || self::subgroup($row) === self::subgroup($lesson));
    }

    /** Проверка заполнения и безопасные ссылки для редактирования строятся по одному индексу. */
    public static function reconcile(array $planned, array $recorded): array
    {
        $planned = self::requirements($planned, $recorded);
        $links = $counts = $occupied = $index = [];
        foreach ($planned as $lesson) {
            $index[self::key($lesson)][] = $lesson;
        }
        foreach ($recorded as $row) {
            $occupied[$row['date']][] = [$row['start'], $row['end']];
            // Несколько ID БАРС могут подтверждать одну пару. Не выбираем из них
            // запись для правки и не учитываем ФИО либо число отсутствующих.
            $lesson = self::matchCandidates($row, $index[self::key($row)] ?? []);
            if ($lesson) {
                $links[$row['id']] = $lesson;
                $counts[$lesson['id']][$row['id']] = true;
            }
        }
        $slots = array_count_values(array_map(self::slotKey(...), $planned));
        $days = [];
        foreach ($planned as $row) {
            $date = $row['date'];
            $days[$date] ??= ['date' => $date, 'planned' => 0, 'saved' => 0, 'missing' => []];
            ++$days[$date]['planned'];
            if (isset($counts[$row['id']])) {
                ++$days[$date]['saved'];
                continue;
            }
            // Пересекающиеся занятия и выбор нескольких преподавателей требуют ручной проверки.
            $row['automatic'] = $slots[self::slotKey($row)] === 1 && !self::multipleTeachers($row) && self::canWriteType($row['type']);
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
            $day['status'] = $day['saved'] === 0 ? 'empty' : 'partial';
            ++$summary[$day['status']];
            $summary['missing'] += count($day['missing']);
            $gaps[] = $day;
        }
        $links = array_filter($links, static fn(array $lesson): bool => count($counts[$lesson['id']]) === 1);
        return ['schedule' => $planned, 'links' => $links, 'comparison' => ['days' => $gaps, 'summary' => $summary]];
    }

    public static function compare(array $planned, array $recorded): array
    {
        return self::reconcile($planned, $recorded)['comparison'];
    }

    public static function links(array $planned, array $recorded): array
    {
        return self::reconcile($planned, $recorded)['links'];
    }
    public static function choices(array $choices, array $lesson): array
    {
        $sheets = self::lessonSheets($choices['AttendanceSheetID'], $lesson);
        $times = array_filter(
            $choices['LessonTimeID'],
            static fn(string $time): bool => preg_match_all('/\d{2}:\d{2}/', $time, $match)
                && (empty($lesson['slot']) || !preg_match('/^\s*(\d+)\s*(?:пара|[.)])/iu', $time, $slot)
                    || (int) $slot[1] === (int) $lesson['slot'])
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
    public static function lessonSheets(array $options, array $lesson): array
    {
        $sheets = self::sheets($options, $lesson['title']);
        $subgroup = self::subgroup($lesson);
        $matching = array_filter($sheets, static fn(string $title): bool => BarsLesson::subgroup($title) === $subgroup);
        if ($subgroup !== '' && !$matching && empty($lesson['separateSheet'])) {
            return array_filter($sheets, static fn(string $title): bool => BarsLesson::subgroup($title) === '');
        }
        return $matching;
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
        $all = array_filter($options, static fn(string $option): bool => BarsLesson::subjectKey($option) === $key);
        return array_filter($all, BarsLesson::subgroup(...)) ? $all : ($exact ?: $all);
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
            return [];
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
        // Точное совпадение сокращения не исключает однофамильца с теми же инициалами.
        $fullName = preg_match('/\p{L}{2,}\s+\p{L}{2,}\s+\p{L}{2,}/u', $name);
        return $fullName && $full ? $full : $matches;
    }
    public static function matchRecorded(array $recorded, array $planned): ?array
    {
        return self::matchCandidates($recorded, self::requirements($planned, [$recorded]), self::key($recorded));
    }
    /** В reconcile() ключ уже проверен выбором корзины. При прямом вызове сверяем его здесь. */
    private static function matchCandidates(array $recorded, array $planned, ?string $key = null): ?array
    {
        if (!$planned || empty($recorded['end'])) {
            return null;
        }
        $match = null;
        foreach ($planned as $lesson) {
            if (($key !== null && self::key($lesson) !== $key) || !self::compatible($recorded, $lesson)) {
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
        if (empty($row['editable']) || ($row['agreement'] ?? '') === 'agreed' || BarsLesson::isClosed($row['status'] ?? '')
            || self::hasUnassignedTeacher($row) || self::multipleTeachers($row)) {
            return null;
        }
        $match = self::matchRecorded($row, $planned);
        return !empty($match['teacher']) && !self::multipleTeachers($match) && !self::hasUnassignedTeacher($match) && !MpeiSchedule::sameTeacher($row['teacher'], $match['teacher']) ? $match : null;
    }
    public static function multipleTeachers(array $row): bool
    {
        return !empty($row['joint']) || preg_match('~[,;/]|\s+и\s+~iu', $row['teacher'] ?? '') === 1;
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
