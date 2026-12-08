<?php

declare(strict_types=1);

namespace StudPulse\Integrations;

use StudPulse\Config;
use StudPulse\Database\DB;
use StudPulse\Http\ApiError;
use StudPulse\Security\Crypto;

/**
 * Хранит кэш университетских писем и очередь обновлений с привязкой к подключённому ящику.
 */
final class MpeiMailCache
{
    private const PAGE_SIZE = 25;

    public static function state(array $scope): ?array
    {
        return DB::one(
            'SELECT * FROM mpei_mail_folders WHERE user_id=? AND mailbox_key=? AND folder=?',
            $scope
        );
    }

    /**
     * Сериализует обновления для одного ящика. Параллельные команды не могут одновременно применить одно и
     * то же обновление кэша.
     */
    public static function locked(array $scope, callable $work, int $wait = 0): mixed
    {
        $resource = $scope[2] ?? 'drafts';
        $lock = 'sp:mail:' . substr(hash('sha256', $scope[0] . $scope[1] . ':' . $resource), 0, 55);
        if (!(int) DB::one('SELECT GET_LOCK(?,?) AS acquired', [$lock, $wait])['acquired']) {
            throw new ApiError(409, 'MPEI_MAIL_BUSY', 'Сейчас выполняется другая операция с почтой.');
        }

        try {
            return $work();
        } finally {
            DB::run('SELECT RELEASE_LOCK(?)', [$lock]);
        }
    }

    public static function unread(array $scope): ?int
    {
        $state = self::state($scope);

        return isset($state['unread_total']) ? (int) $state['unread_total'] : null;
    }

    public static function observeUnread(array $connection, array $scope, int $validity, int $unread): void
    {
        if (!self::active($connection, $scope[0])) {
            return;
        }

        self::ensureFolder($scope);
        DB::run(
            'UPDATE mpei_mail_folders SET unread_total=?,next_sync_at=COALESCE(next_sync_at,UTC_TIMESTAMP(6)),
            checked_at=IF(uid_validity<>?,NULL,checked_at)
            WHERE user_id=? AND mailbox_key=? AND folder=?',
            [$unread, $validity, ...$scope]
        );
    }

    public static function listing(array $scope, array $filters): array
    {
        [$user, $mailbox, $folder] = $scope;
        $hidden = $folder === 'hidden';
        $state = $hidden ? null : self::state($scope);
        $validity = (int) ($state['uid_validity'] ?? 0);
        $where = ['m.user_id=?', 'm.mailbox_key=?', 'm.visible=?'];
        $params = [$user, $mailbox, (int) !$hidden];
        if ($hidden) {
            $where[] = "m.folder IN ('inbox','sent')";
        } else {
            $where[] = 'm.folder=? AND m.uid_validity=?';
            array_push($params, $folder, $validity);
        }
        $source = ' FROM mpei_mail_messages m JOIN mpei_mail_folders f
        USING (user_id,mailbox_key,folder,uid_validity) WHERE ';
        $hasUnread = !$hidden && $validity > 0 && DB::one('SELECT 1' . $source . implode(' AND ', $where) . ' AND m.unread=1 LIMIT 1', $params) !== null;
        $flag = match ($filters['state']) {
            'unread' => 'm.unread=1',
            'read' => 'm.unread=0',
            'flagged' => 'm.flagged=1',
            default => null,
        };
        if ($flag !== null) {
            $where[] = $flag;
        }
        $condition = $source . implode(' AND ', $where);
        $checks = !empty($filters['teacher']) || !empty($filters['subject']) || !empty($filters['courseTeachers']);
        $items = [];
        $skip = $filters['page'] * self::PAGE_SIZE;
        $chunk = $checks ? 100 : self::PAGE_SIZE + 1;
        $offset = $checks ? 0 : $skip;
        do {
            $rows = DB::all(
                "SELECT m.folder,m.uid_validity,m.uid,m.unread,m.flagged,m.envelope $condition
            ORDER BY m.received_at DESC,m.uid DESC,m.folder LIMIT $chunk OFFSET $offset",
                $params
            );
            foreach ($rows as $row) {
                $key = [
                    $user,
                    $mailbox,
                    $row['folder'],
                    (int) $row['uid_validity'],
                    (int) $row['uid'],
                ];
                $item = self::unseal($row['envelope'], $key);
                if ($checks && !self::matches($item, $filters)) {
                    continue;
                }
                if ($checks && $skip > 0) {
                    --$skip;
                    continue;
                }
                $items[] = $item + [
                    'folder' => $row['folder'],
                    'uidValidity' => $key[3],
                    'unread' => (bool) $row['unread'],
                    'flagged' => (bool) $row['flagged'],
                ];
                if (count($items) > self::PAGE_SIZE) {
                    break;
                }
            }

            $offset += $chunk;
        } while ($checks && count($rows) === $chunk && count($items) <= self::PAGE_SIZE);
        return [
            'items' => array_slice($items, 0, self::PAGE_SIZE),
            'hasMore' => count($items) > self::PAGE_SIZE,
            'hasUnread' => $hasUnread,
            'uidValidity' => $validity,
            'synchronized' => $hidden || $validity > 0,
            'complete' => $hidden || $validity > 0 && (int) $state['scan_before'] === 0,
            'lastSyncedAt' => isset($state['checked_at']) ? gmdate('c', strtotime($state['checked_at'] . ' UTC')) : null,
        ];
    }

    private static function matches(array $item, array $filters): bool
    {
        if ($filters['subject'] !== '' && mb_stripos($item['subject'], $filters['subject']) === false) {
            return false;
        }

        $addresses = strtolower(($item['from'] ?? '') . ' ' . ($item['to'] ?? ''));
        preg_match_all('/[a-z0-9.!#$%&\x27*+\/=?^_`{|}~-]+@[a-z0-9.-]+/i', $addresses, $matches);
        if ($filters['teacher'] !== '' && !in_array($filters['teacher'], $matches[0], true)) {
            return false;
        }

        return empty($filters['courseTeachers']) || (bool) array_intersect($filters['courseTeachers'], $matches[0]);
    }

    public static function readMessage(array $key): ?array
    {
        $row = self::messageRow($key);
        if (
            !isset($row['body_ciphertext'], $row['body_checked_at'])
            || strtotime($row['body_checked_at'] . ' UTC') < time() - 30 * 86400
        ) {
            return null;
        }

        $message = self::unseal($row['body_ciphertext'], $key);
        $envelope = self::unseal($row['envelope'], $key);
        $headers = array_intersect_key(
            $envelope,
            array_flip(
                [
                    'uid',
                    'subject',
                    'from',
                    'to',
                    'date',
                ]
            )
        );
        $message = $headers + $message;

        return [
            ...$message,
            'unread' => (bool) $row['unread'],
            'flagged' => (bool) $row['flagged'],
            'visible' => (bool) $row['visible'],
        ];
    }

    public static function saveMessage(array $connection, array $key, array $message, bool $alreadyStored): void
    {
        DB::transaction(
            static function () use ($connection, $key, $message, $alreadyStored): void {
                if (!self::active($connection, $key[0])) {
                    return;
                }
                if (!self::messageRow($key)) {
                    if ($alreadyStored) {
                        return;
                    }

                    $scope = array_slice($key, 0, 3);
                    self::ensureFolder($scope);
                    $state = self::state($scope);
                    if ((int) $state['uid_validity'] !== 0 && (int) $state['uid_validity'] !== $key[3]) {
                        return;
                    }

                    $envelope = array_diff_key($message, array_flip(['text', 'attachments']));
                    $envelope['preview'] = mb_substr(trim(preg_replace('/\s+/u', ' ', $message['text'])), 0, 180);
                    self::upsert($key, $envelope);
                    DB::run(
                        'UPDATE mpei_mail_folders SET uid_validity=? WHERE user_id=? AND mailbox_key=? AND folder=?',
                        [$key[3], ...$scope]
                    );
                }
                self::saveBody($key, $message);
            }
        );
    }

    private static function saveBody(array $key, array $message): void
    {
        $cipher = empty($message['skipped']) ? self::seal(
            array_intersect_key(
                $message,
                array_flip(
                    [
                        'text',
                        'textTruncated',
                        'attachments',
                        'replyAddress',
                        'messageId',
                    ]
                )
            ),
            $key
        ) : null;
        DB::run(
            'UPDATE mpei_mail_messages SET body_ciphertext=?,body_checked_at=UTC_TIMESTAMP(6)
            WHERE user_id=? AND mailbox_key=? AND folder=? AND uid_validity=? AND uid=?',
            [$cipher, ...$key]
        );
    }

    public static function sync(array $connection, array $scope): array
    {
        [$login, $password] = MpeiMailConnections::credentials($connection);
        $state = self::state($scope);
        $cursor = [
            'validity' => (int) ($state['uid_validity'] ?? 0),
            'nextUid' => (int) ($state['next_uid'] ?? 0),
            'scanBefore' => (int) ($state['scan_before'] ?? 0),
        ];
        $rescan = !isset($state['scanned_at']) || strtotime($state['scanned_at'] . ' UTC') <= time() - 20 * 60;
        $batch = MpeiMailbox::read(
            'sync',
            $login,
            $password,
            ['folder' => $scope[2], 'cursor' => $cursor, 'rescan' => $rescan]
        );
        $validity = (int) $batch['uidValidity'];
        $saved = DB::transaction(
            static function () use ($connection, $scope, $batch, $validity): bool {
                if (!self::active($connection, $scope[0])) {
                    return false;
                }

                self::ensureFolder($scope);
                $previous = self::state($scope);
                if ($batch['range'][0] <= $batch['range'][1]) {
                    $uids = array_map('intval', $batch['uids']);
                    $keep = $uids ? ' AND uid NOT IN (' . implode(',', $uids) . ')' : '';
                    DB::run(
                        'DELETE FROM mpei_mail_messages WHERE user_id=? AND mailbox_key=? AND folder=?
                    AND (uid_validity<>? OR (uid BETWEEN ? AND ?'
                            . $keep
                            . '))',
                        [...$scope, $validity, ...$batch['range']]
                    );
                } else {
                    DB::run(
                        'DELETE FROM mpei_mail_messages WHERE user_id=? AND mailbox_key=? AND folder=? AND uid_validity<>?',
                        [...$scope, $validity]
                    );
                }
                foreach ($batch['items'] as $item) {
                    self::upsert([...$scope, $validity, (int) $item['uid']], $item);
                }

                $scanned = $batch['scanCompleted'] ? gmdate('Y-m-d H:i:s') : ((int) $previous['uid_validity'] === $validity ? $previous['scanned_at'] : null);
                DB::run(
                    'UPDATE mpei_mail_folders SET uid_validity=?,next_uid=?,scan_before=?,unread_total=?,
                checked_at=UTC_TIMESTAMP(6),scanned_at=?,
                next_sync_at=DATE_ADD(UTC_TIMESTAMP(6),INTERVAL 1 MINUTE) WHERE user_id=? AND mailbox_key=? AND folder=?',
                    [
                        $validity,
                        $batch['nextUid'],
                        $batch['scanBefore'],
                        $batch['unread'],
                        $scanned,
                        ...$scope,
                    ]
                );

                return true;
            }
        );
        if (!$saved) {
            throw new ApiError(403, 'MPEI_MAIL_CONNECT', 'Подключение к почте уже завершено.');
        }

        return ['more' => $batch['more'], 'unread' => $batch['unread'], 'uidValidity' => $validity];
    }

    /**
     * Выполняет поставленное в очередь обновление в пределах времени прохода и сохраняет состояние для
     * следующих попыток.
     */
    public static function worker(): void
    {
        $idle = (int) Config::get('SESSION_IDLE_DAYS', '7');
        $active = "s.revoked_at IS NULL AND s.expires_at>UTC_TIMESTAMP(6) AND c.expires_at>UTC_TIMESTAMP(6)
            AND s.last_seen_at>DATE_SUB(UTC_TIMESTAMP(6),INTERVAL $idle DAY)";
        $job = DB::one(
            "SELECT f.user_id,f.mailbox_key,f.folder FROM mpei_mail_folders f
            JOIN users u ON u.id=f.user_id AND u.status='active'
            WHERE f.folder IN ('inbox','sent') AND f.next_sync_at<=UTC_TIMESTAMP(6) AND EXISTS (SELECT 1 FROM user_sessions s
                JOIN mpei_mail_connections c ON c.session_id=s.id WHERE s.user_id=f.user_id AND $active)
            ORDER BY f.next_sync_at LIMIT 1"
        );
        if (!$job) {
            return;
        }

        $scope = [$job['user_id'], $job['mailbox_key'], $job['folder']];
        self::locked(
            $scope,
            static function () use ($scope, $active): void {
                $sessions = DB::all(
                    "SELECT c.* FROM mpei_mail_connections c JOIN user_sessions s ON s.id=c.session_id
                WHERE s.user_id=? AND $active ORDER BY s.last_seen_at DESC",
                    [$scope[0]]
                );
                $credentials = null;
                $job = null;
                foreach ($sessions as $session) {
                    $candidate = MpeiMailConnections::credentials($session);
                    if (hash_equals($scope[1], MpeiMailConnections::mailboxKey($candidate[0]))) {
                        $credentials = $candidate;
                        $job = $session;
                        break;
                    }
                }

                DB::run(
                    'UPDATE mpei_mail_folders SET next_sync_at=DATE_ADD(UTC_TIMESTAMP(6),INTERVAL 5 MINUTE)
                WHERE user_id=? AND mailbox_key=? AND folder=?',
                    $scope
                );
                if (!$credentials) {
                    return;
                }

                try {
                    $state = self::state($scope);
                    if (
                        !empty($state['scan_before'])
                        || !isset($state['checked_at'])
                        || strtotime($state['checked_at'] . ' UTC') <= time() - 20 * 60
                    ) {
                        self::sync($job, $scope);
                    } else {
                        DB::run(
                            'UPDATE mpei_mail_folders SET next_sync_at=DATE_ADD(UTC_TIMESTAMP(6),INTERVAL 20 MINUTE) WHERE user_id=? AND mailbox_key=? AND folder=?',
                            $scope
                        );
                    }
                } catch (ApiError $error) {
                    if ($error->errorCode === 'MPEI_MAIL_AUTH') {
                        MpeiMailConnections::remove($job['session_id'], $job['generation']);
                    }
                    throw $error;
                }
            }
        );
    }

    public static function enqueue(array $scope, bool $changed = false): void
    {
        self::ensureFolder($scope);
        DB::run(
            'UPDATE mpei_mail_folders SET next_sync_at=UTC_TIMESTAMP(6),checked_at=IF(?,NULL,checked_at)
            WHERE user_id=? AND mailbox_key=? AND folder=?',
            [(int) $changed, ...$scope]
        );
    }

    public static function expireBodies(int $limit = 200): int
    {
        $limit = max(1, min(500, $limit));

        return DB::run(
            "UPDATE mpei_mail_messages SET body_ciphertext=NULL,body_checked_at=NULL
        WHERE body_checked_at<UTC_TIMESTAMP(6)-INTERVAL 30 DAY ORDER BY body_checked_at LIMIT $limit"
        )->rowCount();
    }

    public static function erase(string $user, ?string $mailbox = null): void
    {
        $filter = $mailbox === null ? '' : ' AND mailbox_key=?';
        $params = $mailbox === null ? [$user] : [$user, $mailbox];
        foreach (['mpei_mail_folders', 'mpei_mail_drafts'] as $table) {
            DB::run("DELETE FROM $table WHERE user_id=?" . $filter, $params);
        }
    }

    public static function markAllRead(array $connection, array $scope, int $validity, int $through, int $unread): void
    {
        self::enqueue($scope, (int) (self::state($scope)['uid_validity'] ?? 0) !== $validity);
        DB::run(
            'UPDATE mpei_mail_messages SET unread=0 WHERE user_id=? AND mailbox_key=? AND folder=?
        AND uid_validity=? AND uid<=? AND unread=1',
            [...$scope, $validity, $through]
        );
        if ($scope[2] !== 'inbox') {
            return;
        }

        self::observeUnread($connection, $scope, $validity, $unread);
        DB::run(
            "UPDATE notifications SET read_at=UTC_TIMESTAMP(6)
        WHERE recipient_user_id=? AND type='mpei_mail' AND read_at IS NULL AND dedupe_key LIKE ?
        AND CAST(SUBSTRING_INDEX(dedupe_key, ':', -1) AS UNSIGNED) BETWEEN 1 AND ?",
            [$scope[0], "mpei-mail:{$scope[1]}:$validity:%", $through]
        );
    }

    public static function changeFlag(array $scope, int $uid, int $validity, string $flag, bool $value): void
    {
        $key = [...$scope, $validity, $uid];
        $row = self::messageRow($key);
        $column = $flag === 'read' ? 'unread' : 'flagged';
        $new = (int) ($flag === 'read' ? !$value : $value);
        if ($row) {
            DB::run(
                "UPDATE mpei_mail_messages SET $column=? WHERE user_id=? AND mailbox_key=? AND folder=? AND uid_validity=? AND uid=?",
                [$new, ...$key]
            );
        }
        if ($flag === 'read') {
            self::updateUnread($scope, $row ? $new - (int) $row['unread'] : null);
        }
    }

    public static function visible(array $key): bool
    {
        return (bool) (self::messageRow($key)['visible'] ?? true);
    }

    public static function setVisible(array $key, bool $visible): void
    {
        $scope = array_slice($key, 0, 3);
        if ((int) (self::state($scope)['uid_validity'] ?? 0) !== $key[3] || !self::messageRow($key)) {
            throw new ApiError(404, 'MPEI_MAIL_MESSAGE', 'Письмо недоступно. Обновите список.');
        }

        DB::run(
            'UPDATE mpei_mail_messages SET visible=? WHERE user_id=? AND mailbox_key=? AND folder=? AND uid_validity=? AND uid=?',
            [(int) $visible, ...$key]
        );
    }

    private static function updateUnread(array $scope, ?int $delta): void
    {
        if ($scope[2] !== 'inbox') {
            return;
        }
        if ($delta === null) {
            self::enqueue($scope);

            return;
        }
        DB::run(
            'UPDATE mpei_mail_folders SET unread_total=GREATEST(0,CAST(unread_total AS SIGNED)+?)
            WHERE user_id=? AND mailbox_key=? AND folder=?',
            [$delta, ...$scope]
        );
    }

    private static function ensureFolder(array $scope): void
    {
        DB::run(
            'INSERT IGNORE INTO mpei_mail_folders(user_id,mailbox_key,folder) VALUES(?,?,?)',
            $scope
        );
    }

    public static function active(array $connection, string $user): bool
    {
        return DB::one(
            "SELECT c.session_id FROM mpei_mail_connections c JOIN user_sessions s ON s.id=c.session_id
            JOIN users u ON u.id=s.user_id WHERE s.user_id=? AND u.status='active' AND s.revoked_at IS NULL
            AND s.expires_at>UTC_TIMESTAMP(6) AND c.expires_at>UTC_TIMESTAMP(6) AND c.session_id=? AND c.generation=? FOR UPDATE",
            [$user, $connection['session_id'], $connection['generation']]
        ) !== null;
    }

    private static function messageRow(array $key): ?array
    {
        return DB::one(
            'SELECT * FROM mpei_mail_messages WHERE user_id=? AND mailbox_key=? AND folder=? AND uid_validity=? AND uid=?',
            $key
        );
    }

    public static function contains(array $key): bool
    {
        return DB::one(
            'SELECT 1 FROM mpei_mail_messages WHERE user_id=? AND mailbox_key=? AND folder=? AND uid_validity=? AND uid=?',
            $key
        ) !== null;
    }

    private static function upsert(array $key, array $item): void
    {
        $date = !empty($item['date']) ? strtotime($item['date']) : false;
        $envelope = self::seal(array_diff_key($item, array_flip(['unread', 'flagged'])), $key);
        DB::run(
            'INSERT INTO mpei_mail_messages(user_id,mailbox_key,folder,uid_validity,uid,received_at,unread,flagged,envelope)
            VALUES(?,?,?,?,?,?,?,?,?) AS incoming ON DUPLICATE KEY UPDATE received_at=incoming.received_at,
            unread=incoming.unread,flagged=incoming.flagged,envelope=incoming.envelope',
            [
                ...$key,
                $date === false ? null : gmdate('Y-m-d H:i:s', $date),
                (int) $item['unread'],
                (int) $item['flagged'],
                $envelope,
            ]
        );
    }

    private static function seal(array $value, array $key): string
    {
        return Crypto::encrypt(json_encode(['key' => $key, 'value' => $value], JSON_THROW_ON_ERROR | JSON_INVALID_UTF8_SUBSTITUTE));
    }

    public static function exportEnvelopes(string $user): array
    {
        $messages = [];
        $query = DB::run(
            'SELECT mailbox_key,folder,uid_validity,uid,envelope,unread,flagged,visible
        FROM mpei_mail_messages WHERE user_id=?',
            [$user]
        );
        while ($row = $query->fetch()) {
            $key = [
                $user,
                $row['mailbox_key'],
                $row['folder'],
                (int) $row['uid_validity'],
                (int) $row['uid'],
            ];
            $messages[] = self::unseal($row['envelope'], $key) + [
                'folder' => $row['folder'],
                'unread' => (bool) $row['unread'],
                'flagged' => (bool) $row['flagged'],
                'visible' => (bool) $row['visible'],
            ];
        }
        return $messages;
    }

    private static function unseal(string $ciphertext, array $key): array
    {
        $payload = json_decode(Crypto::decrypt($ciphertext), true, 16, JSON_THROW_ON_ERROR);
        if ($payload['key'] !== $key) {
            throw new \RuntimeException('Invalid mail cache binding');
        }

        return $payload['value'];
    }
}
