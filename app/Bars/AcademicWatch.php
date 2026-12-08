<?php

declare(strict_types=1);

namespace StudPulse\Bars;

use StudPulse\Config;
use StudPulse\Database\DB;
use StudPulse\Http\{ApiError, Request};
use StudPulse\Security\Auth;

/**
 * Фоновая сверка учебных данных БАРС и расписания РУЗ. Уведомления строятся по изменениям относительно
 * предыдущих наблюдений.
 */
final class AcademicWatch
{
    private const TASK_SECONDS = 8;
    private const SECTIONS = [
        'thanks' => ['thanks', 'bars_thanks', 'Благодарность в БАРС', 'barsThanks'],
        'orders' => ['orders', 'bars_order', 'Приказ в БАРС', 'barsOrders'],
        'discipline' => [
            'rating-discipline',
            'bars_discipline',
            'Дисциплинарная запись в БАРС',
            'barsDiscipline',
        ],
        'events' => ['events', 'bars_event', 'Событие в БАРС', 'barsEvents'],
        'attestations' => ['attestations', 'bars_assessment', 'Результаты аттестации', 'assessments'],
        'scholarships' => ['scholarships', 'bars_other', 'Стипендии в БАРС', 'barsOther'],
        'status' => ['profile', 'bars_status', 'Изменился статус обучения', 'barsStatus'],
    ];
    private bool $rateLimited = false;

    /**
     * Обходит доступные подключения, для которых назначена очередная проверка, в пределах лимита прохода.
     */
    public function poll(): array
    {
        $report = ['checked' => 0, 'attempted' => 0, 'remaining' => 0, 'oldestMinutes' => 0];
        if (Config::get('BARS_PROVIDER_MODE') !== 'official') {
            return $report;
        }

        $deadline = microtime(true) + 25;
        $this->rateLimited = false;
        $settings = "IF(COALESCE(p.preferences->>'$.notifications.academicUpdates','true')='false','false','true')";
        $enabled = static fn(string $name, string $fallback): string => "COALESCE(p.preferences->>'$.notifications.$name',$fallback)='true'";
        $rules = [
            'grades' => '('
                . implode(
                    ' OR ',
                    array_map(
                        static fn(string $name): string => $enabled($name, $settings),
                        ['newGrades', 'retakes', 'gradeChanges']
                    )
                )
                . ')',
            'attendance' => $enabled('absences', $settings),
            'schedule' => $enabled('scheduleChanges', "'true'"),
        ];
        foreach (self::SECTIONS as $resource => $section) {
            $rules[$resource] = $enabled($section[3], $settings);
        }

        $resources = "SELECT '" . implode("' AS resource UNION ALL SELECT '", array_keys($rules)) . "'";
        $preferences = [];
        foreach ($rules as $name => $rule) {
            $preferences[] = "(resources.resource='$name' AND $rule)";
        }

        $due = "FROM users u LEFT JOIN user_preferences p ON p.user_id=u.id
            JOIN provider_connections c ON c.user_id=u.id AND c.provider='bars' AND c.connection_status='connected'
            JOIN provider_credentials s ON s.connection_id=c.id AND s.expires_at>UTC_TIMESTAMP(6)
            CROSS JOIN ($resources) resources
            LEFT JOIN bars_academic_watch w ON w.user_id=u.id AND w.resource=resources.resource
            WHERE u.status='active' AND ("
            . implode(' OR ', $preferences)
            . ")
            AND (w.next_check_at IS NULL OR w.next_check_at<=UTC_TIMESTAMP(6))";
        $since = 'COALESCE(w.next_check_at,c.last_verified_at,u.created_at)';
        while (!$this->rateLimited && $report['attempted'] < 24 && microtime(true) + self::TASK_SECONDS <= $deadline) {
            $candidates = DB::all(
                "SELECT u.*,resources.resource $due
                ORDER BY CASE WHEN resources.resource IN ('grades','attendance')
                    THEN DATE_SUB($since,INTERVAL 5 MINUTE) ELSE $since END,u.id,resources.resource LIMIT 8"
            );
            if (!$candidates) {
                break;
            }
            foreach ($candidates as $candidate) {
                if (
                    $this->rateLimited
                    || $report['attempted'] >= 24
                    || microtime(true) + self::TASK_SECONDS > $deadline
                ) {
                    break;
                }
                $actor = new Auth(new Request(), false);
                $resource = $candidate['resource'];
                unset($candidate['resource']);
                $actor->user = $candidate;
                ++$report['attempted'];
                if ($this->checkResource($actor, $resource, $deadline)) {
                    ++$report['checked'];
                }
            }
        }
        $queue = DB::one(
            "SELECT COUNT(*) AS remaining,
            TIMESTAMPDIFF(MINUTE,MIN($since),UTC_TIMESTAMP(6)) AS oldestMinutes $due"
        );
        $report['remaining'] = (int) $queue['remaining'];
        $report['oldestMinutes'] = max(0, (int) $queue['oldestMinutes']);

        return $report;
    }

    private function retry(string $user, string $resource, ?ApiError $error = null, int $retryAfter = 0): void
    {
        if ($error && $error->status < 500 && $error->status !== 429) {
            return;
        }

        $retryAfter = max($retryAfter, (int) ($error?->details['retryAfter'] ?? 0));
        $minutes = max(30, (int) ceil($retryAfter / 60));
        if ($error?->status === 429 || $retryAfter > 0) {
            $this->rateLimited = true;
            // A rate limit may cover every endpoint of this BARS session.
            foreach (['grades', 'attendance', 'schedule', ...array_keys(self::SECTIONS)] as $sibling) {
                DB::run(
                    "INSERT INTO bars_academic_watch(user_id,resource,next_check_at)
                    VALUES(?,?,TIMESTAMPADD(MINUTE,?,UTC_TIMESTAMP(6))) AS incoming
                    ON DUPLICATE KEY UPDATE next_check_at=GREATEST(bars_academic_watch.next_check_at,incoming.next_check_at)",
                    [$user, $sibling, $minutes]
                );
            }
        } else {
            $this->scheduleNext($user, $resource, $minutes);
        }
    }

    public function check(Auth $actor): array
    {
        $user = $actor->user['id'];
        if (Config::get('BARS_PROVIDER_MODE') !== 'official' || !$this->enabled($user)) {
            return ['checked' => 0, 'unavailable' => 0];
        }

        $checked = 0;
        foreach (['grades', 'attendance'] as $resource) {
            if ($this->checkResource($actor, $resource)) {
                $checked++;
            }
        }

        return ['checked' => $checked, 'unavailable' => 2 - $checked];
    }

    private function scheduleNext(string $user, string $resource, int $minutes): void
    {
        DB::run(
            "INSERT INTO bars_academic_watch(user_id,resource,next_check_at)
            VALUES(?,?,TIMESTAMPADD(MINUTE,?,UTC_TIMESTAMP(6))) AS incoming
            ON DUPLICATE KEY UPDATE next_check_at=incoming.next_check_at",
            [$user, $resource, $minutes]
        );
    }

    /**
     * Сверяет выбранный источник с предыдущим состоянием и записывает новое наблюдение. Интервал следующей
     * проверки учитывает результат обращения.
     */
    private function checkResource(Auth $actor, string $resource, ?float $deadline = null): bool
    {
        $user = $actor->user['id'];
        if ($resource === 'schedule') {
            return $this->checkSchedule($actor, $deadline);
        }
        if (isset(self::SECTIONS[$resource])) {
            return $this->checkSection($actor, $resource, $deadline);
        }

        $this->scheduleNext($user, $resource, 15);
        $settings = $this->preferences($user);
        if ($resource === 'attendance' && !$settings['absences']) {
            return false;
        }

        $notify = $resource !== 'grades' || $settings['newGrades'] || $settings['retakes'] || $settings['gradeChanges'];
        if (!$notify && $deadline !== null) {
            return false;
        }

        $bars = new BarsOfficialAdapter($actor, min(microtime(true) + self::TASK_SECONDS, $deadline ?? INF));

        try {
            $result = $resource === 'grades' ? $bars->getGradesAndAssessments('') : $bars->getAttendance('');
        } catch (ApiError $error) {
            if ($deadline !== null) {
                $this->retry($user, $resource, $error);
            }
            return false;
        }

        if (!$result->observedAt || !empty($result->details['stale'])) {
            if ($deadline !== null) {
                $this->retry($user, $resource, retryAfter: (int) ($result->details['retryAfter'] ?? 0));
            }
            return false;
        }
        if (!$notify) {
            return true;
        }

        $snapshot = $resource === 'grades' ? $this->grades($result) : $this->attendance($result);
        if ($snapshot === null) {
            return false;
        }

        DB::transaction(
            function () use ($user, $resource, $snapshot): void {
                if (!$this->enabled($user)) {
                    return;
                }

                $row = DB::one(
                    'SELECT observed_state FROM bars_academic_watch WHERE user_id=? AND resource=? FOR UPDATE',
                    [$user, $resource]
                );
                if (!$row) {
                    return;
                }

                $previous = $row['observed_state'] === null ? null : json_decode($row['observed_state'], true, 32, JSON_THROW_ON_ERROR);
                $values = array_map(
                    static fn(array $entry): int|float|string => $entry['value'],
                    $snapshot['entries']
                );
                if ($previous !== null && $previous['context'] === $snapshot['context']) {
                    $this->notify($user, $resource, $previous['values'], $snapshot['entries']);
                }
                DB::run(
                    'UPDATE bars_academic_watch SET observed_state=? WHERE user_id=? AND resource=?',
                    [
                        json_encode(
                            ['context' => $snapshot['context'], 'values' => $values],
                            JSON_THROW_ON_ERROR
                        ),
                        $user,
                        $resource,
                    ]
                );
            }
        );

        return true;
    }

    private function enabled(string $user): bool
    {
        $settings = $this->preferences($user);

        return $settings['newGrades'] || $settings['retakes'] || $settings['gradeChanges'] || $settings['absences'];
    }

    private function grades(ProviderResult $result): ?array
    {
        if (empty($result->details['subjects'])) {
            return null;
        }

        $entries = [];
        foreach ($result->items as $item) {
            if (!is_array($item)) {
                continue;
            }
            $kind = $item['kind'] ?? '';
            if (!in_array($kind, ['assessment', 'exam', 'final'], true)) {
                continue;
            }
            $subject = $item['subject_title'] ?? null;
            $assessment = $item['assessment_title'] ?? null;
            if (!is_string($subject) || !is_string($assessment)) {
                continue;
            }
            $week = $item['week'] ?? '';
            [$current, $priorRetake] = \StudPulse\Domain\GroupRatingGrades::itemMarks($item);
            if ($current === null) {
                continue;
            }
            $key = hash(
                'sha256',
                implode(
                    '|',
                    [
                        $subject,
                        $kind,
                        $assessment,
                        is_int($week) || is_string($week) ? $week : '',
                    ]
                )
            );
            $entries[$key] = [
                'value' => $current,
                'oldRetake' => $priorRetake,
                'subject' => $subject,
                'assessment' => $assessment,
            ];
        }

        return ['context' => $result->details['semester'] ?? '', 'entries' => $entries];
    }

    private function attendance(ProviderResult $result): ?array
    {
        $summary = $result->details['attendance'] ?? BarsStatistics::attendance($result->details['blocks'] ?? []);
        if (!$summary['summaryAvailable']) {
            return null;
        }

        $entries = [];
        foreach ($summary['subjects'] as $item) {
            $entries[hash('sha256', $item['title'])] = ['value' => $item['total'], 'body' => $item['title']];
        }

        return [
            'context' => $summary['summaryFromTotals'] ? 'totals' : 'details',
            'entries' => $entries,
        ];
    }

    private function notify(string $user, string $resource, array $previous, array $entries): void
    {
        $preferences = $this->preferences($user);
        foreach ($entries as $key => $entry) {
            $old = $previous[$key] ?? null;
            $value = $entry['value'];
            $grades = $resource === 'grades';
            if ($grades) {
                $old = $old === null ? null : \StudPulse\Domain\GroupRatingGrades::marks($old)[0];
                if ($old === $value) {
                    continue;
                }
                $retake = $old !== null && $entry['oldRetake'] === $old;
                $setting = $retake ? 'retakes' : ($old === null ? 'newGrades' : 'gradeChanges');
                if (!($preferences[$setting] ?? true)) {
                    continue;
                }
                $title = $retake ? 'Пересдача — ' . $entry['subject'] : ($old === null ? 'Новая оценка' : 'Изменилась оценка');
                $body = ($retake ? '' : $entry['subject'] . ' · ') . $entry['assessment'] . '. '
                    . ($old === null ? 'Оценка ' . $value : 'Оценка изменена с ' . $old . ' на ' . $value)
                    . ' · '
                    . (new \DateTimeImmutable('now', new \DateTimeZone('Europe/Moscow')))->format('d.m.Y H:i');
            } else {
                if (!($preferences['absences'] ?? true)) {
                    continue;
                }
                $delta = $value - (int) $old;
                if ($delta < 1) {
                    continue;
                }
                $title = $delta === 1 ? 'Новый пропуск' : 'Новые пропуски: ' . $delta;
                $body = $entry['body'];
            }
            $id = DB::id();
            DB::run(
                'INSERT INTO notifications(id,recipient_user_id,type,title,body,related_type,dedupe_key) VALUES(?,?,?,?,?,?,?)',
                [
                    $id,
                    $user,
                    $grades ? $retake ? 'bars_retake' : ($old === null ? 'bars_grade' : 'bars_grade_change') : 'bars_absence',
                    mb_substr($title, 0, 180),
                    mb_substr($body, 0, 500),
                    $resource,
                    'bars:' . $id,
                ]
            );
        }
    }

    private function preferences(string $user): array
    {
        $row = DB::one('SELECT preferences FROM user_preferences WHERE user_id=?', [$user]);
        $stored = json_decode($row['preferences'] ?? '{}', true, 32, JSON_THROW_ON_ERROR)['notifications'] ?? [];

        return \StudPulse\Domain\Preferences::notificationSettings($stored);
    }

    /**
     * Сравнивает полученное расписание РУЗ с сохранённым состоянием для определения событий, о которых
     * следует сообщить.
     */
    private function checkSchedule(Auth $actor, ?float $deadline): bool
    {
        $user = $actor->user['id'];
        $this->scheduleNext($user, 'schedule', 60);
        $start = new \DateTimeImmutable('today', new \DateTimeZone('Europe/Moscow'));
        $utc = new \DateTimeZone('UTC');
        $from = $start->setTimezone($utc)->format('Y-m-d H:i:s');
        $to = $start->modify('+7 days')->setTimezone($utc)->format('Y-m-d H:i:s');

        try {
            $provider = new BarsOfficialAdapter($actor, min($deadline ?? INF, microtime(true) + self::TASK_SECONDS));
            $result = $provider->getMySchedule($from, $to);
        } catch (ApiError $error) {
            $this->retry($user, 'schedule', $error);

            return false;
        }

        if (!$result->observedAt || !empty($result->details['stale'])) {
            if (!empty($result->details['retryAfter'])) {
                $this->retry($user, 'schedule', retryAfter: (int) $result->details['retryAfter']);
            }
            return false;
        }
        $days = [];
        for ($offset = 0; $offset < 7; $offset++) {
            $days[$start->modify("+$offset days")->format('Y-m-d')] = [];
        }
        foreach ($result->items as $item) {
            $day = (new \DateTimeImmutable($item['start_at'], $utc))->setTimezone($start->getTimezone())->format('Y-m-d');
            if (isset($days[$day])) {
                $days[$day][] = array_intersect_key(
                    $item,
                    array_flip(
                        [
                            'start_at',
                            'end_at',
                            'subject_title',
                            'class_type',
                            'teacher_name',
                            'official_room_code',
                            'status',
                        ]
                    )
                );
            }
        }
        foreach ($days as &$items) {
            usort(
                $items,
                static fn(array $a, array $b): int => strcmp(json_encode($a, JSON_THROW_ON_ERROR), json_encode($b, JSON_THROW_ON_ERROR))
            );
            $items = hash('sha256', json_encode($items, JSON_THROW_ON_ERROR));
        }

        unset($items);
        $context = $provider->scheduleGroup();
        DB::transaction(
            function () use ($user, $days, $context): void {
                $row = DB::one(
                    "SELECT observed_state FROM bars_academic_watch WHERE user_id=? AND resource='schedule' FOR UPDATE",
                    [$user]
                );
                if (!$row) {
                    return;
                }

                $previous = json_decode($row['observed_state'] ?? 'null', true, 32, JSON_THROW_ON_ERROR);
                if (
                    ($previous['group'] ?? null) === $context
                    && ($this->preferences($user)['scheduleChanges'] ?? true)
                ) {
                    foreach ($days as $day => $hash) {
                        $old = $previous['days'][$day] ?? null;
                        if ($old === null || $old === $hash) {
                            continue;
                        }
                        DB::run(
                            'INSERT IGNORE INTO notifications(id,recipient_user_id,type,title,body,related_type,dedupe_key) VALUES(?,?,?,?,?,?,?)',
                            [
                                DB::id(),
                                $user,
                                'schedule_change',
                                'Расписание изменилось',
                                (new \DateTimeImmutable($day))->format('d.m.Y'),
                                'schedule',
                                'schedule:' . hash('sha256', $context . '|' . $day . '|' . $old . '|' . $hash),
                            ]
                        );
                    }
                }
                DB::run(
                    "UPDATE bars_academic_watch SET observed_state=? WHERE user_id=? AND resource='schedule'",
                    [
                        json_encode(['group' => $context, 'days' => $days], JSON_THROW_ON_ERROR),
                        $user,
                    ]
                );
            }
        );

        return true;
    }

    private function checkSection(Auth $actor, string $resource, ?float $deadline): bool
    {
        $user = $actor->user['id'];
        [$section, $type, $title, $preference] = self::SECTIONS[$resource];
        $this->scheduleNext($user, $resource, 60);
        if (!($this->preferences($user)[$preference] ?? true)) {
            return false;
        }

        $adapter = new BarsOfficialAdapter($actor, min($deadline ?? INF, microtime(true) + self::TASK_SECONDS));

        try {
            $result = $resource === 'status' ? $adapter->watchStatus() : $adapter->section($section);
        } catch (ApiError $error) {
            if ($error->errorCode === 'BARS_SECTION_UNAVAILABLE') {
                $this->scheduleNext($user, $resource, 720);
            } else {
                $this->retry($user, $resource, $error);
            }
            return false;
        }

        if (!$result->observedAt || !empty($result->details['stale'])) {
            if (!empty($result->details['retryAfter'])) {
                $this->retry($user, $resource, retryAfter: (int) $result->details['retryAfter']);
            }
            return false;
        }
        $values = [];
        if ($resource === 'status') {
            $status = trim((string) ($result->items[0]['status'] ?? ''));
            if ($status === '') {
                return false;
            }

            $values['status'] = mb_substr($status, 0, 250);
        } else {
            foreach ($result->details['blocks'] ?? [] as $block) {
                if (($block['kind'] ?? '') !== 'table') {
                    continue;
                }
                foreach ($block['rows'] ?? [] as $row) {
                    $cells = array_filter(
                        $row,
                        static fn(array $cell): bool => empty($cell['header']) && trim($cell['text'] ?? '') !== ''
                    );
                    $text = implode(' · ', array_column($cells, 'text'));
                    if (
                        count($cells) < 2
                        || preg_match('/^(?:нет\b|отсутствуют\b|записи не найдены\b)/iu', $text)
                    ) {
                        continue;
                    }
                    $values[hash('sha256', $text)] = mb_substr($text, 0, 400);
                }
            }

            if (!$values) {
                return false;
            }
        }
        DB::transaction(
            function () use ($user, $resource, $values, $type, $title, $section, $preference): void {
                $row = DB::one(
                    'SELECT observed_state FROM bars_academic_watch WHERE user_id=? AND resource=? FOR UPDATE',
                    [$user, $resource]
                );
                if (!$row) {
                    return;
                }

                $previous = json_decode($row['observed_state'] ?? 'null', true, 32, JSON_THROW_ON_ERROR);
                if (is_array($previous) && ($this->preferences($user)[$preference] ?? true)) {
                    foreach ($values as $key => $value) {
                        if (isset($previous[$key]) && $previous[$key] === $value) {
                            continue;
                        }
                        $dedupe = 'bars:' . $resource . ':' . ($resource === 'status' ? DB::id() : $key);
                        DB::run(
                            'INSERT IGNORE INTO notifications(id,recipient_user_id,type,title,body,related_type,dedupe_key) VALUES(?,?,?,?,?,?,?)',
                            [
                                DB::id(),
                                $user,
                                $type,
                                $title,
                                $value,
                                $section,
                                $dedupe,
                            ]
                        );
                    }
                }
                $next = $resource === 'status' ? $values : array_slice($values + ($previous ?? []), 0, 1000, true);
                DB::run(
                    'UPDATE bars_academic_watch SET observed_state=? WHERE user_id=? AND resource=?',
                    [json_encode($next, JSON_THROW_ON_ERROR), $user, $resource]
                );
            }
        );

        return true;
    }
}
