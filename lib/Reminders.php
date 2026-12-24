<?php
declare(strict_types=1);

namespace StudPulse\Ntb;

use DateTimeImmutable;
use DateTimeZone;
use StudPulse\Config;
use StudPulse\Database\DB;
use StudPulse\Http\ApiError;
use StudPulse\Security\Crypto;

final class Reminders
{
    /** A verified current loan can become a notification only on the seventh day. */
    public static function candidates(array $loans, DateTimeImmutable $day): array
    {
        $due = $day->modify('+7 days')->format('d.m.Y');
        $events = [];
        foreach ($loans as $loan) {
            if (!$loan['id'] || $loan['due'] !== $due || !$loan['title']) {
                continue;
            }
            $events[$loan['id']] = mb_strcut(mb_substr($loan['title'],0,140),0,260,'UTF-8') . ' · ' . $due;
        }
        return $events;
    }

    public static function sync(#[\SensitiveParameter] array $row, array $loans, DateTimeImmutable $now): int
    {
        $session = $row['session_id'];
        $user = $row['user_id'];
        $target = 'ntb:' . $session;
        $due = $now->modify('+7 days')->format('Y-m-d');
        $expires = min($now->modify('+10 minutes')->getTimestamp(), $now->modify('tomorrow')->getTimestamp());
        $events = self::candidates($loans, $now);
        $reader = Connection::identity($row);

        return DB::transaction(static function () use ($row, $user, $session, $target, $reader, $due, $expires, $events): int {
            if (!DB::one('SELECT c.user_id FROM ntb_connections c JOIN user_sessions s ON s.id=c.session_id AND s.user_id=c.user_id
                WHERE s.revoked_at IS NULL AND s.expires_at>UTC_TIMESTAMP(6) AND c.expires_at>UTC_TIMESTAMP(6)
                AND c.session_id=? AND c.user_id=? AND BINARY c.ciphertext=? FOR UPDATE',
                [$session,$user,$row['ciphertext']])) {
                return 0;
            }
            $pending = DB::all("SELECT id,related_id FROM notifications WHERE recipient_user_id=? AND type='ntb_return'
                AND related_type=? AND deleted_at IS NULL AND expires_at>UTC_TIMESTAMP(6) FOR UPDATE", [$user,$target]);
            foreach ($pending as $item) {
                if (!isset($events[$item['related_id']])) {
                    DB::run('UPDATE notifications SET expires_at=UTC_TIMESTAMP(6) WHERE recipient_user_id=? AND id=?', [$user,$item['id']]);
                }
            }
            $nowPending = 0;
            foreach ($events as $id=>$text) {
                $id = (string)$id;
                $key = 'ntb:' . Crypto::hash("$reader:$id:$due");
                $queued = ReturnNotice::enqueue($user, $session, $id, $text, $key, gmdate('Y-m-d H:i:s', $expires));
                $nowPending += (int)$queued;
            }
            return $nowPending;
        });
    }

    /** Return the earliest verification time eligible for delivery in this cron run. */
    public static function poll(float $deadline): ?string
    {
        DB::run('DELETE c FROM ntb_connections c JOIN user_sessions s ON s.id=c.session_id
            WHERE c.expires_at<=UTC_TIMESTAMP(6) OR s.revoked_at IS NOT NULL OR s.expires_at<=UTC_TIMESTAMP(6)');
        if (!Connection::allowed() || !Config::bool('NTB_LOANS_VERIFIED') || microtime(true) + 5 >= $deadline) {
            return null;
        }
        $since = DB::one('SELECT UTC_TIMESTAMP(6) AS checked_at')['checked_at'];
        $idle = (int)Config::get('SESSION_IDLE_DAYS','7');
        $rows = DB::all("SELECT c.* FROM ntb_connections c JOIN user_sessions s ON s.id=c.session_id AND s.user_id=c.user_id
            JOIN users u ON u.id=c.user_id AND u.status='active'
            LEFT JOIN user_preferences p ON p.user_id=c.user_id
            WHERE c.next_check<=UTC_TIMESTAMP(6) AND c.expires_at>UTC_TIMESTAMP(6)
            AND s.revoked_at IS NULL AND s.expires_at>UTC_TIMESTAMP(6)
            AND s.last_seen_at>DATE_SUB(UTC_TIMESTAMP(6),INTERVAL $idle DAY)
            AND COALESCE(p.preferences->>'$.notifications.reminders','true')='true'
            AND EXISTS(SELECT 1 FROM push_subscriptions sub WHERE sub.session_id=s.id AND sub.user_id=u.id AND sub.enabled=1)
            ORDER BY c.next_check LIMIT 3");
        foreach ($rows as $row) {
            if (microtime(true) + 5 >= $deadline) {
                break;
            }
            $seconds = 3600;
            $stop = false;
            try {
                $data = Connection::read($row, timeout: 4);
                if (is_array($data['loans'])) {
                    $now = new DateTimeImmutable('now', new DateTimeZone('Europe/Moscow'));
                    $pending = self::sync($row, $data['loans'], $now);
                    $seconds = $pending > 0 ? 1800 : max(60, $now->modify('tomorrow 08:00')->getTimestamp() - time());
                }
            } catch (ApiError $e) {
                if ($e->status === 429) {
                    $seconds = max($seconds, (int)($e->details['retryAfter'] ?? 0));
                    $stop = true;
                }
            }
            DB::run('UPDATE ntb_connections SET next_check=? WHERE session_id=? AND user_id=? AND BINARY ciphertext=?',
                [gmdate('Y-m-d H:i:s',time()+$seconds), $row['session_id'],$row['user_id'],$row['ciphertext']]);
            if ($stop) {
                break;
            }
        }
        return $since;
    }
}
