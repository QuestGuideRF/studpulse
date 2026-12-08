<?php

declare(strict_types=1);

namespace StudPulse\Domain;

use StudPulse\Database\DB;
use StudPulse\Integrations\WebPush;

/**
 * Записывает уведомления о событиях приложения и связывает их с отправкой Web Push.
 */
final class Notices
{
    private static array $published = [];

    public static function group(
        array $membership,
        string $type,
        string $title,
        string $target,
        string $id,
        int $revision = 1,
    ): void {
        $preference = match ($type) {
            'announcement' => 'announcements',
            'material' => 'materials',
            default => 'homework',
        };
        $key = $target . ':' . $id . ':' . $revision;
        if (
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
            )->rowCount()
        ) {
            self::$published[] = $key;
        }
    }

    public static function material(string $id, string $uploader, string $author, array $names, string $firstFile): void
    {
        $key = 'material:' . $firstFile . ':upload';
        $permission = Access::materialAudience('mat', 'member.user_id');
        $attachment = count($names) === 1 ? $names[0] : 'Файлов: ' . count($names);
        $description = mb_substr($attachment, 0, 240) . "\nДобавил: " . mb_substr($author, 0, 120);
        if (
            DB::run(
                "INSERT IGNORE INTO notifications(id,recipient_user_id,type,title,body,related_type,related_id,dedupe_key)
            SELECT UUID(),member.user_id,'material','Новый материал в библиотеке',
                LEFT(CONCAT(LEFT(COALESCE(NULLIF(subject.title,''),NULLIF(mat.course_title,''),mat.title),120),' · ',?),500),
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
                [$description, $key, $id, $uploader]
            )->rowCount()
        ) {
            self::$published[] = $key;
        }
    }

    /**
     * Пишет уведомление участнику заказа с ключом дедупликации. Публикация по push может выполниться после
     * подтверждения операции.
     */
    public static function market(string $recipient, string $title, string $target, string $id, string $event): void
    {
        $key = 'market:' . $event . ':' . $id;
        if (
            DB::run(
                "INSERT IGNORE INTO notifications(id,recipient_user_id,type,title,body,related_type,related_id,dedupe_key)
            SELECT UUID(),id,'market',?,'Подробнее в СтудМаркете.',?,?,? FROM users WHERE id=? AND status='active'",
                [
                    $title,
                    $target,
                    $id,
                    $key,
                    $recipient,
                ]
            )->rowCount()
        ) {
            self::$published[] = $key;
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

    /**
     * Передаёт push-службе уведомления, зарегистрированные текущим запросом. Очередь также может
     * обработать планировщик.
     */
    public static function deliverPublished(): void
    {
        foreach (self::$published as $key) {
            WebPush::deliverPending($key);
        }
    }
}
