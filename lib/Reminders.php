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
        $groups = [];
        $dueByCopy = [];
        foreach ($loans as $loan) {
            $key = $loan['copyKey'] ?? $loan['loanKey'] ?? null;
            if ($key) $dueByCopy[$key][$loan['due'] ?? ''] = true;
        }
        foreach ($loans as $loan) {
            $key = $loan['copyKey'] ?? $loan['loanKey'] ?? null;
            if ($key && count($dueByCopy[$key]) > 1) continue;
            if (!empty($loan['invalidDate']) || empty($loan['id']) || ($loan['due'] ?? null) !== $due || empty($loan['title'])
                || !empty($loan['conflict']) || !empty($loan['returnedAt']) || !empty($loan['returned'])
                || ($loan['kind'] ?? 'currentLoan') !== 'currentLoan'
                || (!empty($loan['issuedAt']) && $loan['issuedAt'] > $day->format('Y-m-d'))) {
                continue;
            }
            $groups[$loan['id']][] = $loan;
        }
        $events = [];
        foreach ($groups as $id => $items) {
            $title = mb_strcut(mb_substr($items[0]['title'], 0, 100), 0, 220, 'UTF-8');
            $keys = array_map(static fn(array $item) => $item['copyKey'] ?? $item['loanKey'] ?? null, $items);
            $count = count($items);
            if ($count > 1) {
                if (count($keys) === $count && !in_array(null, $keys, true)) {
                    $n = count(array_unique($keys));
                    $title .= $n > 1 ? ' · Экземпляров: ' . $n : '';
                } else {
                    $title .= ' · Проверьте выдачи';
                }
            }
            $events[$id] = $title . ' · ' . $due;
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
            DB::one('SELECT id FROM users WHERE id=? FOR UPDATE', [$user]);
            try {
                Connection::assertActive($row);
            } catch (ApiError $error) {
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
        try {
            DB::run('DELETE c FROM ntb_connections c JOIN user_sessions s ON s.id=c.session_id
                WHERE c.expires_at<=UTC_TIMESTAMP(6) OR s.revoked_at IS NOT NULL OR s.expires_at<=UTC_TIMESTAMP(6)');
        } catch (\PDOException $error) {
            if (ReaderCard::schemaMissing($error)) {
                return null;
            }
            throw $error;
        }
        if (!Connection::allowed() || !Config::bool('NTB_LOANS_VERIFIED') || microtime(true) + 5 >= $deadline) {
            return null;
        }
        $since = DB::one('SELECT UTC_TIMESTAMP(6) AS checked_at')['checked_at'];
        $idle = (int)Config::get('SESSION_IDLE_DAYS','7');
        $queueMetric = Config::bool('NTB_METRICS') ? ',COUNT(*) OVER() AS queue_size' : '';
        $rows = DB::all("SELECT c.*, u.provider, u.display_name, u.university_verified_at, b.binding_version AS active_card $queueMetric FROM ntb_connections c JOIN user_sessions s ON s.id=c.session_id AND s.user_id=c.user_id
            JOIN users u ON u.id=c.user_id AND u.status='active'
            LEFT JOIN ntb_reader_cards b ON b.user_id=c.user_id
            LEFT JOIN user_preferences p ON p.user_id=c.user_id
            WHERE c.next_check<=UTC_TIMESTAMP(6) AND c.expires_at>UTC_TIMESTAMP(6)
            AND s.revoked_at IS NULL AND s.expires_at>UTC_TIMESTAMP(6)
            AND s.last_seen_at>DATE_SUB(UTC_TIMESTAMP(6),INTERVAL $idle DAY)
            AND COALESCE(p.preferences->>'$.notifications.reminders','true')='true'
            AND EXISTS(SELECT 1 FROM push_subscriptions sub WHERE sub.session_id=s.id AND sub.user_id=u.id AND sub.enabled=1)
            ORDER BY c.next_check, c.session_id LIMIT 6");
        $checked = 0;
        $oldest = isset($rows[0]['next_check']) ? max(0, time() - strtotime($rows[0]['next_check'] . ' UTC')) : 0;
        foreach ($rows as $row) {
            if (microtime(true) + 5 >= $deadline) {
                break;
            }
            // Claim a short lease before contacting OPAC. A stopped worker cannot strand the queue.
            if (!DB::run('UPDATE ntb_connections SET next_check=DATE_ADD(UTC_TIMESTAMP(6),INTERVAL 90 SECOND)
                WHERE session_id=? AND user_id=? AND next_check=? AND BINARY ciphertext=?',
                [$row['session_id'], $row['user_id'], $row['next_check'], $row['ciphertext']])->rowCount()) continue;
            $seconds = 3600;
            $stop = false;
            try {
                $data = Connection::read($row, timeout: 4);
                if (in_array($data['sections']['loans']['state'] ?? null, ['ok', 'empty'], true)) {
                    $checked++;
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
        Metrics::record('reminders', ['selected' => count($rows), 'checked' => $checked, 'oldestSeconds' => $oldest,
            'queueSize' => (int)($rows[0]['queue_size'] ?? 0), 'skipped' => count($rows) - $checked]);
        return $since;
    }
}
