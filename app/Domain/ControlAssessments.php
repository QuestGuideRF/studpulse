<?php
declare(strict_types=1);
namespace StudPulse\Domain;
use DateTimeImmutable;
use DateTimeZone;
use StudPulse\Bars\{BarsGroupCode, BarsLesson, ProviderResult, RatingHistory};
use StudPulse\Database\DB;
use StudPulse\Http\ApiError;
use StudPulse\Integrations\{MpeiSchedule, ScheduleSubgroups};
/** Хранит общий план КМ и сопоставляет его с актуальным расписанием РУЗ. */
final class ControlAssessments
{
    private const MOSCOW = 'Europe/Moscow';
    public static function capture(
        string $user,
        ProviderResult $source,
        array $entries,
        ?array $scope = null,
        ?ProviderResult $summary = null
    ): void
    {
        if (!$entries || !($observed = $source->observedTime())
            || empty($source->details['group']) || !empty($source->details['stale'])) {
            return;
        }
        $scope ??= GroupRating::scope($user);
        if (!$scope || !self::inScope($scope, $source)) {
            return;
        }
        $rows = self::candidates($scope, $entries, $observed);
        if ($summary && ($time = $summary->observedTime()) && self::inScope($scope, $summary)) {
            $rows += self::candidates($scope, $summary->items, $time);
        }
        self::store($scope, $rows);
    }
    private static function inScope(array $scope, ProviderResult $source): bool
    {
        return GroupRating::matchesTerm($scope, $source->details['semester'] ?? null)
            && BarsGroupCode::key($source->details['group'] ?? '') === BarsGroupCode::key($scope['canonical_code']);
    }
    private static function candidates(array $scope, array $entries, DateTimeImmutable $observed): array
    {
        $anchor = self::anchor($scope);
        $timestamp = $observed->setTimezone(new DateTimeZone('UTC'))->format('Y-m-d H:i:s.u');
        $rows = $conflicts = [];
        foreach ($entries as $entry) {
            $number = RatingHistory::controlNumber($entry);
            if (!$number) {
                continue;
            }
            $control = $entry['control'] ?? [];
            if (!empty($control['group']) && BarsGroupCode::key($control['group']) !== BarsGroupCode::key($scope['canonical_code'])) {
                continue;
            }
            $subject = self::subjectKey($entry['subject'] ?? '');
            $subgroup = self::subgroupKey($control['subgroup'] ?? $entry['kmSubgroup'] ?? '');
            $week = max(0, (int) ($entry['week'] ?? 0));
            $period = $entry['weekStart'] ?? $entry['weekEnd'] ?? $control['day'] ?? '';
            if ($week < 1 && $period >= $scope['begins_at'] && $period <= $scope['ends_at']) {
                $week = intdiv($anchor->diff(new DateTimeImmutable($period, $anchor->getTimezone()))->days, 7) + 1;
            }
            $cancelled = (int) !empty($control['cancelled']);
            if ($subject === '' || ($week < 1 && !$cancelled)
                || ($week > 0 && $anchor->modify('+' . ($week - 1) . ' weeks')->format('Y-m-d') > $scope['ends_at'])) {
                continue;
            }
            $id = hash('sha256', implode(':', [$scope['group_id'], $scope['term_id'], $subject, $number, $subgroup]));
            $row = [
                'id' => $id,
                'group_id' => $scope['group_id'],
                'term_id' => $scope['term_id'],
                'subject_key' => $subject,
                'subject_title' => mb_substr($entry['subject'], 0, 240),
                'km_number' => $number,
                'week' => $week,
                'subgroup_key' => $subgroup,
                'lesson_type' => $control['type'] ?? '',
                'teacher' => $control['teacher'] ?? '',
                'cancelled' => $cancelled,
                'updated_at' => $timestamp,
            ];
            if (isset($rows[$id])) {
                if ($rows[$id]['week'] !== $week || $rows[$id]['cancelled'] !== $cancelled) {
                    $conflicts[$id] = true;
                }
                foreach (['lesson_type', 'teacher'] as $hint) {
                    $row[$hint] = $row[$hint] ?: $rows[$id][$hint];
                }
            }
            $rows[$id] = $row;
        }
        return array_diff_key($rows, $conflicts);
    }
    private static function store(array $scope, array $rows, bool $onlyMissing = false, bool $apply = true): int
    {
        if (!$rows) {
            return 0;
        }
        return DB::transaction(static function () use ($scope, $rows, $onlyMissing, $apply): int {
            $query = 'SELECT k.id,k.subject_key,k.subject_title,k.km_number,k.week,k.subgroup_key,k.lesson_type,k.teacher,k.cancelled,k.updated_at
                FROM academic_groups g LEFT JOIN km k ON k.group_id=g.id AND k.term_id=?
                WHERE g.id=? AND g.archived_at IS NULL';
            $known = [];
            foreach (DB::all($query . ($apply ? ' FOR UPDATE' : ''), [$scope['term_id'], $scope['group_id']]) as $old) {
                if ($old['id'] !== null) {
                    $known[self::identity($old)] = $old;
                }
            }
            $changed = [];
            foreach ($rows as $row) {
                $old = $known[self::identity($row)] ?? null;
                if ($old && ($onlyMissing || $old['updated_at'] >= $row['updated_at'])) {
                    continue;
                }
                $row['week'] = $row['week'] ?: (int) ($old['week'] ?? 0);
                if ($row['week'] === 0) {
                    continue;
                }
                $row['subject_title'] = $old['subject_title'] ?? $row['subject_title'];
                foreach (['lesson_type', 'teacher'] as $hint) {
                    $row[$hint] = $row[$hint] ?: ($old[$hint] ?? '');
                }
                if (!$old || array_diff_assoc(array_diff_key($row, ['id' => true, 'group_id' => true, 'term_id' => true, 'updated_at' => true]), $old)) {
                    $changed[] = array_values($row);
                }
            }
            foreach ($apply ? array_chunk($changed, 400) : [] as $batch) {
                DB::insertRows(
                    'INSERT INTO km(id,group_id,term_id,subject_key,subject_title,km_number,week,subgroup_key,lesson_type,teacher,cancelled,updated_at)',
                    $batch,
                    'AS incoming ON DUPLICATE KEY UPDATE subject_title=incoming.subject_title,
                    week=incoming.week,lesson_type=incoming.lesson_type,teacher=incoming.teacher,
                    cancelled=incoming.cancelled,updated_at=incoming.updated_at'
                );
            }
            return count($changed);
        });
    }
    private static function subgroupKey(string $label): string
    {
        return mb_substr(mb_strtolower(ScheduleSubgroups::assessmentLabel($label)), 0, 120);
    }
    private static function identity(array $row): string
    {
        return implode(':', [$row['subject_key'], $row['km_number'], $row['subgroup_key']]);
    }
    public static function recover(?string $group, bool $apply): array
    {
        $plans = [];
        foreach (GroupRating::controlHistory($group) as $scope) {
            if (!GroupRating::matchesTerm($scope, $scope['observed_term'])
                || BarsGroupCode::key($scope['observed_group'] ?? '') !== BarsGroupCode::key($scope['canonical_code'])
                || !($observed = strtotime($scope['observed_at'] ?? ''))) {
                continue;
            }
            $entries = json_decode($scope['entries'] ?? 'null', true, 32, JSON_THROW_ON_ERROR);
            if (!is_array($entries)) {
                continue;
            }
            $key = $scope['group_id'] . ':' . $scope['term_id'];
            $plans[$key]['scope'] = array_diff_key($scope, array_flip(['entries', 'observed_group', 'observed_term', 'observed_at']));
            $rows = self::candidates($scope, $entries, new DateTimeImmutable('@' . $observed));
            foreach ($rows as $id => $row) {
                $saved = $plans[$key]['rows'][$id] ?? null;
                if ($saved && ($saved['week'] !== $row['week'] || $saved['cancelled'] !== $row['cancelled'])) {
                    $plans[$key]['conflicts'][$id] = true;
                }
                $plans[$key]['rows'][$id] ??= $row;
            }
        }
        $count = $subjects = $groups = 0;
        foreach ($plans as $plan) {
            $rows = array_diff_key($plan['rows'] ?? [], $plan['conflicts'] ?? []);
            if ($rows) {
                ++$groups;
                $subjects += count(array_unique(array_column($rows, 'subject_key')));
                $count += self::store($plan['scope'], $rows, onlyMissing: true, apply: $apply);
            }
        }
        return ['groups' => $groups, 'subjects' => $subjects, 'missing' => $count];
    }
    public static function forUser(array $scope, string $user, string $from, string $to): array
    {
        $anchor = self::anchor($scope);
        $utc = new DateTimeZone('UTC');
        $first = (new DateTimeImmutable($from, $utc))->setTimezone($anchor->getTimezone());
        $last = (new DateTimeImmutable($to, $utc))->modify('-1 second')->setTimezone($anchor->getTimezone());
        $week = static fn(DateTimeImmutable $day): int => (int) floor((int) $anchor->diff($day->setTime(0, 0))->format('%r%a') / 7) + 1;
        $row = DB::one(
            "SELECT plan.events,p.preferences->'$.subgroups' AS subgroups,
                w.observed_state->'$.entries' AS entries,w.observed_state->>'$.context' AS context,
                w.observed_state->>'$.group' AS group_code
            FROM (
                SELECT JSON_ARRAYAGG(JSON_OBJECT('id',id,'subject_key',subject_key,'subject_title',subject_title,
                    'km_number',km_number,'week',week,'subgroup_key',subgroup_key)) AS events
                FROM km WHERE group_id=? AND term_id=? AND week BETWEEN ? AND ? AND cancelled=0
            ) plan LEFT JOIN user_preferences p ON p.user_id=?
            LEFT JOIN bars_academic_watch w ON w.user_id=? AND w.resource='rating-history' AND plan.events IS NOT NULL",
            [$scope['group_id'], $scope['term_id'], $week($first), $week($last), $user, $user]
        );
        return [
            self::events($scope, json_decode($row['events'] ?? '[]', true), RatingHistory::controlScoresFromSnapshot($row, $scope)),
            json_decode($row['subgroups'] ?? '[]', true) ?? [],
        ];
    }
    private static function anchor(array $scope): DateTimeImmutable
    {
        return (new DateTimeImmutable($scope['begins_at'], new DateTimeZone(self::MOSCOW)))->modify('monday this week');
    }
    /** Та же нумерация недель, что и у КМ в РУЗ. Только для однозначной группы и семестра БАРС. */
    public static function withCalendar(ProviderResult $source, string $user, ?array $scope = null): ProviderResult
    {
        if (empty($source->details['group']) || empty($source->details['semester'])) {
            return $source;
        }
        $scope ??= GroupRating::scope($user);
        if (!$scope || !self::inScope($scope, $source)) {
            return $source;
        }
        $weeks = [];
        $anchor = self::anchor($scope);
        for ($week = 1; $week <= 99; ++$week) {
            [$first, $last] = self::period($scope, $anchor, $week);
            if ($first > $last) {
                break;
            }
            $weeks[$week] = [$first, $last];
        }
        $items = $source->items;
        $missing = [];
        $subjects = null;
        foreach ($items as $index => $item) {
            // Ведомость БАРС содержит идентификатор курса, а карточка дисциплины использует subjects.id.
            if (!isset($item['subject_id']) && !empty($item['subject_title']) && isset($scope['group_id'], $scope['term_id'])) {
                $subjects ??= GroupRatingReport::subjectIds(GroupRatingReport::subjectCatalog($scope));
                $items[$index]['subject_id'] = $subjects[GroupRatingReport::subjectTitleKey($item['subject_title'])] ?? null;
            }
            $event = $item['control_event'] ?? null;
            if (empty($event['number']) || !empty($item['week']) || isset($item['week_start'], $item['week_end'])
                || !empty($item['control_closed']) || !empty($event['cancelled']) || !empty($event['completed'])
                || !empty($event['group']) && BarsGroupCode::key($event['group']) !== BarsGroupCode::key($scope['canonical_code'])) {
                continue;
            }
            if (!empty($event['day'])) {
                foreach ($weeks as $number => [$first, $last]) {
                    if ($first <= $event['day'] && $event['day'] <= $last) {
                        $items[$index]['week'] = $number;
                        break;
                    }
                }
                continue;
            }
            // В сводке БАРС неделя бывает указана отдельно от самой оценки.
            $key = self::identity([
                'subject_key' => self::subjectKey($item['subject_title'] ?? ''),
                'km_number' => $event['number'],
                'subgroup_key' => self::subgroupKey($event['subgroup'] ?? ''),
            ]);
            $missing[$key][] = $index;
        }
        if ($missing) {
            $plan = DB::all(
                'SELECT subject_key,km_number,subgroup_key,week,cancelled FROM km WHERE group_id=? AND term_id=?',
                [$scope['group_id'], $scope['term_id']]
            );
            foreach ($plan as $entry) {
                $indices = $missing[self::identity($entry)] ?? [];
                // Не переносим общий план на неоднозначные строки нескольких курсов.
                if (count($indices) !== 1 || !isset($weeks[$entry['week']])) {
                    continue;
                }
                $items[$indices[0]]['week'] = (int) $entry['week'];
                if ($entry['cancelled']) {
                    $items[$indices[0]]['control_closed'] = true;
                }
            }
        }
        return new ProviderResult($items, $source->source, $source->observedAt,
            $source->details + ['controlWeeks' => $weeks]);
    }
    private static function period(array $scope, DateTimeImmutable $anchor, int $week): array
    {
        $start = $anchor->modify('+' . ($week - 1) . ' weeks');
        return [
            max($scope['begins_at'], $start->format('Y-m-d')),
            min($scope['ends_at'], $start->modify('+6 days')->format('Y-m-d')),
        ];
    }
    private static function events(array $scope, array $rows, array $scores = []): array
    {
        $anchor = self::anchor($scope);
        $events = [];
        foreach ($rows as $row) {
            $week = (int) $row['week'];
            [$first, $last] = self::period($scope, $anchor, $week);
            if ($first <= $last) {
                $subgroup = ScheduleSubgroups::comparisonLabel($row['subgroup_key']);
                $events[] = [
                    'id' => $row['id'], 'subject' => $row['subject_title'], 'subjectKey' => $row['subject_key'],
                    'number' => (int) $row['km_number'],
                    'week' => $week, 'weekStart' => $first, 'weekEnd' => $last,
                    'subgroup' => $subgroup,
                    'score' => $scores[$row['subject_key'] . ':' . $row['km_number'] . ':' . $subgroup] ?? null,
                ];
            }
        }
        return $events;
    }
    public static function subjectKey(string $title): string
    {
        return mb_substr(GroupRatingReport::subjectTitleKey(BarsLesson::subjectKey($title)), 0, 240);
    }
    private static function bounds(string $first, string $last): array
    {
        $moscow = new DateTimeZone(self::MOSCOW);
        $utc = new DateTimeZone('UTC');
        return [
            (new DateTimeImmutable($first, $moscow))->setTimezone($utc)->format('Y-m-d H:i:s'),
            (new DateTimeImmutable($last, $moscow))->modify('+1 day')->setTimezone($utc)->format('Y-m-d H:i:s'),
        ];
    }
    /** Индексируем только занятия без отмен, один раз на видимое расписание. */
    private static function lessonIndex(array $items, array $aliases): array
    {
        $index = [];
        foreach ($items as $position => $item) {
            if ($item['status'] === 'cancelled') {
                continue;
            }
            $title = $item['subject_title'];
            $index['title'][self::subjectKey($title)][$position] = $item;
            $id = $item['subject_id'] ?? $aliases[GroupRatingReport::subjectTitleKey($title)] ?? null;
            if ($id !== null) {
                $index['id'][$id][$position] = $item;
            }
        }
        return $index;
    }
    private static function matchingLessons(array $event, array $index, array $aliases, string $from, string $to): iterable
    {
        $subject = self::subjectKey($event['subject']);
        $id = $aliases[GroupRatingReport::subjectTitleKey($event['subject'])] ?? null;
        $matches = ($index['title'][$subject] ?? []) + ($index['title'][$event['subjectKey']] ?? []);
        if ($id !== null) {
            $matches += $index['id'][$id] ?? [];
        }
        foreach ($matches as $item) {
            if ($item['start_at'] < $from || $item['start_at'] >= $to) {
                continue;
            }
            if ($event['subgroup'] === '' || $event['subgroup'] === ScheduleSubgroups::comparisonLabel($item['subgroup_name'] ?? '')) {
                yield $item;
            }
        }
    }
    public static function schedule(
        array $events, ProviderResult $visible, array $aliases, string $from, string $to
    ): ProviderResult
    {
        $items = array_column($visible->items, null, 'id');
        $index = $events ? self::lessonIndex($visible->items, $aliases) : [];
        $weeks = $bounds = [];
        $now = gmdate('Y-m-d H:i:s');
        // JSON_ARRAYAGG не задаёт порядок строк. Он не должен менять ETag и порядок меток.
        usort($events, static fn(array $a, array $b): int =>
            [$a['week'], $a['number'], $a['id']] <=> [$b['week'], $b['number'], $b['id']]
        );
        foreach ($events as $entry) {
            [$start, $end] = $bounds[$entry['weekStart']] ??= self::bounds($entry['weekStart'], $entry['weekEnd']);
            if ($start >= $to || $end <= $from) {
                continue;
            }
            if (!isset($weeks[$entry['weekStart']])) {
                $day = new DateTimeImmutable($entry['weekStart']);
                for (; ($date = $day->format('Y-m-d')) <= $entry['weekEnd']; $day = $day->modify('+1 day')) {
                    $weeks[$date] = $entry['week'];
                }
            }
            $control = array_intersect_key($entry, array_flip(['id', 'subject', 'number', 'score', 'week', 'weekStart', 'weekEnd']));
            foreach (self::matchingLessons($entry, $index, $aliases, max($start, $from), min($end, $to)) as $lesson) {
                $items[$lesson['id']]['controlAssessments'][] = $control + ['upcoming' => $entry['score'] === null && $lesson['end_at'] > $now];
            }
        }
        return new ProviderResult(
            array_values($items),
            $visible->source,
            $visible->observedAt,
            [...$visible->details, 'academicWeeks' => $weeks]
        );
    }
    public static function remind(?string $user = null, ?DateTimeImmutable $now = null): int
    {
        $moscow = new DateTimeZone(self::MOSCOW);
        $utc = new DateTimeZone('UTC');
        $tomorrow = ($now ?? new DateTimeImmutable('now', $moscow))->setTimezone($moscow)->modify('+1 day')->setTime(0, 0);
        $date = $tomorrow->format('Y-m-d');
        [$expires, $dayEnd] = self::bounds($date, $date);
        [$weekFrom, $weekTo] = self::bounds(
            $tomorrow->modify('monday this week')->format('Y-m-d'),
            $tomorrow->modify('sunday this week')->format('Y-m-d')
        );
        $groups = [];
        foreach (GroupRating::controlReminderMembers($date, $user) as $member) {
            $groups[$member['group_id'] . ':' . $member['term_id']][] = $member;
        }
        if (!$groups) {
            return 0;
        }
        $scopes = array_map(static fn(string $key): array => explode(':', $key, 2), array_keys($groups));
        $values = implode(',', array_fill(0, count($scopes), '(?,?)'));
        $rows = DB::all(
            "SELECT k.id,k.group_id,k.term_id,k.subject_key,k.subject_title,k.km_number,k.week,k.subgroup_key
            FROM km k JOIN terms t ON t.id=k.term_id AND t.archived_at IS NULL
            WHERE (k.group_id,k.term_id) IN ($values) AND k.cancelled=0
            AND k.week=1+(DATEDIFF(?,t.begins_at)+WEEKDAY(t.begins_at)) DIV 7",
            [...array_merge(...$scopes), $date]
        );
        $plans = [];
        foreach ($rows as $row) {
            $plans[$row['group_id'] . ':' . $row['term_id']][] = $row;
        }
        $catalogs = [];
        if ($plans) {
            $scopes = array_map(static fn(string $key): array => explode(':', $key, 2), array_keys($plans));
            $values = implode(',', array_fill(0, count($scopes), '(?,?)'));
            foreach (DB::all(
                "SELECT id,group_id,term_id,title,short_title FROM subjects
                WHERE archived_at IS NULL AND (group_id,term_id) IN ($values)",
                array_merge(...$scopes)
            ) as $subject) {
                $key = $subject['group_id'] . ':' . $subject['term_id'];
                $catalogs[$key][] = $subject;
            }
        }
        $notices = $recipients = [];
        foreach ($groups as $key => $members) {
            $scope = $members[0];
            array_push($recipients, ...array_column($members, 'user_id'));
            $events = self::events($scope, $plans[$key] ?? []);
            if (!$events || !array_filter(array_column($members, 'reminders'))) {
                continue;
            }
            try {
                $schedule = MpeiSchedule::forGroup($scope['canonical_code'], $weekFrom, $weekTo);
            } catch (ApiError) {
                continue;
            }
            if (!empty($schedule->details['stale'])
                || BarsGroupCode::key($schedule->details['group'] ?? '') !== BarsGroupCode::key($scope['canonical_code'])) {
                continue;
            }
            $aliases = GroupRatingReport::subjectIds($catalogs[$key] ?? []);
            $groupKey = ScheduleSubgroups::groupKey($scope['canonical_code']);
            $matches = [];
            foreach ($members as $member) {
                if (!$member['reminders']) {
                    continue;
                }
                $selection = json_decode($member['subgroups'] ?? 'null', true) ?? [];
                $selectionKey = json_encode($selection, JSON_THROW_ON_ERROR);
                if (!isset($matches[$selectionKey])) {
                    $visible = ScheduleSubgroups::filter($schedule, $selection);
                    $index = self::lessonIndex($visible->items, $aliases);
                    $matches[$selectionKey] = [];
                    foreach ($events as $event) {
                        $slot = self::reminderSlot($event, $index, $aliases, $selection, $groupKey);
                        if ($slot === null || $slot['start'] < $expires || $slot['start'] >= $dayEnd) {
                            continue;
                        }
                        $time = (new DateTimeImmutable($slot['start'], $utc))->setTimezone($moscow)->format('H:i');
                        $matches[$selectionKey][] = [
                            mb_substr('Завтра КМ-' . $event['number'] . ' · ' . $event['subject'], 0, 180),
                            implode(' · ', array_filter([$time, $slot['room']])),
                            $date, 'control-week:' . $key . ':' . $event['id'], $expires,
                        ];
                    }
                }
                foreach ($matches[$selectionKey] as $notice) {
                    $notices[] = [$member['user_id'], ...$notice];
                }
            }
        }
        return Notices::syncControlReminders($recipients, $notices);
    }
    private static function reminderSlot(array $event, array $index, array $aliases, array $selection, string $groupKey): ?array
    {
        $subgroup = $event['subgroup'] !== '';
        if ($subgroup && ($selection['group'] ?? '') !== $groupKey) {
            return null;
        }
        $start = null;
        $rooms = [];
        foreach (self::matchingLessons($event, $index, $aliases, ...self::bounds($event['weekStart'], $event['weekEnd'])) as $lesson) {
            if ($subgroup) {
                $track = ScheduleSubgroups::subject(mb_strtolower($lesson['subject_title']), mb_strtolower($lesson['class_type']));
                if ($track === null || !ScheduleSubgroups::selectsLabel($selection[$track] ?? '', $lesson['subgroup_name'] ?? '')) {
                    continue;
                }
            }
            if ($start === null || $lesson['start_at'] < $start) {
                $start = $lesson['start_at'];
                $rooms = [];
            }
            if ($lesson['start_at'] === $start) {
                $rooms[$lesson['official_room_code'] ?? ''] = true;
            }
        }
        return $start === null ? null : ['start' => $start, 'room' => count($rooms) === 1 ? array_key_first($rooms) : ''];
    }
}
