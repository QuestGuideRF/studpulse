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
        $row = DB::one(
            'SELECT unread_total FROM mpei_mail_folders WHERE user_id=? AND mailbox_key=? AND folder=?',
            $scope
        );
        return isset($row['unread_total']) ? (int) $row['unread_total'] : null;
    }
    /** Вызывается в транзакции после проверки сессии и поколения подключения при записи курсора. */
    public static function recordPoll(array $inbox, int $validity, int $unread, bool $changed): void
    {
        // Для существующей папки «Отправленные» сохраняем курсор и время следующего обхода.
        DB::run(
            "INSERT INTO mpei_mail_folders(user_id,mailbox_key,folder,unread_total,next_sync_at)
             VALUES(?,?,'inbox',?,UTC_TIMESTAMP(6)),(?,?,'sent',NULL,UTC_TIMESTAMP(6)) AS incoming
             ON DUPLICATE KEY UPDATE
                unread_total=COALESCE(incoming.unread_total,mpei_mail_folders.unread_total),
                checked_at=IF(incoming.folder='inbox' AND (? OR uid_validity<>?),NULL,checked_at),
                next_sync_at=IF(incoming.folder='inbox' AND (? OR mpei_mail_folders.next_sync_at IS NULL),
                    incoming.next_sync_at,mpei_mail_folders.next_sync_at)",
            [$inbox[0], $inbox[1], $unread, $inbox[0], $inbox[1], (int) $changed, $validity, (int) $changed]
        );
    }
    public static function listing(array $scope, array $filters): array
    {
        [$user, $mailbox, $folder] = $scope;
        $hidden = $folder === 'hidden';
        $state = $hidden ? null : DB::one(
            'SELECT f.uid_validity,f.scan_before,f.checked_at,
                EXISTS(SELECT 1 FROM mpei_mail_messages m WHERE m.user_id=f.user_id AND m.mailbox_key=f.mailbox_key
                    AND m.folder=f.folder AND m.uid_validity=f.uid_validity AND m.visible=1 AND m.unread=1) AS has_unread
             FROM mpei_mail_folders f WHERE f.user_id=? AND f.mailbox_key=? AND f.folder=?',
            $scope
        );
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
        $after = null;
        // При переходе по старой ссылке с номером страницы курсор переносит остаток пропуска.
        $remaining = 400;
        $next = null;
        if ($checks) {
            if (($filters['after'] ?? '') !== '') {
                if (!preg_match('/^(inbox|sent):([1-9][0-9]{0,9}):([1-9][0-9]{0,9})(?::([0-9]{1,6}))?$/D', $filters['after'], $match)
                    || (!$hidden && $match[1] !== $folder)) {
                    throw new ApiError(422, 'MPEI_MAIL_FILTER', 'Некорректное продолжение поиска.');
                }
                $skip = (int) ($match[4] ?? 0);
                $after = DB::one(
                    'SELECT m.received_at,m.uid,m.folder FROM mpei_mail_messages m JOIN mpei_mail_folders f
                    USING (user_id,mailbox_key,folder,uid_validity)
                    WHERE m.user_id=? AND m.mailbox_key=? AND m.folder=? AND m.uid_validity=? AND m.uid=?',
                    [$user, $mailbox, $match[1], $match[2], $match[3]]
                );
                if (!$after) throw new ApiError(409, 'MPEI_MAIL_CURSOR', 'Состав папки изменился. Начните поиск заново.');
            }
        }
        $offset = $checks ? '' : ' OFFSET ' . $skip;
        do {
            $seek = '';
            $bindings = $params;
            if ($after) {
                $tie = '(m.uid<? OR (m.uid=? AND m.folder>?))';
                if ($after['received_at'] === null) {
                    $seek = " AND m.received_at IS NULL AND $tie";
                } else {
                    $seek = " AND (m.received_at<? OR m.received_at IS NULL OR (m.received_at=? AND $tie))";
                    array_push($bindings, $after['received_at'], $after['received_at']);
                }
                array_push($bindings, $after['uid'], $after['uid'], $after['folder']);
            }
            if ($checks && $remaining === 0) $chunk = 1;
            $rows = DB::all(
                "SELECT m.folder,m.uid_validity,m.uid,m.unread,m.flagged,m.envelope,m.received_at $condition$seek
                ORDER BY m.received_at DESC,m.uid DESC,m.folder LIMIT $chunk$offset",
                $bindings
            );
            foreach ($rows as $row) {
                $key = [
                    $user,
                    $mailbox,
                    $row['folder'],
                    (int) $row['uid_validity'],
                    (int) $row['uid'],
                ];
                if ($checks && ($remaining === 0 || count($items) === self::PAGE_SIZE)) {
                    $next = $last . ($skip ? ':' . $skip : '');
                    break 2;
                }
                if ($checks) {
                    $last = implode(':', [$row['folder'], $key[3], $key[4]]);
                    --$remaining;
                }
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
            $after = end($rows);
        } while ($checks && count($rows) === $chunk && count($items) <= self::PAGE_SIZE);
        return [
            'items' => array_slice($items, 0, self::PAGE_SIZE),
            'hasMore' => $next !== null || count($items) > self::PAGE_SIZE,
            'nextScan' => $next,
            'hasUnread' => $validity > 0 && (bool) $state['has_unread'],
            'uidValidity' => $validity,
            'synchronized' => $hidden || $validity > 0,
            'complete' => $hidden || $validity > 0 && (int) $state['scan_before'] === 0,
            'checked' => $state['checked_at'] ?? null,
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
    public static function readMessage(array $key, ?bool &$known = null): ?array
    {
        $row = DB::one(
            'SELECT unread,flagged,visible,envelope,
                IF(body_checked_at>=UTC_TIMESTAMP()-INTERVAL 30 DAY,body_ciphertext,NULL) AS body_ciphertext
             FROM mpei_mail_messages WHERE user_id=? AND mailbox_key=? AND folder=? AND uid_validity=? AND uid=?',
            $key
        );
        $known = $row !== null;
        if (!isset($row['body_ciphertext'])) {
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
    public static function saveMessage(array $connection, array $key, array $message, bool $alreadyStored): bool
    {
        return DB::transaction(
            static function () use ($connection, $key, $message, $alreadyStored): bool {
                if (!self::active($connection, $key[0])) {
                    throw new ApiError(403, 'MPEI_MAIL_CONNECT', 'Подключение к почте уже завершено.');
                }
                $row = self::messageRow($key, true);
                if ($row === null) {
                    if ($alreadyStored) {
                        throw new ApiError(404, 'MPEI_MAIL_MESSAGE', 'Письмо недоступно. Обновите список.');
                    }
                    $scope = array_slice($key, 0, 3);
                    self::ensureFolder($scope);
                    $state = self::state($scope);
                    if ((int) $state['uid_validity'] !== 0 && (int) $state['uid_validity'] !== $key[3]) {
                        throw new ApiError(404, 'MPEI_MAIL_MESSAGE', 'Письмо недоступно. Обновите список.');
                    }
                    $envelope = array_diff_key($message, array_flip(['text', 'attachments']));
                    $envelope['preview'] = mb_substr(trim(preg_replace('/\s+/u', ' ', $message['text'])), 0, 180);
                    self::saveEnvelopes($scope, $key[3], [$envelope]);
                    DB::run(
                        'UPDATE mpei_mail_folders SET uid_validity=?,checked_at=NULL WHERE user_id=? AND mailbox_key=? AND folder=?',
                        [$key[3], ...$scope]
                    );
                }
                self::saveBody($key, $message);
                return (bool) ($row['visible'] ?? true);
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
    public static function sync(
        array $connection,
        array $scope,
        #[\SensitiveParameter] array $credentials,
        bool $automatic = false,
        ?string $checked = null
    ): array {
        [$login, $password] = $credentials;
        $state = self::state($scope);
        if ($automatic && !empty($state['checked_at']) && !empty($state['scanned_at'])
            && empty($state['scan_before']) && strtotime($state['checked_at'] . ' UTC') > time() - 30
            && strtotime($state['next_sync_at'] . ' UTC') > time()) {
            return ['more' => false, 'unread' => $state['unread_total'], 'uidValidity' => (int) $state['uid_validity'],
                'checked' => $state['checked_at'], 'unchanged' => $checked === $state['checked_at']];
        }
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
        return self::applyBatch($connection, $scope, $batch, $state, $checked);
    }
    private static function applyBatch(array $connection, array $scope, array $batch, ?array $state, ?string $checked): array
    {
        $validity = (int) $batch['uidValidity'];
        $now = (new \DateTimeImmutable('now', new \DateTimeZone('UTC')))->format('Y-m-d H:i:s.u');
        $changed = DB::transaction(
            static function () use ($connection, $scope, $batch, $validity, $now, $state): bool {
                if (!self::active($connection, $scope[0])) {
                    throw new ApiError(403, 'MPEI_MAIL_CONNECT', 'Подключение к почте уже завершено.');
                }
                if ($batch['range'][0] <= $batch['range'][1]) {
                    $uids = array_map('intval', $batch['uids']);
                    $keep = $uids ? ' AND uid NOT IN (' . implode(',', $uids) . ')' : '';
                    $removed = DB::run(
                        'DELETE FROM mpei_mail_messages WHERE user_id=? AND mailbox_key=? AND folder=?
                    AND (uid_validity<>? OR (uid BETWEEN ? AND ?'
                            . $keep
                            . '))',
                        [...$scope, $validity, ...$batch['range']]
                    );
                } else {
                    $removed = DB::run(
                        'DELETE FROM mpei_mail_messages WHERE user_id=? AND mailbox_key=? AND folder=? AND uid_validity<>?',
                        [...$scope, $validity]
                    );
                }
                // Сохраняем время завершённого обхода только в пределах того же UIDVALIDITY.
                DB::run(
                    'INSERT INTO mpei_mail_folders(user_id,mailbox_key,folder,uid_validity,next_uid,scan_before,
                        unread_total,checked_at,scanned_at,next_sync_at)
                     VALUES(?,?,?,?,?,?,?,?,IF(?,UTC_TIMESTAMP(6),NULL),
                        DATE_ADD(UTC_TIMESTAMP(6),INTERVAL 1 MINUTE)) AS incoming
                     ON DUPLICATE KEY UPDATE
                        scanned_at=IF(mpei_mail_folders.uid_validity=incoming.uid_validity,
                            COALESCE(incoming.scanned_at,mpei_mail_folders.scanned_at),incoming.scanned_at),
                        uid_validity=incoming.uid_validity,next_uid=incoming.next_uid,scan_before=incoming.scan_before,
                        unread_total=incoming.unread_total,checked_at=incoming.checked_at,next_sync_at=incoming.next_sync_at',
                    [...$scope, $validity, $batch['nextUid'], $batch['scanBefore'], $batch['unread'], $now, (int) $batch['scanCompleted']]
                );
                $sameFolder = $state !== null && $validity === (int) ($state['uid_validity'] ?? 0);
                $written = self::saveEnvelopes($scope, $validity, $batch['items'], $sameFolder);
                return !$sameFolder || $written || $removed->rowCount() > 0
                    || (int) $state['scan_before'] !== (int) $batch['scanBefore']
                    || (int) $state['unread_total'] !== (int) $batch['unread'];
            }
        );
        return [
            'more' => $batch['more'], 'unread' => $batch['unread'], 'uidValidity' => $validity,
            'checked' => $now,
            'unchanged' => !$changed && $checked !== null && $checked === ($state['checked_at'] ?? null),
        ];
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
                        self::sync($job, $scope, $credentials);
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
        DB::run(
            'INSERT INTO mpei_mail_folders(user_id,mailbox_key,folder,next_sync_at)
             VALUES(?,?,?,UTC_TIMESTAMP(6)) AS incoming
             ON DUPLICATE KEY UPDATE next_sync_at=incoming.next_sync_at,checked_at=IF(?,NULL,checked_at)',
            [...$scope, (int) $changed]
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
    public static function markAllRead(array $scope, int $validity, int $through, int $unread): void
    {
        DB::run(
            'INSERT INTO mpei_mail_folders(user_id,mailbox_key,folder,unread_total,next_sync_at)
             VALUES(?,?,?,?,UTC_TIMESTAMP(6)) AS incoming
             ON DUPLICATE KEY UPDATE next_sync_at=incoming.next_sync_at,
                unread_total=COALESCE(incoming.unread_total,mpei_mail_folders.unread_total),
                checked_at=NULL',
            [...$scope, $scope[2] === 'inbox' ? $unread : null]
        );
        DB::run(
            'UPDATE mpei_mail_messages SET unread=0 WHERE user_id=? AND mailbox_key=? AND folder=?
        AND uid_validity=? AND uid<=? AND unread=1',
            [...$scope, $validity, $through]
        );
        if ($scope[2] !== 'inbox') {
            return;
        }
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
        $column = $flag === 'read' ? 'unread' : 'flagged';
        $new = (int) ($flag === 'read' ? !$value : $value);
        $delta = 0;
        if ($flag === 'read' && $scope[2] === 'inbox') {
            $row = self::messageRow($key);
            if (!$row) {
                self::enqueue($scope);
                return;
            }
            $delta = $new - (int) $row['unread'];
            if (!$delta) {
                return;
            }
        }
        DB::run(
            "UPDATE mpei_mail_messages SET $column=? WHERE user_id=? AND mailbox_key=? AND folder=? AND uid_validity=? AND uid=?",
            [$new, ...$key]
        );
        if ($delta !== 0) {
            DB::run(
                'UPDATE mpei_mail_folders SET checked_at=NULL,unread_total=GREATEST(0,CAST(unread_total AS SIGNED)+?)
                WHERE user_id=? AND mailbox_key=? AND folder=?',
                [$delta, ...$scope]
            );
        } else {
            self::invalidateList($scope);
        }
    }
    private static function invalidateList(array $scope): void
    {
        DB::run('UPDATE mpei_mail_folders SET checked_at=NULL WHERE user_id=? AND mailbox_key=? AND folder=?', $scope);
    }
    public static function setVisible(array $key, bool $visible): void
    {
        if (!DB::one(
            'SELECT 1 FROM mpei_mail_messages m JOIN mpei_mail_folders f USING(user_id,mailbox_key,folder,uid_validity)
             WHERE m.user_id=? AND m.mailbox_key=? AND m.folder=? AND m.uid_validity=? AND m.uid=?',
            $key
        )) {
            throw new ApiError(404, 'MPEI_MAIL_MESSAGE', 'Письмо недоступно. Обновите список.');
        }
        DB::run(
            'UPDATE mpei_mail_messages SET visible=? WHERE user_id=? AND mailbox_key=? AND folder=? AND uid_validity=? AND uid=?',
            [(int) $visible, ...$key]
        );
        self::invalidateList(array_slice($key, 0, 3));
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
    private static function messageRow(array $key, bool $lock = false): ?array
    {
        return DB::one(
            'SELECT unread,visible FROM mpei_mail_messages WHERE user_id=? AND mailbox_key=? AND folder=? AND uid_validity=? AND uid=?'
                . ($lock ? ' FOR UPDATE' : ''),
            $key
        );
    }
    private static function saveEnvelopes(array $scope, int $validity, array $items, bool $compare = false): bool
    {
        if (!$items) return false;
        // Сравниваем только текущую порцию. Повторное шифрование даже тех же
        // заголовков создаёт другие байты и лишнюю запись InnoDB.
        $existing = [];
        if ($compare) {
            $marks = implode(',', array_fill(0, count($items), '?'));
            $existing = array_column(DB::all(
                "SELECT uid,unread,flagged,envelope FROM mpei_mail_messages
                 WHERE user_id=? AND mailbox_key=? AND folder=? AND uid_validity=? AND uid IN ($marks)",
                [...$scope, $validity, ...array_column($items, 'uid')]
            ), null, 'uid');
        }
        $rows = [];
        foreach ($items as $item) {
            $key = [...$scope, $validity, (int) $item['uid']];
            $envelope = array_diff_key($item, ['unread' => true, 'flagged' => true]);
            $row = $existing[$item['uid']] ?? null;
            if ($row && (int) $row['unread'] === (int) $item['unread']
                && (int) $row['flagged'] === (int) $item['flagged']
                && self::unseal($row['envelope'], $key) === $envelope) continue;
            $date = !empty($item['date']) ? strtotime($item['date']) : false;
            $rows[] = [
                ...$key,
                $date === false ? null : gmdate('Y-m-d H:i:s', $date),
                (int) $item['unread'],
                (int) $item['flagged'],
                self::seal($envelope, $key),
            ];
        }
        return DB::insertRows(
            'INSERT INTO mpei_mail_messages(user_id,mailbox_key,folder,uid_validity,uid,received_at,unread,flagged,envelope)',
            $rows,
            'AS incoming ON DUPLICATE KEY UPDATE received_at=incoming.received_at,
             unread=incoming.unread,flagged=incoming.flagged,envelope=incoming.envelope'
        ) > 0;
    }
    private static function seal(array $value, array $key): string
    {
        return Crypto::encryptCache(json_encode(['key' => $key, 'value' => $value], JSON_THROW_ON_ERROR | JSON_INVALID_UTF8_SUBSTITUTE));
    }
    public static function exportEnvelopes(string $user): \Generator
    {
        $query = DB::stream(
            'SELECT mailbox_key,folder,uid_validity,uid,envelope,unread,flagged,visible
        FROM mpei_mail_messages WHERE user_id=?',
            [$user]
        );
        foreach ($query as $row) {
            $key = [
                $user,
                $row['mailbox_key'],
                $row['folder'],
                (int) $row['uid_validity'],
                (int) $row['uid'],
            ];
            yield self::unseal($row['envelope'], $key) + [
                'folder' => $row['folder'],
                'unread' => (bool) $row['unread'],
                'flagged' => (bool) $row['flagged'],
                'visible' => (bool) $row['visible'],
            ];
        }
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
