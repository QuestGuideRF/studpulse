<?php
declare(strict_types=1);
namespace StudPulse\Bars;
use DateTimeImmutable;
use DateTimeZone;
use StudPulse\Database\DB;
use StudPulse\Domain\{ControlAssessments, GroupRating, GroupRatingGrades};
use StudPulse\Integrations\{ScheduleSubgroups};
/**
 * Хранит наблюдения изменения рейтинга и связывает их с известными оценками и событиями учебного периода.
 */
final class RatingHistory
{
    public const RESOURCE = 'rating-history';
    private const RETENTION_DAYS = 240;
    private const MOSCOW = 'Europe/Moscow';
    private const GRADE_EVENTS = [
        'grade_added',
        'grade_recorded',
        'grade_changed',
        'grade_lowered',
        'grade_removed',
        'retake',
    ];
    public static function capture(
        string $user,
        ProviderResult $result,
        ?array $scope = null,
        ?ProviderResult $summary = null
    ): void
    {
        $observed = $result->observedTime();
        if (!$observed || !empty($result->details['stale'])) {
            return;
        }
        $context = BarsStatistics::semesterKey($result->details['semester'] ?? '');
        if ($context === '') {
            return;
        }
        $entries = self::entries($result);
        if (!$entries) {
            return;
        }
        try {
            ControlAssessments::capture($user, $result, $entries, $scope, $summary);
        } catch (\Throwable $error) {
            error_log('StudPulse BARS KM sync: ' . get_class($error) . ' (' . $error->getCode() . ')');
        }
        foreach ($entries as &$entry) {
            if (isset($entry['control']['number'])) {
                $entry['kmNumber'] = $entry['control']['number'];
                $entry['kmSubgroup'] = mb_strtolower(ScheduleSubgroups::assessmentLabel($entry['control']['subgroup'] ?? ''));
                unset($entry['control']);
            }
        }
        unset($entry);
        $cutoff = $observed->setTimezone(new DateTimeZone(self::MOSCOW))->modify('-' . self::RETENTION_DAYS . ' days')->format('Y-m-d');
        DB::transaction(
            static function () use ($user, $context, $entries, $observed, $cutoff, $result): void {
                DB::run(
                    'INSERT IGNORE INTO bars_academic_watch(user_id,resource,next_check_at) VALUES(?,?,UTC_TIMESTAMP(6))',
                    [$user, self::RESOURCE]
                );
                $row = DB::one(
                    'SELECT observed_state FROM bars_academic_watch WHERE user_id=? AND resource=? FOR UPDATE',
                    [$user, self::RESOURCE]
                );
                $state = json_decode($row['observed_state'] ?? 'null', true, 32, JSON_THROW_ON_ERROR);
                $sameTerm = BarsStatistics::semesterKey($state['context'] ?? '') === $context;
                $priorAt = self::instant($state['observedAt'] ?? null);
                if ($priorAt !== null && new DateTimeImmutable($state['observedAt'], new DateTimeZone('UTC')) >= $observed) {
                    return;
                }
                $old = $sameTerm && is_array($state['entries'] ?? null) ? array_filter($state['entries'], 'is_array') : [];
                if ($old && ($state['version'] ?? 0) < 2) {
                    $old = self::matchLegacyEntries($old, $entries);
                }
                $events = is_array($state['events'] ?? null) ? $state['events'] : [];
                foreach (self::changes($old, $entries, $context, $observed, $sameTerm ? $priorAt : null) as $event) {
                    $events[$event['key']] ??= $event;
                }
                $events = array_filter(
                    $events,
                    static fn($event): bool => is_array($event) && is_string($event['date'] ?? null) && $event['date'] >= $cutoff
                );
                DB::run(
                    'UPDATE bars_academic_watch SET observed_state=? WHERE user_id=? AND resource=?',
                    [
                        json_encode(
                            [
                                'version' => 2,
                                'context' => $context,
                                'observedAt' => $observed->format('Y-m-d\TH:i:s.uP'),
                                'entries' => $entries,
                                'events' => $events,
                                'group' => $result->details['group'] ?? null,
                            ],
                            JSON_THROW_ON_ERROR | JSON_UNESCAPED_UNICODE
                        ),
                        $user,
                        self::RESOURCE,
                    ]
                );
            }
        );
    }
    public static function controlScoresFromSnapshot(?array $row, array $scope): array
    {
        if (!$row || !GroupRating::matchesTerm($scope, $row['context'])
            || BarsGroupCode::key($row['group_code'] ?? '') !== BarsGroupCode::key($scope['canonical_code'])) {
            return [];
        }
        $scores = $conflicts = [];
        foreach (json_decode($row['entries'] ?? 'null', true) ?? [] as $entry) {
            $number = self::controlNumber($entry);
            if ($number === null || !isset($entry['score'])) {
                continue;
            }
            $subgroup = ScheduleSubgroups::comparisonLabel($entry['kmSubgroup'] ?? $entry['control']['subgroup'] ?? '');
            $key = ControlAssessments::subjectKey($entry['subject']) . ':' . $number . ':' . $subgroup;
            if (isset($scores[$key]) && $scores[$key] !== $entry['score']) {
                $conflicts[$key] = true;
            }
            $scores[$key] = $entry['score'];
        }
        return array_diff_key($scores, $conflicts);
    }
    public static function controlNumber(array $entry): ?int
    {
        if (($entry['kind'] ?? '') !== 'assessment') {
            return null;
        }
        $number = $entry['control']['number'] ?? $entry['kmNumber'] ?? null;
        if (is_int($number) || is_string($number)) {
            return BarsHtml::controlNumber((string) $number, true);
        }
        return BarsHtml::controlNumber(
            $entry['assessment'] ?? '',
            numberedAssessment: (int) ($entry['week'] ?? 0) > 0 || !empty($entry['weekStart']) && !empty($entry['weekEnd'])
        );
    }
    public static function recordPoints(string $user, ProviderResult $source, array $rating, ?array $history = null): bool
    {
        $observed = $source->observedTime();
        $context = BarsStatistics::semesterKey($rating['semester'] ?? null);
        $metrics = $rating['metrics'] ?? null;
        if (!$observed || !empty($source->details['stale']) || $context === '' || !is_array($metrics)) {
            return false;
        }
        $day = $observed->setTimezone(new DateTimeZone(self::MOSCOW))->format('Y-m-d');
        $at = $observed->setTimezone(new DateTimeZone('UTC'))->format('Y-m-d H:i:s.u');
        $known = [];
        foreach ($history ?? [] as $point) {
            if ($point['date'] === $day) $known[$point['metric']] = $point;
        }
        $rows = [];
        foreach ($metrics as $metric) {
            if (
                !is_array($metric)
                || !is_string($metric['id'] ?? null)
                || !preg_match('/^[a-z][a-z_]{0,19}$/D', $metric['id'])
                || ($value = BarsStatistics::ratingValue($metric['value'] ?? null)) === null
            ) {
                continue;
            }
            if (isset($known[$metric['id']])) {
                $point = $known[$metric['id']];
                if ($point['observed_at'] > $at || ($point['observed_at'] === $at && (float) $point['value'] === (float) $value)) {
                    continue;
                }
            }
            $rows[] = [$user, $context, $metric['id'], $day, $value, $at];
        }
        if (!$rows) return false;
        DB::insertRows(
            'INSERT INTO bars_rating_points(user_id,semester,metric,observed_date,value,observed_at)',
            $rows,
            'AS incoming ON DUPLICATE KEY UPDATE
                explanation_json=IF(incoming.observed_at>=bars_rating_points.observed_at AND (incoming.value<>bars_rating_points.value OR incoming.observed_at<>bars_rating_points.observed_at),NULL,bars_rating_points.explanation_json),
                value=IF(incoming.observed_at>=bars_rating_points.observed_at,incoming.value,bars_rating_points.value),
                observed_at=GREATEST(bars_rating_points.observed_at,incoming.observed_at)'
        );
        return true;
    }
    private static function pointRows(string $user, string $context): array
    {
        return DB::all(
            'SELECT metric,observed_date AS date,value,observed_at,explanation_json FROM bars_rating_points
            WHERE user_id=? AND semester=? AND observed_date>=DATE_SUB(UTC_DATE(),INTERVAL 120 DAY) ORDER BY metric,observed_date',
            [$user, $context]
        );
    }
    public static function history(string $user, string $context, ?ProviderResult $source = null, ?array $rating = null): array
    {
        $rows = $source?->reused ? self::pointRows($user, $context) : null;
        if ($source && $rating && self::recordPoints($user, $source, $rating, $rows)) {
            $rows = null;
        }
        $rows ??= self::pointRows($user, $context);
        $points = $changes = [];
        foreach ($rows as $index => $row) {
            if ($row['metric'] === 'study') {
                $rows[$index]['explanation_json'] = json_decode($row['explanation_json'] ?? 'null', true, 32, JSON_THROW_ON_ERROR);
                $points[] = $rows[$index];
            }
        }
        $byPoint = self::eventsForPoints($user, $points, $context);
        $previous = null;
        foreach ($rows as &$row) {
            if ($row['metric'] === 'study') {
                $value = (float) $row['value'];
                $explanation = self::explain($row['date'], $value, $previous, $byPoint[$row['date']] ?? []);
                if ($explanation != $row['explanation_json']) {
                    $changes[] = [$row['date'], $row['observed_at'], $row['value'], $explanation];
                }
                $row['explanation'] = $explanation;
                $previous = $value;
            }
            unset($row['explanation_json'], $row['observed_at']);
        }
        unset($row);
        // Сравниваем время и балл при записи, чтобы не перезаписать более свежее наблюдение.
        foreach (array_chunk($changes, 30) as $batch) {
            DB::run(
                "UPDATE bars_rating_points p JOIN JSON_TABLE(?, '$[*]' COLUMNS(
                    day_key DATE PATH '$[0]', observed DATETIME(6) PATH '$[1]',
                    score DECIMAL(16,6) PATH '$[2]', explanation JSON PATH '$[3]'
                )) AS incoming ON p.observed_date=incoming.day_key
                    AND p.observed_at=incoming.observed AND p.value=incoming.score
                SET p.explanation_json=incoming.explanation
                WHERE p.user_id=? AND p.semester=? AND p.metric='study'",
                [json_encode($batch, JSON_THROW_ON_ERROR | JSON_UNESCAPED_UNICODE), $user, $context]
            );
        }
        return $rows;
    }
    private static function entries(ProviderResult $result): array
    {
        $details = $result->details['subjects'] ?? [];
        $subjects = [];
        foreach (is_array($details) ? $details : [] as $entry) {
            if (is_array($entry) && is_string($entry['id'] ?? null)) {
                $subjects[$entry['id']] = $entry;
            }
        }
        $entries = [];
        $occurrences = [];
        $weeks = [];
        foreach ($result->items as $item) {
            if (!is_array($item)) {
                continue;
            }
            $kind = $item['kind'] ?? '';
            if (!in_array($kind, ['assessment', 'control_week', 'exam', 'final'], true)) {
                continue;
            }
            $subject = self::label($item['subject_title'] ?? null);
            $assessment = self::label($item['assessment_title'] ?? null);
            if ($subject === '' || $assessment === '') {
                continue;
            }
            $details = $subjects[self::label($item['course_id'] ?? null)] ?? [];
            $course = self::key(
                [
                    $subject,
                    self::label($details['teacher'] ?? null),
                    self::label($details['assessment_type'] ?? null),
                ]
            );
            $source = $item['source_score'] ?? $item['display_score'] ?? $item['raw_score'] ?? '';
            [$score, $previousScore] = GroupRatingGrades::itemObservations($item);
            $markDate = self::date($item['marked_at'] ?? null);
            $period = BarsHtml::assessmentPeriod(self::label($item['source_maximum'] ?? null));
            $week = $item['week'] ?? $period['week'] ?? null;
            if (!is_int($week) && !(is_string($week) && ctype_digit($week))) {
                $week = null;
            }
            if ($week !== null) {
                $week = (int) $week;
            }
            $start = self::date($item['week_start'] ?? $period['week_start'] ?? null);
            $end = self::date($item['week_end'] ?? $period['week_end'] ?? null);
            if ($start && $end && $start > $end) {
                $start = $end = null;
            }
            $weight = self::number($item['source_weight'] ?? $item['weight'] ?? null, percent: true);
            $sourceId = self::label($item['source_assessment_id'] ?? null);
            $identity = self::key([$course, $kind, $sourceId === '' ? $assessment : 'id:' . $sourceId]);
            $id = $identity;
            if ($sourceId === '') {
                $index = $occurrences[$identity] = ($occurrences[$identity] ?? 0) + 1;
                if ($index > 1) {
                    $id = self::key([$identity, $index]);
                }
            } elseif (isset($entries[$identity]) && ($entries[$identity]['score'] !== null || $score === null)) {
                continue;
            }
            $entry = [
                'id' => $id,
                'course' => $course,
                'subject' => $subject,
                'assessment' => $assessment,
                'kind' => $kind,
                'score' => $score,
                'previousScore' => $previousScore,
                'markedDate' => $markDate,
                'markedTime' => $item['marked_time'] ?? null,
                'ungraded' => ($item['grade_state'] ?? null) === 'missing' || $score === null && is_string($source) && preg_match('/^(?:[-–—−]+|нет оценки|не выставлен[ао]?)?$/uiD', trim($source)) === 1,
                'weight' => $weight,
                'maximum' => self::number($item['max_score'] ?? null),
                'week' => $week,
                'weekStart' => $start,
                'weekEnd' => $end,
                'deadline' => self::date($item['deadline'] ?? null),
                'courseDue' => in_array($kind, ['exam', 'final'], true) ? self::date($item['course_due_date'] ?? $details['due_date'] ?? null) : null,
                'included' => isset($item['included_in_rating']) ? $item['included_in_rating'] === true : ($weight === null ? null : (float) $weight > 0),
            ];
            $entry['control'] = $item['control_event'] ?? null;
            if (($number = self::controlNumber($entry)) !== null) {
                $entry['control'] = ($entry['control'] ?? []) + ['number' => $number];
            } else {
                unset($entry['control']);
            }
            $entries[$id] = $entry;
            if ($kind === 'control_week' && $week !== null && ($start || $end)) {
                $key = self::key([$course, $week]);
                $period = [$start, $end];
                if (!array_key_exists($key, $weeks)) {
                    $weeks[$key] = $period;
                } elseif ($weeks[$key] !== $period) {
                    $weeks[$key] = null;
                }
            }
        }
        foreach ($entries as &$entry) {
            if ($entry['kind'] !== 'assessment' || $entry['week'] === null) {
                continue;
            }
            [$start, $end] = $weeks[self::key([$entry['course'], $entry['week']])] ?? [null, null];
            $entry['weekStart'] ??= $start;
            $entry['weekEnd'] ??= $end;
        }
        unset($entry);
        return $entries;
    }
    private static function matchLegacyEntries(array $legacy, array $current): array
    {
        $keyOf = static fn(array $entry): string => self::key([$entry['subject'], $entry['kind'], $entry['assessment']]);
        $ids = [];
        foreach ($current as $id => $entry) {
            $ids[$keyOf($entry)][] = $id;
        }
        $old = [];
        foreach ($legacy as $entry) {
            if (!isset($entry['subject'], $entry['kind'], $entry['assessment'])) {
                continue;
            }
            $keys = $ids[$keyOf($entry)] ?? [];
            if (count($keys) !== 1) {
                continue;
            }
            $id = $keys[0];
            $old[$id] = [
                ...$entry,
                'id' => $id,
                'weight' => self::number($entry['weight'] ?? null, percent: true),
                'maximum' => $entry['kind'] === 'control_week' && isset($entry['week']) ? null : self::number($entry['maximum'] ?? null),
                'ungraded' => null,
            ];
        }
        return $old;
    }
    private static function changes(array $old, array $current, string $context, DateTimeImmutable $observed, ?int $priorAt): array
    {
        $today = $observed->setTimezone(new DateTimeZone(self::MOSCOW))->format('Y-m-d');
        $priorDay = $priorAt === null ? null : self::moscowDay($priorAt);
        $events = [];
        $emit = static function (
            string $type,
            array $entry,
            string $message,
            ?string $before = null,
            ?string $after = null,
            ?string $date = null,
            string $confidence = 'observed',
            bool $calendar = false,
            bool $factor = false,
            ?string $eventAt = null,
        ) use (
            &$events,
            $observed,
            $today,
            $priorAt,
            $context
): void {
            $detected = $observed->format('c');
            $dateOnly = !$calendar && $date !== null && $eventAt === null;
            $key = self::key(
                [
                    $context,
                    $type,
                    $entry['id'],
                    $date ?? $today,
                    $before,
                    $after,
                    $calendar || $dateOnly ? null : $eventAt ?? $detected,
                ]
            );
            $events[] = [
                'key' => $key,
                'type' => $type,
                'date' => $date ?? $today,
                'detectedAt' => $detected,
                'afterAt' => $calendar || $priorAt === null ? null : gmdate('c', $priorAt),
                'dateOnly' => $dateOnly,
                'calendar' => $calendar,
                'eventAt' => $eventAt,
                'assessmentId' => $entry['id'],
                'subject' => $entry['subject'],
                'assessment' => $entry['assessment'],
                'before' => $before,
                'after' => $after,
                'message' => $message,
                'source' => 'bars-gradebook',
                'confidence' => $confidence,
                'factor' => $factor,
                'context' => $context,
            ];
        };
        $weekAssessments = [];
        $courseResults = [];
        foreach ($current as $entry) {
            if ($entry['kind'] === 'assessment' && $entry['week'] !== null) {
                $weekAssessments[self::key([$entry['course'], $entry['week']])][] = $entry;
            }
            if (in_array($entry['kind'], ['exam', 'final'], true)) {
                $courseResults[$entry['course']][$entry['kind']] = $entry;
            }
        }
        foreach ($current as $id => $entry) {
            $prior = $old[$id] ?? null;
            $label = $entry['subject'] . ' — «' . $entry['assessment'] . '»';
            $score = $entry['score'];
            $before = $prior['score'] ?? null;
            $retake = $score !== null && $entry['previousScore'] !== null;
            $date = $entry['markedDate'];
            $markedAt = self::instant($entry['markedTime']);
            $exact = $markedAt !== null && $markedAt <= $observed->getTimestamp() && (!$prior || $priorAt === null || $markedAt > $priorAt);
            if ($exact) {
                $date = self::moscowDay($markedAt);
            } elseif (
                $date !== null
                && ($date > $today || $priorDay !== null && $date <= $priorDay && $prior !== null)
            ) {
                $date = null;
            }
            $eventAt = $exact ? gmdate('c', $markedAt) : null;
            if (
                $score !== null
                && ($prior === null || $score !== $before || $retake && ($prior['previousScore'] ?? null) !== $entry['previousScore'])
            ) {
                $oldScore = $entry['previousScore'];
                $factor = $entry['included'] !== false;
                if (
                    $retake
                    && ($before === null || $oldScore === $before || ($prior['previousScore'] ?? null) !== $oldScore)
                    && ($prior !== null || $old || $date !== null)
                ) {
                    $emit(
                        'retake',
                        $entry,
                        $label . ': БАРС отметил пересдачу (' . $oldScore . ' → ' . $score . ').',
                        $oldScore,
                        $score,
                        $date,
                        factor: $factor,
                        eventAt: $eventAt
                    );
                } elseif ($before !== null && $before !== $score) {
                    $emit(
                        'grade_changed',
                        $entry,
                        $label . ': оценка изменена с ' . $before . ' на ' . $score . '.',
                        $before,
                        $score,
                        $date,
                        factor: $factor,
                        eventAt: $eventAt
                    );
                } elseif ($prior !== null && ($prior['ungraded'] ?? null) === true) {
                    $emit(
                        'grade_added',
                        $entry,
                        $label . ': появилась оценка ' . $score . '.',
                        null,
                        $score,
                        $date,
                        factor: $factor,
                        eventAt: $eventAt
                    );
                } elseif ($date !== null || $old) {
                    $emit(
                        'grade_recorded',
                        $entry,
                        $label . ': в БАРС указана оценка ' . $score . '.',
                        null,
                        $score,
                        $date,
                        factor: $factor,
                        eventAt: $eventAt
                    );
                }
            } elseif ($score === null && $before !== null && $entry['ungraded']) {
                $emit(
                    'grade_removed',
                    $entry,
                    $label . ': в новом снимке оценка отсутствует.',
                    $before,
                    factor: $entry['included'] !== false
                );
            } elseif (!$prior && $old) {
                $emit('assessment_added', $entry, $label . ': появилась строка в ведомости.');
            }
            foreach (
                [
                    'weight' => ['weight_changed', 'изменился вес'],
                    'maximum' => ['maximum_changed', 'изменился максимальный балл'],
                    'deadline' => ['deadline_changed', 'изменился срок КМ'],
                    'courseDue' => ['course_deadline_changed', 'изменился срок сдачи по предмету'],
                    'weekStart' => ['week_start_changed', 'изменилась дата начала контрольной недели'],
                    'weekEnd' => ['week_end_changed', 'изменилась дата окончания контрольной недели'],
                ] as $field => [$type, $description]
            ) {
                if (!$prior || !array_key_exists($field, $prior) || $entry[$field] === $prior[$field]) {
                    continue;
                }
                if (
                    $field === 'courseDue'
                    && isset($courseResults[$entry['course']]['final'])
                    && $entry['kind'] !== 'final'
                ) {
                    continue;
                }
                $endpoints = ($prior[$field] ?? 'не указан') . ' → ' . ($entry[$field] ?? 'не указан');
                $emit(
                    $type,
                    $entry,
                    $label . ': ' . $description . ' (' . $endpoints . ').',
                    $prior[$field],
                    $entry[$field],
                    factor: in_array($field, ['weight', 'maximum'], true) && ($entry['included'] !== false || ($prior['included'] ?? null) === true)
                );
            }
            if (
                $prior
                && isset($prior['included'], $entry['included'])
                && $prior['included'] !== $entry['included']
            ) {
                $emit(
                    'rating_inclusion_changed',
                    $entry,
                    $label . ': изменился признак учёта в рейтинге.',
                    factor: true
                );
            }
            $missing = static function (array $target, string $type, string $date, string $description) use ($emit, $old, $priorDay, $today): void {
                $last = $old[$target['id']] ?? null;
                if ($last && ($last['score'] ?? null) !== null && $priorDay !== null && $priorDay <= $date) {
                    return;
                }
                $markedLater = $target['markedDate'] !== null && $target['markedDate'] > $date && $target['score'] !== null;
                if (!$target['ungraded'] && !$markedLater) {
                    return;
                }
                $confirmed = $target['ungraded'] && $last && ($last['ungraded'] ?? null) === true && $priorDay !== null && $priorDay <= $date;
                $message = $description . ' ' . $target['subject'] . ' — «' . $target['assessment'] . '». ';
                $message .= $markedLater ? 'Дата текущей оценки в БАРС — '
                    . self::localMidnight($target['markedDate'])->format('d.m.Y')
                    . '.' : 'При проверке ' . self::localMidnight($today)->format('d.m.Y')
                    . ' оценки в ведомости не было.';
                $emit(
                    $type,
                    $target,
                    $message,
                    date: $date,
                    confidence: $confirmed ? 'observed' : 'inferred',
                    calendar: true,
                    factor: $target['included'] !== false
                );
            };
            if ($entry['kind'] === 'control_week') {
                $related = $weekAssessments[self::key([$entry['course'], $entry['week']])] ?? [];
                $targets = $related ?: [$entry];
                foreach (['weekStart' => 'control_week_started', 'weekEnd' => 'control_week_ended'] as $field => $type) {
                    $day = $entry[$field];
                    if ($day === null) {
                        continue;
                    }
                    $day = $field === 'weekEnd' ? self::nextDay($day) : $day;
                    if ($day > $today) {
                        continue;
                    }
                    if (
                        $priorDay !== null
                        && $day <= $priorDay
                        && !empty($prior[$field])
                        && $prior[$field] !== $entry[$field]
                    ) {
                        continue;
                    }
                    $description = $field === 'weekStart' ? 'Началась контрольная неделя.' : 'Контрольная неделя закончилась.';
                    $emit(
                        $type,
                        $entry,
                        $description . ' ' . $label . '.',
                        date: $day,
                        confidence: 'scheduled',
                        calendar: true
                    );
                    foreach ($targets as $target) {
                        if ($field === 'weekEnd' && $target['deadline'] !== null) {
                            continue;
                        }
                        $missing($target, $type . '_missing', $day, $description);
                    }
                }
            }
            if (
                $entry['deadline'] !== null
                && ($day = self::nextDay($entry['deadline'])) <= $today
                && ($priorDay === null || $day > $priorDay || empty($prior['deadline']) || $prior['deadline'] === $entry['deadline'])
            ) {
                $missing($entry, 'deadline_missing', $day, 'Истёк срок контрольного мероприятия.');
            }
            if (
                $entry['courseDue'] !== null
                && $entry === ($courseResults[$entry['course']]['final'] ?? $courseResults[$entry['course']]['exam'] ?? null)
                && ($day = self::nextDay($entry['courseDue'])) <= $today
            ) {
                $missing($entry, 'course_deadline_missing', $day, 'Истёк срок сдачи по предмету.');
            }
        }
        return $events;
    }
    private static function eventsForPoints(string $user, array $points, string $context): array
    {
        if (!$points) {
            return [];
        }
        $row = DB::one(
            "SELECT observed_state->'$.events' AS events FROM bars_academic_watch WHERE user_id=? AND resource=?",
            [$user, self::RESOURCE]
        );
        $observations = json_decode($row['events'] ?? 'null', true, 32, JSON_THROW_ON_ERROR);
        $events = [];
        foreach (is_array($observations) ? $observations : [] as $event) {
            if (
                is_array($event)
                && is_string($event['key'] ?? null)
                && self::date($event['date'] ?? null) !== null
                && is_string($event['type'] ?? null)
                && BarsStatistics::semesterKey($event['context'] ?? '') === $context
                && $context !== ''
            ) {
                $events[$event['key']] = $event;
            }
        }
        foreach ($points as $point) {
            $stored = $point['explanation_json'];
            foreach (is_array($stored['events'] ?? null) ? $stored['events'] : [] as $event) {
                if (
                    !is_array($event)
                    || ($event['source'] ?? '') === 'notification-history'
                    || self::date($event['date'] ?? null) === null
                    || !is_string($event['type'] ?? null)
                ) {
                    continue;
                }
                $key = is_string($event['key'] ?? null) ? $event['key'] : self::key([$event['type'], $event['date'], $event['message'] ?? '']);
                $events[$key] ??= $event;
            }
        }
        $gradeDays = [];
        foreach ($events as $event) {
            if (in_array($event['type'] ?? null, self::GRADE_EVENTS, true) && isset($event['date'])) {
                $observed = self::instant($event['detectedAt'] ?? null);
                $gradeDays[$observed === null ? $event['date'] : self::moscowDay($observed)] = true;
            }
        }
        $from = self::localMidnight($points[0]['date'])->setTimezone(new DateTimeZone('UTC'))->format('Y-m-d H:i:s');
        $to = end($points)['observed_at'];
        foreach (
            DB::all(
                "SELECT id,type,title,body,created_at FROM notifications WHERE recipient_user_id=?
            AND type IN ('bars_grade','bars_grade_change','bars_retake') AND created_at>=? AND created_at<=?
            ORDER BY created_at LIMIT 1000",
                [$user, $from, $to]
            ) as $notice
        ) {
            $at = self::instant($notice['created_at']);
            if ($at === null) {
                continue;
            }
            $day = self::moscowDay($at);
            if (isset($gradeDays[$day])) {
                continue;
            }
            $events[] = [
                'key' => $notice['id'],
                'type' => $notice['type'],
                'date' => $day,
                'detectedAt' => gmdate('c', $at),
                'message' => trim($notice['title'] . ($notice['body'] ? ' — ' . $notice['body'] : '')),
                'source' => 'notification-history',
                'confidence' => 'observed',
                'factor' => true,
            ];
        }
        return self::assignEvents($points, $events);
    }
    private static function assignEvents(array $points, array $events): array
    {
        $start = self::localMidnight($points[0]['date'])->getTimestamp() - 1;
        $intervals = [];
        foreach ($points as $point) {
            $end = self::instant($point['observed_at']);
            $intervals[] = [$start, $end, $point['date']];
            $start = $end;
        }
        $byPoint = [];
        foreach ($events as $event) {
            if (!isset($event['date'], $event['type']) || self::date($event['date']) === null) {
                continue;
            }
            $calendar = $event['calendar'] ?? in_array($event['type'], ['control_week_started', 'control_week_ended'], true);
            $dated = !empty($event['dateOnly']);
            $day = self::localMidnight($event['date'])->getTimestamp();
            $observed = self::instant($event['detectedAt'] ?? null);
            $lower = self::instant($event['afterAt'] ?? null);
            $exact = self::instant($event['eventAt'] ?? null);
            $at = $calendar || $dated ? $day : $exact ?? $observed ?? $day;
            if ($dated && $lower !== null) {
                $at = max($at, $lower + 1);
            }
            foreach ($intervals as [$from, $to, $dayLabel]) {
                if ($at <= $from || $at > $to) {
                    continue;
                }
                $event['factor'] ??= in_array(
                    $event['type'],
                    [
                        ...self::GRADE_EVENTS,
                        'maximum_changed',
                        'weight_changed',
                        'rating_inclusion_changed',
                    ],
                    true
                );
                if (
                    $dated && in_array($event['date'], [self::moscowDay($from), $dayLabel], true)
                    || !$calendar && !$dated && $exact === null && $observed !== null && ($lower === null || $lower < $from)
                ) {
                    $event['timingUncertain'] = true;
                }
                $byPoint[$dayLabel][] = $event;
                break;
            }
        }
        foreach ($byPoint as &$entries) {
            usort(
                $entries,
                static fn(array $a, array $b): int => [$a['date'], $a['detectedAt'] ?? ''] <=> [$b['date'], $b['detectedAt'] ?? '']
            );
        }
        unset($entries);
        return $byPoint;
    }
    public static function explain(string $date, float $value, ?float $previous, array $events): array
    {
        $delta = $previous === null ? null : round($value - $previous, 6);
        $changed = $delta !== null && $delta != 0.0;
        $summary = match (true) {
            $delta === null => 'Предыдущего сохранённого значения для сравнения нет.',
            !$changed => 'Рейтинг не изменился.',
            default => 'Рейтинг ' . ($delta > 0 ? 'повысился' : 'снизился') . ' на '
                . rtrim(rtrim(number_format(abs($delta), 6, ',', ' '), '0'), ',')
                . ' балла.',
        };
        $factors = $changed ? array_values(array_filter(array_column(array_filter($events, static fn(array $event): bool => !empty($event['factor'])), 'key'))) : [];
        return [
            'date' => $date,
            'previousValue' => $previous,
            'value' => $value,
            'delta' => $delta,
            'events' => $events,
            'factors' => $factors,
            'subjects' => array_values(array_unique(array_filter(array_column($events, 'subject')))),
            'assessments' => array_values(array_unique(array_filter(array_column($events, 'assessment')))),
            'contribution' => null,
            'confidence' => $changed ? $factors ? 'probable' : 'unknown' : ($events ? 'observed' : 'limited'),
            'summary' => $summary,
            'missingHistory' => !$events,
        ];
    }
    private static function label(mixed $value): string
    {
        return is_string($value) && mb_check_encoding($value, 'UTF-8') ? trim($value) : '';
    }
    private static function number(mixed $value, bool $percent = false): ?string
    {
        if (!is_scalar($value)) {
            return null;
        }
        $value = str_replace(',', '.', trim((string) $value));
        if (!preg_match($percent ? '/^(-?\d+(?:\.\d+)?)\s*(%?)$/D' : '/^(-?\d+(?:\.\d+)?)$/D', $value, $match)) {
            return null;
        }
        $number = str_contains($match[1], '.') ? rtrim(rtrim($match[1], '0'), '.') : $match[1];
        return $number . ($match[2] ?? '');
    }
    private static function date(mixed $value): ?string
    {
        if (!is_string($value) || !preg_match('/^\d{4}-\d{2}-\d{2}$/D', $value)) {
            return null;
        }
        $date = DateTimeImmutable::createFromFormat('!Y-m-d', $value);
        return $date && $date->format('Y-m-d') === $value ? $value : null;
    }
    private static function key(array $parts): string
    {
        return hash('sha256', json_encode($parts, JSON_THROW_ON_ERROR | JSON_UNESCAPED_UNICODE));
    }
    private static function localMidnight(string $day): DateTimeImmutable
    {
        return new DateTimeImmutable($day . ' 00:00:00', new DateTimeZone(self::MOSCOW));
    }
    private static function nextDay(string $day): string
    {
        return self::localMidnight($day)->modify('+1 day')->format('Y-m-d');
    }
    private static function moscowDay(int $at): string
    {
        return (new DateTimeImmutable('@' . $at))->setTimezone(new DateTimeZone(self::MOSCOW))->format('Y-m-d');
    }
    private static function instant(mixed $value): ?int
    {
        if (!is_string($value) || $value === '') {
            return null;
        }
        try {
            return (new DateTimeImmutable($value, new DateTimeZone('UTC')))->getTimestamp();
        } catch (\Exception) {
            return null;
        }
    }
}
