<?php
declare(strict_types=1);
namespace StudPulse\Domain;
use StudPulse\Database\DB;
use StudPulse\Bars\RatingHistory;
use StudPulse\Config;
use StudPulse\Http\ApiError;
use StudPulse\Integrations\{MpeiMailCache, WebPush};
/**
 * Записывает уведомления о событиях приложения и связывает их с отправкой Web Push.
 */
final class Notices
{
    public const PREFERENCES = [
        'ntb_return' => 'reminders',
        'homework' => 'homework',
        'example' => 'homework',
        'homework_example' => 'homework',
        'announcement' => 'announcements',
        'material' => 'materials',
        'reminder' => 'reminders',
        'deadline' => 'reminders',
        'journal' => 'reminders',
        'schedule_change' => 'scheduleChanges',
        'control_reminder' => 'controlReminders',
        'mpei_mail' => 'mail',
        'bars_grade' => 'newGrades',
        'bars_retake' => 'retakes',
        'bars_grade_change' => 'gradeChanges',
        'bars_absence' => 'absences',
        'bars_assessment' => 'assessments',
        'bars_thanks' => 'barsThanks',
        'bars_order' => 'barsOrders',
        'bars_orders' => 'barsOrders',
        'bars_event' => 'barsEvents',
        'bars_events' => 'barsEvents',
        'bars_discipline' => 'barsDiscipline',
        'bars_status' => 'barsStatus',
        'bars_other' => 'barsOther',
    ];
    public const SECTIONS = [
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
    /** Подписи фильтра, доступные в том числе при просмотре истории. */
    public const CATEGORIES = [
        'ntb_return' => 'НТБ МЭИ',
        'homework' => 'Домашние задания', 'deadline' => 'Дедлайны', 'announcement' => 'Объявления',
        'example' => 'Примеры решений', 'journal' => 'Журнал', 'bars_grade' => 'Оценки БАРС',
        'bars_absence' => 'Пропуски БАРС', 'bars_retake' => 'Пересдачи', 'bars_grade_change' => 'Изменения оценок',
        'bars_assessment' => 'Аттестации', 'bars_thanks' => 'Благодарности', 'bars_order' => 'Приказы',
        'bars_discipline' => 'Дисциплина', 'bars_event' => 'События БАРС', 'bars_status' => 'Статус обучения',
        'bars_other' => 'Прочее в БАРС', 'schedule_change' => 'Расписание', 'control_reminder' => 'Контрольные мероприятия',
        'market' => 'СтудМаркет', 'material' => 'Материалы', 'push_test' => 'Проверка доставки', 'mpei_mail' => 'Почта МЭИ',
    ];
    private static function eventKey(string $type, array $identity): string
    {
        return $type . ':' . hash('sha256', json_encode($identity, JSON_THROW_ON_ERROR | JSON_UNESCAPED_UNICODE));
    }
    /** Одна и та же ссылка для ленты и Push. Параметры письма не передаются push-сервису. */
    public static function destination(array $entry): ?array
    {
        $type = $entry['type'];
        $target = $entry['related_type'] ?? '';
        $id = rawurlencode($entry['related_id'] ?? '');
        if ($type === 'ntb_return') {
            return ['/library?tab=mine&book=' . $id, 'Открыть выдачу'];
        }
        $date = $type === 'journal' ? ($entry['journal_date'] ?? $id) : $id;
        $dateQuery = is_string($date) && preg_match('/^\d{4}-\d{2}-\d{2}$/D', $date)
            && checkdate((int) substr($date, 5, 2), (int) substr($date, 8, 2), (int) substr($date, 0, 4))
            ? 'date=' . $date : '';
        if ($type === 'market') {
            return match ($target) {
                'marketReports' => ['/market/admin?tab=reports', 'Открыть жалобы СтудМаркета'],
                'marketAdmin' => ['/market/admin?tab=orders', 'Открыть заказы СтудМаркета'],
                'marketSettings' => ['/market?view=settings', 'Открыть настройки СтудМаркета'],
                default => ['/market?' . match ($target) {
                    'marketOrder' => 'order', 'marketChat' => 'chat', default => 'listing',
                } . '=' . $id, 'Открыть в СтудМаркете'],
            };
        }
        if ($type === 'mpei_mail') {
            return isset($entry['mailQuery'])
                ? ['/mail?' . http_build_query($entry['mailQuery'] + ['notice' => $entry['id']]), 'Открыть письмо']
                : ['/notifications?type=mpei_mail', 'Открыть почту'];
        }
        return match (true) {
            $type === 'material' => ['/materials/' . $id, 'Открыть материал'],
            $target === 'homework' => ['/homework/' . $id, 'Открыть задание'],
            $type === 'journal' => ['/headman?view=past' . ($dateQuery !== '' ? '&' . $dateQuery : ''), 'Открыть журнал'],
            $type === 'announcement' => ['/notifications?type=announcement', 'Объявления'],
            in_array($type, ['bars_grade', 'bars_grade_change', 'bars_retake'], true) => ['/grades', 'Оценки'],
            $type === 'bars_absence' => ['/attendance', 'Пропуски'],
            in_array($type, ['schedule_change', 'control_reminder'], true)
                => ['/schedule' . ($dateQuery !== '' ? '?' . $dateQuery : ''), 'Расписание'],
            str_starts_with($type, 'bars_') && in_array($target, array_column(self::SECTIONS, 0), true)
                => ['/bars?section=' . rawurlencode($target), 'Открыть в кабинете БАРС'],
            default => null,
        };
    }
    public static function journalDateSql(): string
    {
        return "CASE WHEN n.type='journal' THEN (
            SELECT DATE_FORMAT(CONVERT_TZ(d.payload_json->>'$.start_at','+00:00','+03:00'),'%Y-%m-%d')
            FROM headman_class_drafts d WHERE d.id=n.related_id
        ) ELSE NULL END";
    }
    public static function testPush(string $user, string $device, string $operation): void
    {
        self::enqueue($user, 'push_test', 'Проверка уведомлений', 'StudPulse отправляет уведомления на это устройство',
            'pushSubscription', $device, self::eventKey('push-test', [$device, $operation]),
            expiresAt: gmdate('Y-m-d H:i:s', time() + 3600));
    }
    public static function mail(string $user, string $mailbox, int $validity, array $items): int
    {
        if (!$items) {
            return 0;
        }
        $preferences = DB::one("SELECT preferences->>'$.notifications.mail' AS enabled FROM user_preferences WHERE user_id=?", [$user]);
        if (($preferences['enabled'] ?? 'true') !== 'true') {
            return 0;
        }
        $notices = [];
        foreach ($items as $mail) {
            $received = isset($mail['date']) ? strtotime($mail['date']) : false;
            $notices[] = [
                'type' => 'mpei_mail', 'title' => $mail['subject'], 'body' => $mail['from'] ?: 'Отправитель не указан',
                'target' => 'mpei_mail', 'key' => "mpei-mail:$mailbox:$validity:{$mail['uid']}",
                'receivedAt' => $received === false ? null : gmdate('Y-m-d H:i:s', $received),
            ];
        }
        return self::enqueueMany($user, $notices);
    }
    public static function schedule(string $user, string $group, array $previous, array $days): void
    {
        $notices = [];
        foreach ($days as $day => $hash) {
            $old = $previous['days'][$day] ?? null;
            if ($old !== null && $old !== $hash) {
                $notices[] = [
                    'type' => 'schedule_change', 'title' => 'Расписание изменилось',
                    'body' => (new \DateTimeImmutable($day))->format('d.m.Y'), 'target' => 'schedule', 'id' => $day,
                    'key' => self::eventKey('schedule', [$group, $day, $old, $hash, $previous['dayObservedAt'][$day] ?? '']),
                ];
            }
        }
        self::enqueueMany($user, $notices);
    }
    public static function section(string $user, string $resource, array $previous, array $values, string $revision): void
    {
        [$section, $type, $title] = self::SECTIONS[$resource];
        $notices = [];
        foreach ($values as $key => $value) {
            if (($previous[$key] ?? null) === $value) {
                continue;
            }
            $identity = $resource === 'status' ? self::eventKey('status', [$revision, $value]) : $key;
            $notices[] = [
                'type' => $type, 'title' => $title, 'body' => $value, 'target' => $section,
                'key' => 'bars:' . $resource . ':' . $identity,
            ];
        }
        self::enqueueMany($user, $notices);
    }
    public static function control(array $event, string $time, string $room, string $date, string $scope, string $expires): array
    {
        return [
            mb_substr('Завтра КМ-' . $event['number'] . ' · ' . $event['subject'], 0, 180),
            implode(' · ', array_filter([$time, $room])), $date, 'control-week:' . $scope . ':' . $event['id'], $expires,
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
    public static function academic(string $user, string $resource, array $previous, array $entries, array $preferences, string $context, string $revision): void
    {
        $notices = [];
        $grades = $resource === 'grades';
        foreach ($entries as $key => $entry) {
            $old = $previous[$key] ?? $previous[$entry['legacy'] ?? ''] ?? null;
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
                'title' => $title, 'body' => $body, 'target' => $resource, 'key' => self::eventKey($resource, [$context, $key, $old, $value, $revision]),
            ];
        }
        self::enqueueMany($user, $notices);
    }
    public static function order(array $o, ?string $actor, string $event, ?string $recipient, string $id): void
    {
        $title = match ($event) {
            'message' => 'Новое сообщение', 'admin' => 'Сообщение администрации', 'result' => 'Результат передан на проверку',
            'revision' => 'Заказ отправлен на доработку', 'dispute' => 'Открыт спор', 'support' => 'Обращение в поддержку',
            'resolve' => 'Спор рассмотрен', 'review' => 'Новый отзыв', 'assigned' => 'Выбран исполнитель',
            'accept' => 'Исполнитель принял заказ', 'complete' => 'Работа завершена', 'requested' => 'Новый заказ на услугу',
            'proposeTerms' => 'Предложены условия оплаты', 'acceptTerms' => 'Условия оплаты согласованы', 'contact_share' => 'Обновлён доступ к контактам',
            'sent' => 'Заказчик отметил перевод', 'received' => 'Исполнитель подтвердил получение', 'startWork' => 'Работа начата',
            'proposeRefund' => 'Предложен возврат', 'acceptRefund' => 'Согласован возврат', 'refundSent' => 'Исполнитель отметил возврат', 'refundReceived' => 'Заказчик подтвердил возврат',
            'withdrawMark' => 'Отправитель оспорил свою отметку', 'paymentProblem' => 'Открыт спор по расчётам', 'resolvePayment' => 'Спор по расчётам рассмотрен',
            'cancel' => 'Заказ отменён', 'extend', 'agree', 'reject' => 'Изменения срока заказа', default => 'Обновление заказа'
        };
        $target = in_array($event, ['admin', 'message'], true) ? 'marketChat' : 'marketOrder';
        $to = $recipient ? [$recipient] : [$o['customer_user_id'], $o['performer_user_id']];
        $notifyActor = in_array($event, ['assigned', 'dispute', 'complete'], true);
        $recipients = $notifyActor ? $to : array_values(array_filter($to, static fn(?string $user): bool => $user !== $actor));
        if (in_array($event, ['dispute', 'support', 'withdrawMark', 'paymentProblem'], true)) {
            $admins = array_column(DB::all("SELECT user_id FROM market_members WHERE role='admin' AND blocked=0"), 'user_id');
            $recipients = [...$recipients, ...array_diff([...$admins, Config::get('MARKET_OWNER_ID')], $to)];
        }
        self::marketFor($recipients, $title, $target, $o['id'], $id);
    }
    public static function marketDeadlines(): void
    {
        foreach (['customer_user_id', 'performer_user_id'] as $field) {
            DB::run("INSERT IGNORE INTO notifications(id,recipient_user_id,type,title,body,related_type,related_id,dedupe_key)
                SELECT UUID(),$field,'market',IF(due_at<=NOW(),'Срок заказа истёк','До срока заказа меньше трёх часов'),
                'Откройте заказ в СтудМаркете','marketOrder',id,CONCAT('market-due:',id,':',due_at,':',due_at<=NOW())
                FROM market_orders o WHERE status IN ('in_progress','revision') AND due_at<=NOW()+INTERVAL 3 HOUR
                AND NOT EXISTS(SELECT 1 FROM notifications n WHERE n.recipient_user_id=o.$field
                    AND n.dedupe_key=CONCAT('market-due:',o.id,':',o.due_at,':',o.due_at<=NOW()))
                ORDER BY o.due_at,o.id LIMIT 100");
        }
    }
    private static function enqueue(
        string $recipient,
        string $type,
        string $title,
        string $body,
        ?string $target,
        ?string $id,
        string $key,
        ?string $receivedAt = null,
        ?string $expiresAt = null
    ): int {
        return self::enqueueMany($recipient, [compact('type', 'title', 'body', 'target', 'id', 'key', 'receivedAt', 'expiresAt')]);
    }
    /** @param list<array{type:string,title:string,body:string,target:?string,id?:?string,key:string,receivedAt?:?string,expiresAt?:?string}> $notices */
    private static function enqueueMany(string $recipient, array $notices): int
    {
        $inserted = 0;
        foreach (array_chunk($notices, 200) as $batch) {
            $rows = array_map(static fn(array $notice): array => [
                DB::id(), $recipient, $notice['type'], mb_substr($notice['title'], 0, 180), mb_substr($notice['body'], 0, 500),
                $notice['target'], $notice['id'] ?? null, $notice['key'], $notice['receivedAt'] ?? null, $notice['expiresAt'] ?? null,
            ], $batch);
            $inserted += DB::insertRows(
                'INSERT IGNORE INTO notifications(id,recipient_user_id,type,title,body,related_type,related_id,dedupe_key,received_at,expires_at)',
                $rows
            );
        }
        return $inserted;
    }
    public static function group(
        array $membership,
        string $type,
        string $id,
        int|string $revision = 1,
    ): void {
        [$title, $target] = match ($type) {
            'homework' => [$revision === 1 ? 'Новое домашнее задание' : 'Задание обновлено', 'homework'],
            'announcement' => [$revision === 1 ? 'Новое объявление старосты' : 'Объявление старосты обновлено', 'announcement'],
            'example' => ['Добавлен пример выполнения', 'homework'],
        };
        $preference = self::PREFERENCES[$type];
        $key = $type . ':' . $id . ':' . $revision;
        DB::run(
            "INSERT IGNORE INTO notifications(id,recipient_user_id,type,title,body,related_type,related_id,dedupe_key)
             SELECT UUID(),m.user_id,?,?,?,?,?,? FROM group_memberships m
             LEFT JOIN user_preferences p ON p.user_id=m.user_id
             WHERE m.group_id=? AND m.term_id=? AND m.valid_from<=UTC_TIMESTAMP(6) AND m.valid_to>UTC_TIMESTAMP(6)
               AND COALESCE(JSON_UNQUOTE(JSON_EXTRACT(p.preferences,'$.notifications.$preference')),'true')='true'
             GROUP BY m.user_id",
            [
                $type,
                $title,
                'Откройте StudPulse, чтобы посмотреть подробности.',
                $target,
                $id,
                $key,
                $membership['group_id'],
                $membership['term_id'],
            ]
        );
    }
    public static function material(
        string $id,
        string $uploader,
        array $names,
        string $firstFile,
        string $author = '',
        ?string $driveBatch = null
    ): void
    {
        $key = $driveBatch === null ? 'material:' . $firstFile . ':upload' : 'drive-material:' . $driveBatch;
        $permission = Access::materialAudience('mat', 'member.user_id');
        $attachment = count($names) === 1 ? $names[0] : 'Файлов: ' . count($names);
        $description = mb_substr($attachment, 0, 240);
        if ($author !== '') {
            $description .= "\nДобавил: " . mb_substr($author, 0, 120);
        }
        $title = $driveBatch === null ? 'Новый материал в библиотеке' : 'Новые материалы в библиотеке';
        DB::run(
            "INSERT IGNORE INTO notifications(id,recipient_user_id,type,title,body,related_type,related_id,dedupe_key)
        SELECT UUID(),member.user_id,'material',?,
            IF(? IS NULL, LEFT(CONCAT(LEFT(COALESCE(NULLIF(subject.title,''),NULLIF(mat.course_title,''),mat.title),120),' · ',?),500),
                'В библиотеку добавлены новые файлы из Google Drive.'),
            'material',mat.id,?
        FROM materials mat
        JOIN group_memberships member ON member.group_id=mat.group_id AND member.term_id=mat.term_id
        JOIN users recipient ON recipient.id=member.user_id AND recipient.status='active'
        JOIN terms term ON term.id=member.term_id AND term.archived_at IS NULL
            AND UTC_DATE() BETWEEN term.begins_at AND term.ends_at
        JOIN academic_groups academic ON academic.id=member.group_id AND academic.archived_at IS NULL
        LEFT JOIN subjects subject ON subject.id=mat.subject_id
        LEFT JOIN user_preferences p ON p.user_id=member.user_id
        WHERE mat.id=? AND mat.visibility='group' AND mat.deleted_at IS NULL AND member.user_id<>?
          AND member.valid_from<=UTC_TIMESTAMP(6) AND member.valid_to>UTC_TIMESTAMP(6)
          AND COALESCE(p.preferences->>'$.notifications.materials','true')='true' AND $permission",
            [$title, $driveBatch, $description, $key, $id, $uploader]
        );
    }
    public static function materialVisible(string $notice, string $viewer): string
    {
        $audience = Access::materialAudience('mat', $viewer);
        return "($notice.type<>'material' OR EXISTS (
            SELECT 1 FROM materials mat JOIN group_memberships m
                ON m.group_id=mat.group_id AND m.term_id=mat.term_id AND m.user_id=$viewer
            JOIN terms t ON t.id=m.term_id AND t.archived_at IS NULL AND UTC_DATE() BETWEEN t.begins_at AND t.ends_at
            JOIN academic_groups g ON g.id=m.group_id AND g.archived_at IS NULL
            WHERE mat.id=$notice.related_id AND mat.visibility='group' AND mat.deleted_at IS NULL
                AND m.valid_from<=UTC_TIMESTAMP(6) AND m.valid_to>UTC_TIMESTAMP(6) AND $audience
        ))";
    }
    public static function controlVisible(string $notice): string
    {
        return "($notice.type<>'control_reminder' OR (
            $notice.dedupe_key LIKE 'control-week:%' AND EXISTS (
                SELECT 1 FROM group_memberships m
                JOIN terms t ON t.id=m.term_id AND t.archived_at IS NULL
                JOIN academic_groups g ON g.id=m.group_id AND g.archived_at IS NULL
                WHERE m.user_id=$notice.recipient_user_id
                    AND m.group_id=SUBSTRING_INDEX(SUBSTRING_INDEX($notice.dedupe_key,':',2),':',-1)
                    AND m.term_id=SUBSTRING_INDEX(SUBSTRING_INDEX($notice.dedupe_key,':',3),':',-1)
                    AND m.valid_from<=UTC_TIMESTAMP(6) AND m.valid_to>UTC_TIMESTAMP(6)
                    AND m.verified_at<=UTC_TIMESTAMP(6) AND $notice.related_id BETWEEN t.begins_at AND t.ends_at
            )
        ))";
    }
    /** Сверяет завтрашние напоминания после сопоставления занятия для каждого получателя. */
    public static function syncControlReminders(array $recipients, array $notices): int
    {
        $recipients = array_values(array_unique($recipients));
        sort($recipients, SORT_STRING);
        $byRecipient = [];
        foreach ($notices as $notice) {
            $byRecipient[$notice[0]][$notice[4]] = $notice;
        }
        $inserted = 0;
        // Небольшие пакеты ограничивают время блокировки и размер дерева диапазонов MySQL.
        foreach (array_chunk($recipients, 64) as $batch) {
            $parameters = implode(',', array_fill(0, count($batch), '?'));
            $lookups = [];
            foreach ($batch as $user) {
                foreach ($byRecipient[$user] ?? [] as $key => $_) {
                    $prefix = strtr($key, ['!' => '!!', '%' => '!%', '_' => '!_']);
                    $lookups[] = [$user, $key, $prefix . ':%'];
                }
            }
            $inserted += DB::transaction(static function () use ($batch, $parameters, $byRecipient, $lookups): int {
                $select = "SELECT id,recipient_user_id,dedupe_key,title,body,related_id,expires_at,deleted_at
                    FROM notifications WHERE type='control_reminder'";
                $recent = 'DATE_SUB(UTC_TIMESTAMP(6),INTERVAL 1 DAY)';
                $current = DB::all("$select AND recipient_user_id IN ($parameters)
                    AND created_at >= $recent FOR UPDATE", $batch);
                // Каждому получателю соответствуют только его ключи. Два независимых IN дают
                // декартово произведение диапазонов. В старом формате после ключа шло время.
                foreach (array_chunk($lookups, 64) as $part) {
                    $range = "(recipient_user_id=? AND (dedupe_key=? OR dedupe_key LIKE ? ESCAPE '!'))";
                    $ranges = implode(' OR ', array_fill(0, count($part), $range));
                    $older = DB::all("$select AND created_at < $recent AND ($ranges) FOR UPDATE", array_merge(...$part));
                    array_push($current, ...$older);
                }
                // Пока запрашивали историю, запись могла пересечь границу суток.
                $current = array_column($current, null, 'id');
                // Удалённая запись приоритетнее активной, точный ключ приоритетнее старого.
                // Выбираем одну запись за линейный проход без сортировки под блокировкой.
                $winner = [];
                foreach ($current as $index => $row) {
                    $user = $row['recipient_user_id'];
                    $key = implode(':', array_slice(explode(':', $row['dedupe_key'], 5), 0, 4));
                    $current[$index]['base'] = $key;
                    $rank = [$row['deleted_at'] === null, strlen($row['dedupe_key']), $row['id']];
                    if (!isset($winner[$user][$key]) || $rank < $winner[$user][$key]) {
                        $winner[$user][$key] = $rank;
                    }
                }
                $pending = $expired = [];
                $now = gmdate('Y-m-d H:i:s');
                foreach ($current as $row) {
                    // Сохраняем ID и историю доставки прежнего напоминания с временем пары в ключе.
                    $key = $row['base'];
                    $user = $row['recipient_user_id'];
                    $candidate = $byRecipient[$user][$key] ?? null;
                    if ($candidate !== null && $winner[$user][$key][2] === $row['id']) {
                        unset($byRecipient[$user][$key]);
                        if ($row['deleted_at'] !== null) {
                            continue;
                        }
                        if ($row['dedupe_key'] !== $key || $row['title'] !== $candidate[1] || $row['body'] !== $candidate[2]
                            || $row['related_id'] !== $candidate[3] || substr($row['expires_at'] ?? '', 0, 19) !== $candidate[5]) {
                            $pending[] = [$row['id'], ...$candidate];
                        }
                    } elseif ($row['deleted_at'] === null && $row['expires_at'] > $now) {
                        $expired[] = $row['id'];
                    }
                }
                foreach ($batch as $user) {
                    foreach ($byRecipient[$user] ?? [] as $notice) {
                        $pending[] = [null, ...$notice];
                    }
                }
                foreach (array_chunk($expired, 500) as $ids) {
                    DB::run(
                        'UPDATE notifications SET expires_at=UTC_TIMESTAMP(6) WHERE id IN ('
                        . implode(',', array_fill(0, count($ids), '?')) . ')',
                        $ids
                    );
                }
                $affected = 0;
                foreach (array_chunk($pending, 250) as $rows) {
                    $values = implode(',', array_fill(0, count($rows), "(COALESCE(?,UUID()),?,'control_reminder',?,?,'schedule',?,?,?)"));
                    $affected += DB::run(
                        "INSERT INTO notifications(id,recipient_user_id,type,title,body,related_type,related_id,dedupe_key,expires_at)
                        VALUES $values AS incoming ON DUPLICATE KEY UPDATE
                        created_at=IF(notifications.deleted_at IS NOT NULL OR notifications.related_id<=>incoming.related_id,
                            notifications.created_at,UTC_TIMESTAMP(6)),
                        dedupe_key=IF(notifications.deleted_at IS NULL,incoming.dedupe_key,notifications.dedupe_key),
                        title=IF(notifications.deleted_at IS NULL,incoming.title,notifications.title),
                        body=IF(notifications.deleted_at IS NULL,incoming.body,notifications.body),
                        related_id=IF(notifications.deleted_at IS NULL,incoming.related_id,notifications.related_id),
                        expires_at=IF(notifications.deleted_at IS NULL,incoming.expires_at,notifications.expires_at)",
                        array_merge(...$rows)
                    )->rowCount();
                }
                return $affected;
            });
        }
        return $inserted;
    }
    public static function listing(string $owner, string $action, string $id, string $revision): void
    {
        $title = match ($action) {
            'response' => 'Новый отклик на задание',
            'publish' => 'Объявление опубликовано',
            'hide', 'reject' => 'Объявление снято с публикации',
        };
        self::marketFor([$owner], $title, 'marketListing', $id, $action . ':' . $revision);
    }
    public static function marketAccess(string $user, string $action, string $actor, string $operation): void
    {
        $title = $action === 'role' ? 'Изменены права в СтудМаркете' : 'Изменён доступ к СтудМаркету';
        $event = self::eventKey('access', [$actor, $operation, $action]);
        self::marketFor([$user], $title, 'marketSettings', $user, $event);
    }
    public static function reports(string $id, string $kind): void
    {
        $admins = array_column(DB::all("SELECT user_id FROM market_members WHERE role IN ('admin','moderator') AND blocked=0"), 'user_id');
        self::marketFor([...$admins, Config::get('MARKET_OWNER_ID')], 'Несколько жалоб на один объект',
            'marketReports', $id, $kind . ':' . gmdate('Y-m-d'));
    }
    /** @param list<string|null> $recipients */
    private static function marketFor(array $recipients, string $title, string $target, string $id, string $event): void
    {
        $key = 'market:' . $event . ':' . $id;
        foreach (array_chunk(array_unique(array_filter($recipients)), 200) as $batch) {
            $parameters = implode(',', array_fill(0, count($batch), '?'));
            DB::run(
                "INSERT IGNORE INTO notifications(id,recipient_user_id,type,title,body,related_type,related_id,dedupe_key)
                 SELECT UUID(),id,'market',?,'Подробнее в СтудМаркете.',?,?,?
                 FROM users WHERE id IN ($parameters) AND status='active'",
                [$title, $target, $id, $key, ...$batch]
            );
        }
    }
    public static function marketNewTask(string $author, string $id): void
    {
        DB::run(
            "INSERT IGNORE INTO notifications(id,recipient_user_id,type,title,body,related_type,related_id,dedupe_key)
            SELECT UUID(),u.id,'market','Опубликовано новое задание','Открой СтудМаркет, чтобы посмотреть задание.',
                'marketListing',?,CONCAT('market-new:',?)
            FROM users u JOIN user_preferences p ON p.user_id=u.id
            WHERE u.id<>? AND u.status='active' AND u.university_verified_at IS NOT NULL
              AND p.preferences->>'$.notifications.marketNewTasks'='true'",
            [$id, $id, $author]
        );
    }
    public static function dueReminders(?string $user = null): int
    {
        $deadlines = DB::run(
            "INSERT IGNORE INTO notifications(id,recipient_user_id,type,title,body,related_type,related_id,dedupe_key)
            SELECT UUID(),candidate.user_id,'deadline','Приближается срок задания','Проверьте свои задания в StudPulse.',
                'homework',candidate.id,CONCAT('deadline:',candidate.id,':',candidate.revision,':',candidate.user_id)
            FROM (
                SELECT h.id,h.revision,h.author_user_id AS user_id,h.due_at FROM homework h
                WHERE h.group_id IS NULL AND h.term_id IS NULL AND h.deleted_at IS NULL
                AND h.due_at>UTC_TIMESTAMP(6) AND h.due_at<=DATE_ADD(UTC_TIMESTAMP(6),INTERVAL 1 DAY)
                UNION
                SELECT h.id,h.revision,gm.user_id,h.due_at FROM homework h
                JOIN group_memberships gm ON gm.group_id=h.group_id AND gm.term_id=h.term_id
                    AND gm.valid_from<=UTC_TIMESTAMP(6) AND gm.valid_to>UTC_TIMESTAMP(6)
                WHERE h.deleted_at IS NULL AND h.due_at>UTC_TIMESTAMP(6) AND h.due_at<=DATE_ADD(UTC_TIMESTAMP(6),INTERVAL 1 DAY)
            ) candidate JOIN users u ON u.id=candidate.user_id AND u.status='active'
            LEFT JOIN user_preferences p ON p.user_id=u.id
            LEFT JOIN homework_completions c ON c.homework_id=candidate.id AND c.user_id=u.id
            WHERE (? IS NULL OR u.id=?) AND c.user_id IS NULL AND COALESCE(p.preferences->>'$.notifications.reminders','true')='true'
            AND NOT EXISTS(SELECT 1 FROM notifications n WHERE n.recipient_user_id=u.id
                AND n.dedupe_key=CONCAT('deadline:',candidate.id,':',candidate.revision,':',u.id))
            ORDER BY candidate.due_at,candidate.id,u.id LIMIT 500",
            [$user, $user]
        )->rowCount();
        $journal = DB::run(
            "INSERT IGNORE INTO notifications(id,recipient_user_id,type,title,body,related_type,related_id,dedupe_key)
            SELECT UUID(),u.id,'journal','Заполните журнал',
                CONCAT(DATE_FORMAT(CONVERT_TZ(d.payload_json->>'$.start_at','+00:00','+03:00'),'%d.%m'),' · ',LEFT(COALESCE(d.payload_json->>'$.subject_title','Занятие'),180)),
                'journal',d.id,CONCAT('journal:',d.id)
            FROM headman_class_drafts d JOIN terms t ON t.id=d.term_id AND t.archived_at IS NULL AND UTC_DATE() BETWEEN t.begins_at AND t.ends_at
            JOIN group_memberships gm ON gm.group_id=d.group_id AND gm.term_id=d.term_id
                AND gm.role IN ('headman','deputy') AND gm.valid_from<=UTC_TIMESTAMP(6) AND gm.valid_to>UTC_TIMESTAMP(6)
            JOIN users u ON u.id=gm.user_id AND u.status='active' LEFT JOIN user_preferences p ON p.user_id=u.id
            WHERE (? IS NULL OR u.id=?) AND d.state='local_draft'
            AND d.payload_json->>'$.end_at' BETWEEN DATE_SUB(UTC_TIMESTAMP(6),INTERVAL 14 DAY) AND DATE_SUB(UTC_TIMESTAMP(6),INTERVAL 15 MINUTE)
            AND NOT EXISTS(SELECT 1 FROM headman_attendance_drafts ad WHERE ad.class_draft_id=d.id AND ad.status IN ('recorded','submitted'))
            AND NOT EXISTS(SELECT 1 FROM notifications n WHERE n.recipient_user_id=u.id AND n.dedupe_key=CONCAT('journal:',d.id))
            AND COALESCE(p.preferences->>'$.notifications.reminders','true')='true'
            ORDER BY d.id,u.id LIMIT 500",
            [$user, $user]
        )->rowCount();
        return $deadlines + $journal + ControlAssessments::remind($user);
    }
    private static function payload(array $entry, array &$mailCounts): array
    {
        $type = $entry['type'];
        if ($type === 'ntb_return') {
            return \StudPulse\Ntb\ReturnNotice::payload($entry);
        }
        $clean = static fn(string $value, int $max): string => mb_substr(trim(preg_replace('/[\x00-\x1f\x7f]/u', ' ', $value) ?? ''), 0, $max);
        if ($type === 'mpei_mail') {
            $subject = $clean($entry['title'], 110) ?: 'Без темы';
            $address = preg_replace('/\s*<[^<>]+>\s*$/u', '', $entry['body']);
            $sender = $clean($address ?: $entry['body'], 100) ?: 'Отправитель не указан';
            $mailCount = null;
            if (preg_match('/^mpei-mail:([a-f0-9]{64}):/D', $entry['dedupe_key'], $match)) {
                $mailbox = $entry['recipient_user_id'] . ':' . $match[1];
                if (!array_key_exists($mailbox, $mailCounts)) {
                    $mailCounts[$mailbox] = MpeiMailCache::unread([$entry['recipient_user_id'], $match[1], 'inbox']);
                }
                $mailCount = $mailCounts[$mailbox];
                if ($mailCount === null && !empty($entry['pending_count'])) {
                    $mailCount = (int) $entry['pending_count'];
                }
            }
            $details = (bool) $entry['details_allowed'] ? ['title' => $sender, 'body' => $subject] : ['title' => 'Почта МЭИ', 'body' => 'Новое письмо'];
            return ['type' => $type, 'id' => $entry['id'], 'mailCount' => $mailCount, 'url' => self::destination($entry)[0]] + $details;
        }
        $bars = str_starts_with($type, 'bars_');
        $route = ['url' => self::destination($entry)[0] ?? '/notifications'];
        if ($type === 'market') {
            if (!(bool) $entry['details_allowed']) {
                return ['type' => $type, 'id' => $entry['id'], 'title' => 'СтудМаркет'] + $route;
            }
        }
        if ($type === 'control_reminder') {
            if (!(bool) $entry['details_allowed']) {
                return ['type' => $type, 'id' => $entry['id'], 'title' => 'Завтра контрольное мероприятие'] + $route;
            }
        }
        if (!(bool) $entry['details_allowed']) {
            return ['type' => $type, 'id' => $entry['id']] + ['title' => $bars ? 'БАРС' : 'StudPulse'] + $route;
        }
        return [
            'type' => $type,
            'id' => $entry['id'],
            'title' => $clean($entry['title'], 90),
            'body' => $clean($entry['body'], 160),
        ] + $route;
    }
    /**
     * Обрабатывает ожидающие отправки после записи уведомлений. Итог доставки учитывает доступность
     * подписки и необходимость повторной попытки.
     */
    public static function deliverPending(?float $stopAt = null, ?string $ntbVerifiedSince = null): array
    {
        $ntb = \StudPulse\Ntb\ReturnNotice::eligible($ntbVerifiedSince);
        $idle = (int) Config::get('SESSION_IDLE_DAYS', '7');
        $materials = self::materialVisible('n', 'p.user_id');
        $controls = self::controlVisible('n');
        $preference = 'CASE n.type';
        foreach (self::PREFERENCES as $type => $name) {
            $preference .= " WHEN '$type' THEN '$.notifications.$name'";
        }
        $preference .= " ELSE '$.notifications.always' END";
        $eligible = "FROM push_subscriptions p JOIN user_sessions s ON s.id=p.session_id AND s.user_id=p.user_id
            JOIN users u ON u.id=p.user_id AND u.status='active'
            LEFT JOIN user_preferences pref ON pref.user_id=u.id
            JOIN notifications n ON n.recipient_user_id=p.user_id AND n.created_at>=p.subscribed_at
            WHERE p.enabled=1 AND s.revoked_at IS NULL AND s.expires_at>UTC_TIMESTAMP(6)
            AND s.last_seen_at>DATE_SUB(UTC_TIMESTAMP(6),INTERVAL $idle DAY)
            AND (n.type<>'push_test' OR (n.related_type='pushSubscription' AND n.related_id=p.id))
            AND NOT EXISTS (SELECT 1 FROM push_deliveries d WHERE d.subscription_id=p.id AND d.notification_id=n.id)
            AND (n.type<>'market' OR (u.provider='bars' AND u.university_verified_at IS NOT NULL
                AND (n.dedupe_key NOT LIKE 'market-new:%' OR pref.preferences->>'$.notifications.marketNewTasks'='true')))
            AND COALESCE(JSON_UNQUOTE(JSON_EXTRACT(pref.preferences,$preference)),IF(LEFT(n.type,5)='bars_',pref.preferences->>'$.notifications.academicUpdates',NULL),'true')='true'
            AND n.created_at>=DATE_SUB(UTC_TIMESTAMP(6),INTERVAL 1 DAY)
            AND n.deleted_at IS NULL AND (n.expires_at IS NULL OR n.expires_at>UTC_TIMESTAMP(6))
            AND $materials AND $controls AND $ntb
            AND (n.related_type<>'homework' OR n.related_type IS NULL OR EXISTS (
                SELECT 1 FROM homework h WHERE h.id=n.related_id AND h.deleted_at IS NULL
                    AND (n.type<>'deadline' OR (h.due_at>UTC_TIMESTAMP(6)
                        AND n.dedupe_key=CONCAT('deadline:',h.id,':',h.revision,':',u.id)
                        AND NOT EXISTS (SELECT 1 FROM homework_completions hc WHERE hc.homework_id=h.id AND hc.user_id=u.id)))
                    AND (
                    (h.group_id IS NULL AND h.term_id IS NULL AND h.author_user_id=u.id)
                    OR EXISTS (SELECT 1 FROM group_memberships m WHERE m.user_id=u.id AND m.group_id=h.group_id
                        AND m.term_id=h.term_id AND m.valid_from<=UTC_TIMESTAMP(6) AND m.valid_to>UTC_TIMESTAMP(6))
                )
            ))
            AND (n.type<>'announcement' OR EXISTS (
                SELECT 1 FROM group_announcements a JOIN group_memberships m ON m.group_id=a.group_id AND m.term_id=a.term_id
                WHERE a.id=n.related_id AND a.deleted_at IS NULL AND m.user_id=u.id
                    AND m.valid_from<=UTC_TIMESTAMP(6) AND m.valid_to>UTC_TIMESTAMP(6)
            ))
            AND (n.type<>'journal' OR EXISTS(SELECT 1 FROM headman_class_drafts d JOIN group_memberships gm
                ON gm.group_id=d.group_id AND gm.term_id=d.term_id AND gm.user_id=u.id
                WHERE d.id=n.related_id AND d.state='local_draft' AND gm.role IN ('headman','deputy')
                AND gm.valid_from<=UTC_TIMESTAMP(6) AND gm.valid_to>UTC_TIMESTAMP(6)
                AND NOT EXISTS (SELECT 1 FROM headman_attendance_drafts ad
                    WHERE ad.class_draft_id=d.id AND ad.status IN ('recorded','submitted'))))";
        // Меняем порядок кандидатов каждую минуту. При равенстве сортируем по ID.
        $devices = DB::all(
            "SELECT p.id,MAX(n.type='mpei_mail') AS has_mail $eligible GROUP BY p.id
            ORDER BY CRC32(CONCAT(FLOOR(UNIX_TIMESTAMP()/60),p.id)),p.id LIMIT 100"
        );
        $now = microtime(true);
        $deadline = min($now + 20, max($now + 4, $stopAt ?? INF));
        $result = [
            'sent' => 0,
            'mailSent' => 0,
            'failed' => 0,
            'expired' => 0,
            'candidates' => count($devices),
            'mailCandidates' => array_sum(array_column($devices, 'has_mail')),
            'errors' => [],
        ];
        $mailCounts = [];
        foreach ($devices as ['id' => $id, 'has_mail' => $hasMail]) {
            if (microtime(true) >= $deadline) {
                break;
            }
            $lock = 'studpulse:push:' . $id;
            if (!(int) DB::one('SELECT GET_LOCK(?,0) AS acquired', [$lock])['acquired']) {
                continue;
            }
            try {
                $mailCount = $hasMail ? ",SUM(n.type='mpei_mail' AND n.read_at IS NULL) OVER () AS pending_count" : '';
                $entries = DB::all(
                    "SELECT p.id AS device_id,p.session_id,p.endpoint_ciphertext,p.keys_encrypted,
                    COALESCE(pref.preferences->>'$.notifications.pushDetails','true')='true' AS details_allowed,
                    n.id,n.type,n.title,n.body,n.related_type,n.related_id,n.dedupe_key,n.recipient_user_id,"
                    . self::journalDateSql() . " AS journal_date$mailCount
                    $eligible AND p.id=? ORDER BY n.created_at,n.id LIMIT 8",
                    [$id]
                );
                $subscription = null;
                foreach ($entries as $entry) {
                    if (microtime(true) >= $deadline) {
                        break;
                    }
                    try {
                        $subscription ??= WebPush::subscription($entry);
                        if (!WebPush::deliver($entry, $subscription, self::payload($entry, $mailCounts))) {
                            $result['expired']++;
                            break;
                        }
                        $result['sent']++;
                        if ($entry['type'] === 'mpei_mail') {
                            $result['mailSent']++;
                        }
                    } catch (ApiError $error) {
                        $result['failed']++;
                        $details = $error->details;
                        $key = implode(
                            '/',
                            array_filter(
                                [
                                    $error->errorCode,
                                    $details['upstreamStatus'] ?? $details['curlCode'] ?? null,
                                    $details['providerReason'] ?? null,
                                ],
                                static fn($value): bool => $value !== null
                            )
                        );
                        $result['errors'][$key] = ($result['errors'][$key] ?? 0) + 1;
                        if ($subscription === null || $error->errorCode === 'PUSH_QUOTA') {
                            break;
                        }
                    }
                }
            } finally {
                DB::run('SELECT RELEASE_LOCK(?)', [$lock]);
            }
        }
        return $result;
    }
}
