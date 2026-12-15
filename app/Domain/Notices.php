<?php
declare(strict_types=1);
namespace StudPulse\Domain;
use StudPulse\Database\DB;
/**
 * Записывает уведомления о событиях приложения и связывает их с отправкой Web Push.
 */
final class Notices
{
    public const PREFERENCES = [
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
    public static function enqueue(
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
    public static function enqueueMany(string $recipient, array $notices): int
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
        string $title,
        string $target,
        string $id,
        int $revision = 1,
    ): void {
        $preference = self::PREFERENCES[$type] ?? 'homework';
        $key = $target . ':' . $id . ':' . $revision;
        DB::run(
            "INSERT IGNORE INTO notifications(id,recipient_user_id,type,title,body,related_type,related_id,dedupe_key) SELECT UUID(),m.user_id,?,?,?, ?,?,? FROM group_memberships m LEFT JOIN user_preferences p ON p.user_id=m.user_id WHERE m.group_id=? AND m.term_id=? AND m.valid_from<=UTC_TIMESTAMP(6) AND m.valid_to>UTC_TIMESTAMP(6) AND COALESCE(JSON_UNQUOTE(JSON_EXTRACT(p.preferences,'$.notifications.$preference')),'true')='true' GROUP BY m.user_id",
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
        $byRecipient = [];
        foreach ($notices as $notice) {
            $byRecipient[$notice[0]][$notice[4]] = $notice;
        }
        $inserted = 0;
        foreach (array_chunk($recipients, 250) as $batch) {
            $parameters = implode(',', array_fill(0, count($batch), '?'));
            $inserted += DB::transaction(static function () use ($batch, $parameters, $byRecipient): int {
                $keys = [];
                foreach ($batch as $user) {
                    $keys += $byRecipient[$user] ?? [];
                }
                $keys = array_keys($keys);
                $activeKeys = $keys ? ' OR dedupe_key IN (' . implode(',', array_fill(0, count($keys), '?')) . ')' : '';
                $current = DB::all(
                    "SELECT id,recipient_user_id,dedupe_key,title,body,related_id,expires_at FROM notifications
                    WHERE type='control_reminder' AND recipient_user_id IN ($parameters)
                    AND (created_at>=DATE_SUB(UTC_TIMESTAMP(6),INTERVAL 1 DAY)$activeKeys)
                    ORDER BY CHAR_LENGTH(dedupe_key),id FOR UPDATE",
                    [...$batch, ...$keys]
                );
                $pending = $expired = [];
                $now = gmdate('Y-m-d H:i:s');
                foreach ($current as $row) {
                    // Сохраняем ID и историю доставки прежнего напоминания с временем пары в ключе.
                    $key = implode(':', array_slice(explode(':', $row['dedupe_key'], 5), 0, 4));
                    $user = $row['recipient_user_id'];
                    $candidate = $byRecipient[$user][$key] ?? null;
                    if ($candidate !== null) {
                        unset($byRecipient[$user][$key]);
                        if ($row['dedupe_key'] !== $key || $row['title'] !== $candidate[1] || $row['body'] !== $candidate[2]
                            || $row['related_id'] !== $candidate[3] || substr($row['expires_at'] ?? '', 0, 19) !== $candidate[5]) {
                            $pending[] = [$row['id'], ...$candidate];
                        }
                    } elseif ($row['expires_at'] > $now) {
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
                        created_at=IF(notifications.related_id<=>incoming.related_id,notifications.created_at,UTC_TIMESTAMP(6)),
                        dedupe_key=incoming.dedupe_key,title=incoming.title,body=incoming.body,
                        related_id=incoming.related_id,expires_at=incoming.expires_at",
                        array_merge(...$rows)
                    )->rowCount();
                }
                return $affected;
            });
        }
        return $inserted;
    }
    /**
     * Добавляет событие заказа в очередь с ключом дедупликации.
     */
    public static function market(string $recipient, string $title, string $target, string $id, string $event): void
    {
        self::marketFor([$recipient], $title, $target, $id, $event);
    }
    /** @param list<string|null> $recipients */
    public static function marketFor(array $recipients, string $title, string $target, string $id, string $event): void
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
}
