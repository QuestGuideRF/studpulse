<?php
declare(strict_types=1);
namespace StudPulse\Http;
use StudPulse\Database\DB;
use StudPulse\Bars\{AcademicWatch, BarsJournal};
use StudPulse\Domain\{Input, Notices};
use StudPulse\Integrations\WebPush;
use StudPulse\Integrations\{MpeiMailbox, MpeiMailConnections};
use StudPulse\Security\{Auth, Crypto, RateLimit};
/**
 * Обслуживает ленту уведомлений и операции с подписками Web Push.
 */
final class NotificationController
{
    public function list(Auth $a): array
    {
        [$limit, $cursor] = Input::page();
        [$where, $params] = $this->visible($a);
        if ($cursor) {
            $anchor = DB::one(
                'SELECT created_at FROM notifications WHERE recipient_user_id=? AND id=?',
                [$a->user['id'], $cursor]
            );
            if ($anchor) {
                $where .= ' AND (n.created_at<? OR (n.created_at=? AND n.id<?))';
                array_push($params, $anchor['created_at'], $anchor['created_at'], $cursor);
            }
        }
        if (!empty($_GET['type'])) {
            $where .= ' AND n.type=?';
            $params[] = Input::text($_GET, 'type', 40);
        }
        if (($_GET['unread'] ?? '') === '1') {
            $where .= ' AND n.read_at IS NULL';
        }
        $rows = DB::all(
            "SELECT n.*," . Notices::journalDateSql() . " AS journal_date FROM notifications n WHERE $where ORDER BY n.created_at DESC,n.id DESC LIMIT " . ($limit + 1),
            $params
        );
        $more = count($rows) > $limit;
        if ($more) {
            array_pop($rows);
        }
        foreach ($rows as &$row) {
            if ($row['type'] === 'ntb_return') {
                $row['body'] = 'Срок и издание доступны в разделе «Мои книги».';
            }
            if (
                $row['type'] === 'mpei_mail'
                && preg_match(
                    '/^mpei-mail:([a-f0-9]{64}):([0-9]{1,10}):([0-9]{1,10})$/D',
                    $row['dedupe_key'],
                    $match
                )
            ) {
                $row['mailQuery'] = ['mailbox' => $match[1], 'validity' => $match[2], 'uid' => $match[3]];
                if (!empty($row['received_at'])) {
                    $row['receivedAt'] = gmdate('c', strtotime($row['received_at'] . ' UTC'));
                }
            }
            $row['destination'] = Notices::destination($row);
            if ($row['type'] === 'ntb_return') {
                $row['destination'] = ['/library?tab=mine', 'Мои книги'];
                unset($row['related_type'], $row['related_id'], $row['dedupe_key']);
            }
            unset($row['journal_date'], $row['deleted_at']);
        }
        unset($row);
        $result = ['items' => $rows, 'categories' => Notices::CATEGORIES, 'nextCursor' => $more ? end($rows)['id'] : null];
        if (($_GET['counts'] ?? '') === '1') {
            $result['unread'] = $this->unread($a);
            $filtered = $cursor || !empty($_GET['type']) || ($_GET['unread'] ?? '') === '1';
            $result['hasNotifications'] = $rows !== [] || (
                $filtered && ($result['unread']['count'] > 0 || $this->hasNotifications($a))
            );
        }
        return $result;
    }
    public function unread(Auth $a): array
    {
        [$where, $params] = $this->visible($a);
        $user = $a->user['id'];
        $count = "SELECT COUNT(*) AS total FROM notifications n WHERE $where AND n.read_at IS NULL";
        $result = ['count' => 0, 'mailCount' => null, 'mailNotices' => [], 'gradeNotices' => []];
        if ($a->apiToken || !$a->session) {
            $result['count'] = (int) DB::one($count, $params)['total'];
            return $result;
        }
        // При запуске учебной вкладки клиент заполняет меню вместе со счётчиками после показа данных.
        if (($_GET['journal'] ?? '') === '1') {
            $group = $a->membership['canonical_code'] ?? '';
            $result['menu'] = [
                'userId' => $user,
                'journal' => $a->publicJournal(),
                'journalHeadman' => $group !== '' ? BarsJournal::cachedHeadman($group) : null,
            ];
        }
        $mailbox = null;
        if (MpeiMailbox::available()) {
            try {
                if ($connection = MpeiMailConnections::find($a->session['id'])) {
                    [$login] = MpeiMailConnections::credentials($connection);
                    $mailbox = MpeiMailConnections::mailboxKey($login);
                }
            } catch (\RuntimeException | \JsonException | \SodiumException) {
                error_log('StudPulse MPEI mail: unread counter credentials unavailable.');
            }
        }
        // Отдельный LIMIT на каждый вид уведомлений. При пустой ленте сохраняем счётчики.
        $recent = static fn(string $type): string => "SELECT id,type,title,body,dedupe_key,created_at FROM notifications
            WHERE recipient_user_id=? AND read_at IS NULL AND $type
                AND created_at>=DATE_SUB(UTC_TIMESTAMP(6),INTERVAL 15 MINUTE)
                AND deleted_at IS NULL AND (expires_at IS NULL OR expires_at>UTC_TIMESTAMP(6))
            ORDER BY created_at DESC,id DESC LIMIT 5";
        $preview = $recent("type IN ('bars_grade','bars_retake','bars_grade_change')");
        $params[] = $user;
        $inbox = '';
        if ($mailbox !== null) {
            $preview = "($preview) UNION ALL (" . $recent("type='mpei_mail' AND dedupe_key LIKE ?") . ')';
            $inbox = "LEFT JOIN mpei_mail_folders f ON f.user_id=? AND f.mailbox_key=? AND f.folder='inbox'";
            array_push($params, $user, 'mpei-mail:' . $mailbox . ':%', $user, $mailbox);
        }
        $mailCount = $mailbox === null ? 'NULL' : 'f.unread_total';
        array_unshift($params, $user, $a->session['id']);
        $rows = DB::all(
            "SELECT EXISTS(SELECT 1 FROM push_subscriptions WHERE user_id=? AND session_id=? AND enabled=1) AS push_enabled,
             c.total,$mailCount AS mail_count,r.id,r.type,r.title,r.body,r.dedupe_key
             FROM ($count) c LEFT JOIN ($preview) r ON TRUE $inbox ORDER BY r.created_at DESC,r.id DESC",
            $params
        );
        $result['pushEnabled'] = (bool) $rows[0]['push_enabled'];
        $result['count'] = (int) $rows[0]['total'];
        $result['mailCount'] = isset($rows[0]['mail_count']) ? (int) $rows[0]['mail_count'] : null;
        foreach ($rows as $row) {
            if ($row['id'] === null) {
                continue;
            }
            if ($row['type'] !== 'mpei_mail') {
                $result['gradeNotices'][] = ['id' => $row['id'], 'title' => $row['title'], 'body' => $row['body']];
                continue;
            }
            if (
                !preg_match(
                    '/^mpei-mail:([a-f0-9]{64}):([1-9][0-9]{0,9}):([1-9][0-9]{0,9})$/D',
                    $row['dedupe_key'],
                    $match
                )
            ) {
                continue;
            }
            $result['mailNotices'][] = [
                'id' => $row['id'],
                'sender' => trim(preg_replace('/\s*<[^<>]+>\s*$/u', '', $row['body']) ?? '') ?: $row['body'],
                'subject' => $row['title'],
                'mailQuery' => ['mailbox' => $match[1], 'validity' => $match[2], 'uid' => $match[3]],
            ];
        }
        return $result;
    }
    private function hasNotifications(Auth $auth): bool
    {
        [$where, $params] = $this->visible($auth);
        return (bool)DB::one("SELECT EXISTS(SELECT 1 FROM notifications n WHERE $where) AS has_notifications", $params)['has_notifications'];
    }

    private function visible(Auth $a, bool $includeExpired = false): array
    {
        $mail = $a->apiToken ? " AND n.type NOT IN ('mpei_mail','market','ntb_return')" : '';
        $active = $includeExpired ? "" : " AND (n.expires_at IS NULL OR n.expires_at>UTC_TIMESTAMP(6))";
        return [
            "n.recipient_user_id=? AND n.deleted_at IS NULL$active
            AND " . Notices::materialVisible('n', 'n.recipient_user_id') . "
            AND " . Notices::controlVisible('n') . "
            AND (n.type<>'journal' OR EXISTS(SELECT 1 FROM headman_class_drafts d
                WHERE d.id=n.related_id AND d.group_id=? AND d.term_id=? AND ? IN ('headman','deputy')))$mail",
            [
                $a->user['id'],
                $a->membership['group_id'] ?? '',
                $a->membership['term_id'] ?? '',
                $a->membership['role'] ?? '',
            ],
        ];
    }
    public function read(Auth $a, string $id): array
    {
        [$where, $params] = $this->visible($a);
        DB::run(
            "UPDATE notifications n SET n.read_at=COALESCE(n.read_at,UTC_TIMESTAMP(6)) WHERE n.id=? AND $where",
            [$id, ...$params]
        );
        return ['read' => true];
    }
    public function delete(Auth $a, string $id): array
    {
        $a->browserOnly();
        [$where, $params] = $this->visible($a, includeExpired: true);
        DB::run(
            "UPDATE notifications n SET n.deleted_at=UTC_TIMESTAMP(6),n.read_at=COALESCE(n.read_at,UTC_TIMESTAMP(6))
            WHERE n.id=? AND $where",
            [$id, ...$params]
        );
        return ['deleted' => true];
    }
    private function verifyBulkOwner(Auth $auth, Request $request): void
    {
        $auth->browserOnly();
        if (($request->body['ownerId'] ?? null) !== $auth->user['id']) {
            throw new ApiError(403, 'NOTIFICATIONS_OWNER', 'Аккаунт изменился. Откройте уведомления заново.');
        }
    }

    public function readAll(Auth $auth, Request $request): array
    {
        $this->verifyBulkOwner($auth, $request);
        [$where, $params] = $this->visible($auth);
        $updated = DB::run("UPDATE notifications n SET n.read_at=UTC_TIMESTAMP(6)
            WHERE $where AND n.read_at IS NULL", $params)->rowCount();
        return ['updated'=>$updated];
    }

    public function deleteAll(Auth $auth, Request $request): array
    {
        $this->verifyBulkOwner($auth, $request);
        [$where, $params] = $this->visible($auth, includeExpired: true);
        $deleted = DB::run("UPDATE notifications n SET n.deleted_at=UTC_TIMESTAMP(6),
            n.read_at=COALESCE(n.read_at,UTC_TIMESTAMP(6)) WHERE $where", $params)->rowCount();
        return ['deleted'=>$deleted];
    }

    public function refresh(Auth $a): array
    {
        $a->browserOnly();
        $user = $a->user['id'];
        RateLimit::check('notifications-refresh:' . $user, 2, 60);
        $bars = (new AcademicWatch())->check($a);
        return ['reminders' => Notices::dueReminders($user), 'bars' => $bars];
    }
    public function pushConfig(Auth $a, ?Request $r = null): array
    {
        $a->browserOnly();
        $endpoint = isset($r->body['endpoint']) ? Crypto::hash(WebPush::endpoint($r->body['endpoint'])) : null;
        $active = DB::one(
            'SELECT id FROM push_subscriptions WHERE user_id=? AND session_id=? AND enabled=1 AND (? IS NULL OR endpoint_hash=?) LIMIT 1',
            [$a->user['id'], $a->session['id'], $endpoint, $endpoint]
        );
        return ['publicKey' => WebPush::publicKey(), 'enabled' => $active !== null];
    }
    public function push(Auth $a, Request $r): array
    {
        $a->browserOnly();
        WebPush::publicKey();
        $endpoint = WebPush::endpoint($r->body['endpoint'] ?? null);
        $keys = WebPush::subscriptionKeys($r->body['keys'] ?? null);
        $hash = Crypto::hash($endpoint);
        DB::run(
            "INSERT INTO push_subscriptions(id,user_id,session_id,endpoint_hash,endpoint_ciphertext,keys_encrypted,subscribed_at) VALUES(?,?,?,?,?,?,UTC_TIMESTAMP(6)) AS incoming
            ON DUPLICATE KEY UPDATE subscribed_at=IF(push_subscriptions.user_id<>incoming.user_id OR push_subscriptions.enabled=0,incoming.subscribed_at,push_subscriptions.subscribed_at),
            keys_encrypted=IF(? OR push_subscriptions.user_id<>incoming.user_id,incoming.keys_encrypted,push_subscriptions.keys_encrypted),
            user_id=incoming.user_id,session_id=incoming.session_id,endpoint_ciphertext=incoming.endpoint_ciphertext,enabled=1",
            [
                DB::id(),
                $a->user['id'],
                $a->session['id'],
                $hash,
                Crypto::encrypt($endpoint),
                Crypto::encrypt(json_encode((object) $keys, JSON_THROW_ON_ERROR)),
                (int) (bool) $keys,
            ]
        );
        DB::run(
            'DELETE FROM push_subscriptions WHERE user_id=? AND session_id=? AND endpoint_hash<>? AND enabled=0',
            [$a->user['id'], $a->session['id'], $hash]
        );
        return ['enabled' => true];
    }
    public function disablePush(Auth $a, Request $r): array
    {
        $a->browserOnly();
        $endpoint = $r->body['endpoint'] ?? null;
        if ($endpoint === null) {
            DB::run(
                'DELETE FROM push_subscriptions WHERE user_id=? AND session_id=?',
                [$a->user['id'], $a->session['id']]
            );
        } else {
            DB::run(
                'DELETE FROM push_subscriptions WHERE user_id=? AND endpoint_hash=?',
                [$a->user['id'], Crypto::hash(WebPush::endpoint($endpoint))]
            );
        }
        return ['enabled' => false];
    }
    public function testPush(Auth $a, Request $r): array
    {
        $a->browserOnly();
        $endpoint = isset($r->body['endpoint']) ? WebPush::endpoint($r->body['endpoint']) : null;
        $hash = $endpoint !== null ? Crypto::hash($endpoint) : null;
        $params = [$a->user['id'], $a->session['id'], $hash, $hash];
        $devices = DB::all(
            'SELECT id,endpoint_ciphertext,keys_encrypted FROM push_subscriptions
            WHERE user_id=? AND session_id=? AND (? IS NULL OR endpoint_hash=?) AND enabled=1 LIMIT 2',
            $params
        );
        if (count($devices) > 1) {
            throw new ApiError(
                409,
                'PUSH_SELECT_DEVICE',
                'Откройте настройки заново, чтобы сайт выбрал подписку текущего браузера.'
            );
        }
        $device = $devices[0] ?? null;
        if (!$device) {
            throw new ApiError(409, 'PUSH_DISABLED', 'Включите Web Push на этом устройстве.');
        }
        RateLimit::check('push-test:' . $a->user['id'], 3, 60);
        $keys = WebPush::subscriptionKeys($r->body['keys'] ?? null);
        if ($endpoint !== null && $keys) {
            $cipher = Crypto::encrypt(json_encode($keys, JSON_THROW_ON_ERROR));
            DB::run(
                'UPDATE push_subscriptions SET keys_encrypted=? WHERE id=? AND endpoint_ciphertext=? AND session_id=? AND user_id=?',
                [
                    $cipher,
                    $device['id'],
                    $device['endpoint_ciphertext'],
                    $a->session['id'],
                    $a->user['id'],
                ]
            );
        }
        Notices::testPush($a->user['id'], $device['id'], $r->header('Idempotency-Key'));
        return ['message' => 'Тестовое уведомление поставлено в очередь'];
    }
}
