<?php
declare(strict_types=1);
namespace StudPulse\Bars;
use StudPulse\Config;
use StudPulse\Database\DB;
use StudPulse\Domain\{Notices, Preferences};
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
                . ' OR ' . $enabled('controlReminders', "'true'")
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
                "SELECT u.id,u.external_subject,u.provider,u.display_name,u.app_role,u.university_verified_at,u.status,u.created_at,
                    resources.resource,p.preferences->'$.notifications' AS notifications $due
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
                $notifications = self::settings($candidate['notifications']);
                unset($candidate['resource'], $candidate['notifications']);
                $actor->user = $candidate;
                ++$report['attempted'];
                if ($this->checkResource($actor, $resource, $notifications, $deadline)) {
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
            // Лимит может затрагивать все разделы подключения БАРС.
            $values = [];
            $parameters = [];
            foreach (['grades', 'attendance', 'schedule', ...array_keys(self::SECTIONS)] as $sibling) {
                $values[] = '(?,?,TIMESTAMPADD(MINUTE,?,UTC_TIMESTAMP(6)))';
                array_push($parameters, $user, $sibling, $minutes);
            }
            DB::run(
                'INSERT INTO bars_academic_watch(user_id,resource,next_check_at) VALUES ' . implode(',', $values)
                    . ' AS incoming ON DUPLICATE KEY UPDATE next_check_at=GREATEST(bars_academic_watch.next_check_at,incoming.next_check_at)',
                $parameters
            );
        } else {
            $this->scheduleNext($user, $resource, $minutes);
        }
    }
    public function check(Auth $actor): array
    {
        $user = $actor->user['id'];
        if (Config::get('BARS_PROVIDER_MODE') !== 'official') {
            return ['checked' => 0, 'unavailable' => 0];
        }
        $row = DB::one("SELECT preferences->'$.notifications' AS notifications FROM user_preferences WHERE user_id=?", [$user]);
        $settings = self::settings($row['notifications'] ?? null);
        if (!self::enabled($settings)) {
            return ['checked' => 0, 'unavailable' => 0];
        }
        $checked = 0;
        foreach (['grades', 'attendance'] as $resource) {
            if ($this->checkResource($actor, $resource, settings: $settings)) {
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
    private function checkResource(Auth $actor, string $resource, array $settings, ?float $deadline = null): bool
    {
        $user = $actor->user['id'];
        if ($resource === 'schedule') {
            return $this->checkSchedule($actor, $deadline);
        }
        if (isset(self::SECTIONS[$resource])) {
            return $this->checkSection($actor, $resource, $settings, $deadline);
        }
        $this->scheduleNext($user, $resource, 15);
        if ($resource === 'attendance' && !$settings['absences']) {
            return false;
        }
        $notify = $resource !== 'grades' || $settings['newGrades'] || $settings['retakes'] || $settings['gradeChanges'];
        if (!$notify && $deadline !== null && !$settings['controlReminders']) {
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
        $this->updateObservation(
            $user,
            $resource,
            function (?array $previous, array $preferences) use ($user, $resource, $snapshot): ?array {
                if (!self::enabled($preferences)) {
                    return null;
                }
                if (($previous['context'] ?? null) === $snapshot['context']) {
                    $this->notify($user, $resource, $previous['values'], $snapshot['entries'], $preferences);
                }
                return [
                    'context' => $snapshot['context'],
                    'values' => array_map(
                        static fn(array $entry): int|float|string => $entry['value'],
                        $snapshot['entries']
                    ),
                ];
            }
        );
        return true;
    }
    private function updateObservation(string $user, string $resource, callable $update): void
    {
        DB::transaction(static function () use ($user, $resource, $update): void {
            $row = DB::one(
                "SELECT w.observed_state,(SELECT p.preferences->'$.notifications' FROM user_preferences p WHERE p.user_id=w.user_id) AS notifications
                 FROM bars_academic_watch w WHERE w.user_id=? AND w.resource=? FOR UPDATE",
                [$user, $resource]
            );
            if ($row === null) {
                return;
            }
            $previous = json_decode($row['observed_state'] ?? 'null', true, 32, JSON_THROW_ON_ERROR);
            // Внешний запрос мог занять несколько секунд. Перечитываем настройки вместе со снимком.
            $next = $update(is_array($previous) ? $previous : null, self::settings($row['notifications']));
            if ($next !== null && (!in_array($resource, ['grades', 'schedule'], true) || $next != $previous)) {
                DB::run(
                    'UPDATE bars_academic_watch SET observed_state=? WHERE user_id=? AND resource=?',
                    [json_encode($next, JSON_THROW_ON_ERROR), $user, $resource]
                );
            }
        });
    }
    private static function enabled(array $settings): bool
    {
        return $settings['newGrades'] || $settings['retakes'] || $settings['gradeChanges'] || $settings['absences']
            || $settings['controlReminders'];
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
                'kind' => $kind,
                // Номер строки нужен старому календарю, но не является номером КМ.
                'kmNumber' => empty($item['control_event']['from_ordinal']) ? ($item['control_event']['number'] ?? null) : null,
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
    private static function gradeTitle(array $entry): string
    {
        $value = $entry['value'];
        $numeric = is_numeric($value);
        if ($entry['kind'] === 'final') {
            return $numeric ? 'Итоговая оценка ' . $value : 'Итог · ' . $value;
        }
        $mark = $numeric ? 'Оценка ' . $value : $value;
        if ($entry['kind'] === 'exam') {
            return 'ПА · ' . $mark;
        }
        $number = RatingHistory::controlNumber($entry);
        $label = $number === null ? trim($entry['assessment']) : 'КМ ' . $number;
        // Web Push ограничивает заголовок 90 символами. Оценку оставляем целиком.
        $limit = 90 - mb_strlen($mark) - 3;
        if (mb_strlen($label) > $limit) {
            $label = rtrim(mb_substr($label, 0, $limit - 1)) . '…';
        }
        return ($label === '' ? 'КМ' : $label) . ' · ' . $mark;
    }
    private function notify(string $user, string $resource, array $previous, array $entries, array $preferences): void
    {
        $notices = [];
        $grades = $resource === 'grades';
        foreach ($entries as $key => $entry) {
            $old = $previous[$key] ?? null;
            $value = $entry['value'];
            if ($grades) {
                if ($old !== null && $old !== $value) {
                    $old = \StudPulse\Domain\GroupRatingGrades::marks($old)[0];
                }
                if ($old === $value) {
                    continue;
                }
                $retake = $old !== null && $entry['oldRetake'] === $old;
                $setting = $retake ? 'retakes' : ($old === null ? 'newGrades' : 'gradeChanges');
                if (!($preferences[$setting] ?? true)) {
                    continue;
                }
                $title = self::gradeTitle($entry);
                $body = $entry['subject'];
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
            $notices[] = [
                'type' => $grades ? ($retake ? 'bars_retake' : ($old === null ? 'bars_grade' : 'bars_grade_change')) : 'bars_absence',
                'title' => $title, 'body' => $body, 'target' => $resource, 'key' => 'bars:' . DB::id(),
            ];
        }
        Notices::enqueueMany($user, $notices);
    }
    private static function settings(?string $notifications): array
    {
        $stored = json_decode($notifications ?? '{}', true, 32, JSON_THROW_ON_ERROR);
        return Preferences::notificationSettings(is_array($stored) ? $stored : []);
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
        $context = $result->details['group'];
        $observations = $result->details['dayObservedAt'] ?? [];
        $this->updateObservation(
            $user,
            'schedule',
            function (?array $previous, array $preferences) use ($user, $days, $context, $observations): ?array {
                $sameGroup = BarsGroupCode::key($previous['group'] ?? '') === BarsGroupCode::key($context);
                if ($sameGroup && array_key_first($previous['days'] ?? []) > array_key_first($days)) {
                    return null;
                }
                if ($sameGroup) {
                    // Блокировка строки защищает запись, но запрос к РУЗ уже мог устареть.
                    foreach ($observations as $date => $observedAt) {
                        if (isset($previous['days'][$date]) && ($previous['dayObservedAt'][$date] ?? '') > $observedAt) {
                            $days[$date] = $previous['days'][$date];
                            $observations[$date] = $previous['dayObservedAt'][$date];
                        }
                    }
                }
                if ($sameGroup && ($preferences['scheduleChanges'] ?? true)) {
                    $notices = [];
                    foreach ($days as $day => $hash) {
                        $old = $previous['days'][$day] ?? null;
                        if ($old === null || $old === $hash) {
                            continue;
                        }
                        $notices[] = [
                            'type' => 'schedule_change', 'title' => 'Расписание изменилось',
                            'body' => (new \DateTimeImmutable($day))->format('d.m.Y'), 'target' => 'schedule',
                            'key' => 'schedule:' . hash('sha256', $context . '|' . $day . '|' . $old . '|' . $hash),
                        ];
                    }
                    Notices::enqueueMany($user, $notices);
                }
                return ['group' => $context, 'days' => $days, 'dayObservedAt' => $observations];
            }
        );
        return true;
    }
    private function checkSection(Auth $actor, string $resource, array $settings, ?float $deadline): bool
    {
        $user = $actor->user['id'];
        [$section, $type, $title, $preference] = self::SECTIONS[$resource];
        $this->scheduleNext($user, $resource, 60);
        if (!($settings[$preference] ?? true)) {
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
        $this->updateObservation(
            $user,
            $resource,
            function (?array $previous, array $preferences) use ($user, $resource, $values, $type, $title, $section, $preference): array {
                if ($previous !== null && ($preferences[$preference] ?? true)) {
                    $notices = [];
                    foreach ($values as $key => $value) {
                        if (isset($previous[$key]) && $previous[$key] === $value) {
                            continue;
                        }
                        $dedupe = 'bars:' . $resource . ':' . ($resource === 'status' ? DB::id() : $key);
                        $notices[] = ['type' => $type, 'title' => $title, 'body' => $value, 'target' => $section, 'key' => $dedupe];
                    }
                    Notices::enqueueMany($user, $notices);
                }
                return $resource === 'status' ? $values : array_slice($values + ($previous ?? []), 0, 1000, true);
            }
        );
        return true;
    }
}
