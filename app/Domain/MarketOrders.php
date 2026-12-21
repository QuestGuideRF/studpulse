<?php
declare(strict_types=1);
namespace StudPulse\Domain;
use StudPulse\Database\DB;
use StudPulse\Config;
final class MarketOrders
{
    public static function create(array $l, string $buyer, ? string $seller = null, ? string $key = null): array
    {
        $price = (int) $l['price'];
        $category = DB::one('SELECT name FROM market_categories WHERE id=? FOR SHARE', [$l['category_id']])['name'];
        $fileIds = array_column(MarketStorage::listingFiles($l['id']), 'id');
        $files = json_encode($fileIds, JSON_THROW_ON_ERROR);
        $id = $key ?? DB::id();
        DB::run("INSERT INTO market_orders(id,listing_id,kind,customer_user_id,performer_user_id,source_files,title,description,subject,
            category,price,due_at,duration_days,status)
            VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
            [$id, $l['id'], $l['kind'], $buyer, $seller, $files, $l['title'], $l['description'], $l['subject'], $category, $price,
            $l['due_at'] ?? gmdate('Y-m-d H:i:s', time() + 86400 * $l['duration_days']),
            $l['duration_days'], $seller ? 'awaiting_acceptance' : 'choosing']);
        DB::insertRows('INSERT INTO market_order_source_files(file_id,order_id)', array_map(
            static fn(string $file): array => [$file, $id], $fileIds));
        return self::get($id, true);
    }
    public static function choosing(string $listing): array
    {
        return DB::one("SELECT * FROM market_orders WHERE listing_id=? AND status='choosing' FOR UPDATE", [$listing]) ?? Market::changed();
    }
    public static function choose(string $buyer, string $response): array
    {
        $r = DB::one('SELECT listing_id FROM market_responses WHERE id=?', [$response]) ?? Market::unavailable();
        $l = Market::listing($r['listing_id'], true);
        if ($l['owner_user_id'] !== $buyer || $l['kind'] !== 'task' || $l['assignment'] !== 'manual') Market::unavailable();
        Market::available($l);
        $r = DB::one("SELECT applicant_user_id FROM market_responses WHERE id=? AND state='active' FOR UPDATE", [$response]) ?? Market::changed();
        Market::active($r['applicant_user_id']);
        return self::assign($l, self::choosing($l['id']), $r['applicant_user_id'], $response);
    }
    public static function assign(array $l, array $o, string $seller, ? string $response): array
    {
        MarketProfiles::requireProfiles($o['customer_user_id'], $seller);
        if ($o['status'] !== 'choosing' || $seller === $o['customer_user_id']) Market::changed();
        if (!DB::run("UPDATE market_listings SET state='assigned' WHERE id=? AND state='open'", [$l['id']])->rowCount()) Market::changed();
        DB::run("UPDATE market_responses SET state=IF(id=?,'selected','closed') WHERE listing_id=? AND state='active'", [$response, $l['id']]);
        DB::run('UPDATE market_orders SET response_id=?,performer_user_id=? WHERE id=?', [$response, $seller, $o['id']]);
        $o['performer_user_id'] = $seller;
        self::readers($o);
        self::move($o, $response ? $o['customer_user_id'] : $seller, 'assigned', 'negotiating', 'Исполнитель выбран. Можно согласовать порядок расчёта.');
        return ['id' => $o['id']];
    }
    public static function requestService(string $buyer, string $id, array $body, string $key): array
    {
        $h = hash('sha256',"$buyer:$key");
        $uuid = substr($h, 0, 8) . '-' . substr($h, 8, 4) . '-4' . substr($h, 13, 3) . '-a' . substr($h, 17, 3) . '-' . substr($h, 20, 12);
        if ($old = DB::one('SELECT listing_id FROM market_orders WHERE id=? AND customer_user_id=?', [$uuid, $buyer])) {
            if ($old['listing_id'] !== $id) Market::changed();
            return ['id' => $uuid];
        }
        $l = Market::listing($id, true);
        if ($l['owner_user_id'] === $buyer || $l['kind'] !== 'service') Market::unavailable();
        Market::available($l);
        Market::checkQuote($l, $body);
        MarketProfiles::requireProfiles($buyer, $l['owner_user_id']);
        $o = self::create($l, $buyer, $l['owner_user_id'], $uuid);
        self::event($o, $buyer, 'requested', 'Заказчик запросил услугу.');
        return ['id' => $uuid];
    }
    public static function readers(array $o): void
    {
        DB::insertRows('INSERT IGNORE INTO market_readers(order_id,user_id)', [[$o['id'], $o['customer_user_id']], [$o['id'], $o['performer_user_id']]]);
    }
    public static function get(string $id, bool $lock = false, bool $forChat = false): array
    {
        $columns = $forChat ? 'id,kind,status,customer_user_id,performer_user_id,accepted_at,support,version' : '*';
        return DB::one("SELECT $columns FROM market_orders WHERE id=?" . ($lock ? ' FOR UPDATE' : ''), [$id]) ?? Market::unavailable();
    }
    public static function participant(array $o, string $user): bool
    {
        return $user === $o['customer_user_id'] || ($user === $o['performer_user_id'] && ($o['status'] !== 'archived' || !self::draft($o)));
    }
    private static function draft(array $o): bool
    {
        if ($o['kind'] !== 'service' || $o['accepted_at'] !== null) return false;
        return $o['status'] !== 'archived' || !DB::one('SELECT 1 FROM market_readers WHERE order_id=? AND user_id=?',
            [$o['id'], $o['performer_user_id']]);
    }
    public static function record(string $user, string $id, bool $lock = false, bool $forChat = false): array
    {
        $o = self::get($id, $lock, $forChat);
        if (self::participant($o, $user)) return $o;
        if (in_array($user, [$o['customer_user_id'], $o['performer_user_id']], true) || MarketAdmin::level($user) < 2
            || !($o['status'] === 'disputed' || $o['support'] || ($o['status'] !== 'archived' && DB::one(
                'SELECT 1 FROM market_direct_terms WHERE order_id=? AND disputed=1' . ($lock ? ' FOR UPDATE' : ''), [$id])))) Market::unavailable();
        return $o;
    }
    public static function hasChat(array $o): bool
    {
        return $o['performer_user_id'] !== null && !self::draft($o);
    }
    public static function requireChat(array $o): void
    {
        if (!self::hasChat($o)) Market::unavailable();
    }
    public static function list(string $user, array $q): array
    {
        $chat = !empty($q['chats']);
        $role = $q['role'] ?? '';
        $args = [$user, $user];
        $where = "(o.customer_user_id=? OR (o.performer_user_id=? AND (o.status<>'archived' OR o.kind='task' OR o.accepted_at IS NOT NULL
            OR EXISTS(SELECT 1 FROM market_readers r WHERE r.order_id=o.id AND r.user_id=o.performer_user_id))))";
        if (in_array($role, ['customer', 'performer'], true)) { $where .=" AND o.{$role}_user_id=?"; $args[] = $user; }
        if (!empty($q['status'])) { $where .= ' AND o.status=?'; $args[] = Input::text($q, 'status', 32); }
        $fields = "o.id,o.listing_id,o.kind,o.title,o.status,o.price,o.due_at,o.review_at,
            o.customer_user_id,o.performer_user_id,b.display_name buyer,s.display_name seller";
        $from = "FROM market_orders o JOIN users b ON b.id=o.customer_user_id LEFT JOIN users s ON s.id=o.performer_user_id";
        if (!$chat) return Market::paginate("SELECT $fields $from WHERE $where ORDER BY o.updated_at DESC,o.id", $args, $q);
        array_unshift($args, $user);
        $page ="SELECT $fields,LEFT(e.comment,120) last_message,e.created_at last_at,e.seq last_seq,r.user_id reader,r.seen_seq
            $from JOIN market_readers r ON r.order_id=o.id AND r.user_id=?
            LEFT JOIN LATERAL (
                SELECT seq,comment,created_at FROM market_order_events x
                WHERE x.order_id=o.id AND (x.recipient IS NULL OR x.recipient=r.user_id)
                ORDER BY x.seq DESC LIMIT 1
            ) e ON TRUE WHERE $where ORDER BY e.seq DESC,o.id";
        return Market::paginate($page, $args, $q, static fn(string $sql): string =>
            "SELECT p.id,p.listing_id,p.kind,p.title,p.status,p.price,p.due_at,p.review_at,p.customer_user_id,
            p.performer_user_id,p.buyer,p.seller,p.last_message,p.last_at,
            (SELECT COUNT(*) FROM market_order_events x WHERE x.order_id=p.id AND x.seq>p.seen_seq
                AND NOT(x.actor_user_id <=> p.reader) AND (x.recipient IS NULL OR x.recipient=p.reader)) unread
            FROM ($sql) p ORDER BY p.last_seq DESC,p.id");
    }
    public static function actions(array $o, string $user): array
    {
        if (!self::participant($o, $user)) return [];
        $buyer = $o['customer_user_id'] === $user;
        $s = $o['status'];
        if ($s === 'completed') {
            $actions = [];
            if (!DB::one('SELECT id FROM market_reviews WHERE order_id=? AND author_user_id=?', [$o['id'], $user])) $actions[] = 'review';
            if (!$o['support'] && $o['warranty_until'] > gmdate('Y-m-d H:i:s')) $actions[] = 'support';
            return $actions;
        }
        if ($s === 'awaiting_acceptance') return $buyer ? ['cancel'] : ['accept', 'decline'];
        if (!in_array($s, ['negotiating', 'in_progress', 'revision', 'submitted'], true)) return [];
        $actions = ['dispute'];
        if ($s === 'negotiating' && !DB::one("SELECT 1 FROM market_direct_transfers WHERE order_id=? AND state<>'voided'
            UNION ALL SELECT 1 FROM market_direct_terms WHERE order_id=? AND disputed=1 LIMIT 1", [$o['id'], $o['id']])) $actions[] = 'cancel';
        if ($s === 'submitted' && $buyer) array_push($actions, 'complete', 'revision');
        if (in_array($s, ['in_progress', 'revision'], true)) {
            if (!$buyer) $actions[] = 'result';
            if (!$o['extension_by']) $actions[] = 'extend';
            elseif ($o['extension_by'] !== $user) array_push($actions, 'agree', 'reject');
        }
        return $actions;
    }
    public static function detail(string $user, string $id): array
    {
        $o = self::record($user, $id);
        $admin = !self::participant($o, $user);
        $o['actions'] = self::actions($o, $user);
        $o['chat'] = self::hasChat($o);
        $people = Market::people(array_filter([$o['customer_user_id'], $o['performer_user_id']]));
        $o['buyer'] = $people[$o['customer_user_id']] ?? [];
        $o['seller'] = $people[$o['performer_user_id']] ?? null;
        $o['files'] = ($o['kind'] === 'task' || $o['chat']) && ($admin || $user === $o['customer_user_id'] || $o['accepted_at'] || $o['status'] === 'archived') ?
            MarketStorage::snapshotFiles(json_decode($o['source_files'], true, 8, JSON_THROW_ON_ERROR)): [];
        $o['settlement'] = MarketPayments::details($o, $admin ? null: $user);
        unset($o['source_files']);
        if ($admin) {
            $o['events'] = DB::all("SELECT event,comment,status,actor_user_id,created_at FROM market_order_events WHERE order_id=? AND event<>'message' ORDER BY seq DESC LIMIT 100", [$id]);
        }
        return $o;
    }
    public static function event(array $o, ? string $actor, string $event, string $comment, ? string $recipient = null, ? string $reply = null): string
    {
        $id = DB::id();
        DB::run("INSERT INTO market_order_events(id,order_id,actor_user_id,event,status,comment,recipient,reply_to) VALUES(?,?,?,?,?,?,?,?)",
            [$id, $o['id'], $actor, $event, $o['status'], $comment, $recipient, $reply]);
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
        $recipients = $notifyActor ? $to : array_values(array_filter($to, static fn( ? string $user): bool => $user !== $actor));
        if (in_array($event, ['dispute', 'support', 'withdrawMark', 'paymentProblem'], true)) {
            $admins = array_column(DB::all("SELECT user_id FROM market_members WHERE role='admin' AND blocked=0"), 'user_id');
            $recipients = [...$recipients, ...array_diff([...$admins, Config::get('MARKET_OWNER_ID')], $to)];
        }
        Notices::marketFor($recipients, $title, $target, $o['id'], $id);
        return $id;
    }
    public static function move(array $o, ? string $actor, string $event, string $next, string $comment): string
    {
        $allowed = match ($o['status']) {
            'choosing' => ['negotiating', 'cancelled'],
            'awaiting_acceptance' => ['negotiating', 'cancelled'],
            'negotiating' => ['in_progress', 'disputed', 'cancelled'],
            'in_progress', 'revision' => ['submitted', 'disputed'],
            'submitted' => ['revision', 'completed', 'disputed'],
            'disputed' => ['completed', 'revision', 'cancelled', 'negotiating'],
            default => []
        };
        if (!in_array($next, $allowed, true)) Market::changed();
        $updated = DB::run("UPDATE market_orders SET status=?,version=version+1,extension_by=NULL,extension_at=NULL,
            review_at=IF(?='submitted',NOW(6)+INTERVAL 24 HOUR,NULL),
            accepted_at=IF(? IN ('in_progress','revision'),COALESCE(accepted_at,NOW(6)),accepted_at)
            WHERE id=? AND status=? AND version=?", [$next, $next, $next, $o['id'], $o['status'], $o['version']]);
        if (!$updated->rowCount()) Market::changed();
        $o['status'] = $next;
        return self::event($o, $actor, $event, $comment);
    }
    public static function action(string $user, string $id, array $b): array
    {
        $o = self::record($user, $id, true);
        $a = Input::text($b, 'action', 24);
        if (filter_var($b['version'] ?? null, FILTER_VALIDATE_INT) !== $o['version'] || !in_array($a, self::actions($o, $user), true)) Market::changed('Обновите заказ. Действие недоступно.');
        $reason = Input::text($b, 'comment', 4000, in_array($a, ['revision', 'result', 'dispute', 'review', 'support', 'decline'], true));
        switch ($a) {
            case 'cancel' :
            case 'decline' :
                self::cancel($o, $user, $a === 'decline' ? 'Исполнитель отклонил запрос.' : 'Заказ отменён.');
                break;
            case 'accept' :
                MarketProfiles::requireProfiles($o['customer_user_id'], $o['performer_user_id']);
                DB::run('UPDATE market_orders SET accepted_at=NOW(6),due_at=DATE_ADD(NOW(),INTERVAL duration_days DAY) WHERE id=?', [$id]);
                self::readers($o);
                self::move($o, $user, $a, 'negotiating', 'Исполнитель принял заказ. Можно согласовать порядок расчёта.');
                break;
            case 'complete' :
                self::finish($o, $user);
                break;
            case 'result' :
            case 'revision' :
            case 'dispute' :
                $next = match ($a) {'result' => 'submitted', 'dispute' => 'disputed', default => 'revision'};
                $event = self::move($o, $user, $a, $next, $reason);
                if ($a !== 'revision') MarketStorage::store($user, $a === 'result' ? 'result' : 'evidence', null, $id, $event, $b);
                break;
            case 'support' :
                DB::run('UPDATE market_orders SET support=1,version=version+1 WHERE id=?', [$id]);
                $event = self::event($o, $user, 'support', $reason);
                MarketStorage::store($user, 'evidence', null, $id, $event, $b);
                break;
            case 'extend' :
                $date = Market::date($b['dueAt'] ?? null);
                if ($date <= $o['due_at'] || strtotime($date . ' UTC') > time() + 366 * 86400) {
                    Market::invalid('Укажите более поздний срок в пределах года.');
                }
                DB::run('UPDATE market_orders SET extension_by=?,extension_at=?,version=version+1 WHERE id=?', [$user, $date, $id]);
                self::event($o, $user, $a, 'Предложено продление до ' . $date . ' UTC.');
                break;
            case 'agree' :
            case 'reject' :
                if ($a === 'agree' && strtotime($o['extension_at'] . ' UTC') <= time()) Market::changed();
                DB::run('UPDATE market_orders SET due_at=IF(?=1,extension_at,due_at),extension_by=NULL,extension_at=NULL,version=version+1 WHERE id=?', [(int) ($a === 'agree'), $id]);
                self::event($o, $user, $a, $a === 'agree' ? 'Срок продлён до ' . $o['extension_at'] . ' UTC.' : 'Продление отклонено.');
                break;
            case 'review' :
                $rating = filter_var($b['rating'] ?? null, FILTER_VALIDATE_INT);
                if ($rating < 1 || $rating > 5) Market::invalid('Оцените заказ от 1 до 5.');
                MarketPayments::rejectContactText($reason);
                $target = $user === $o['customer_user_id'] ? $o['performer_user_id'] : $o['customer_user_id'];
                DB::run('INSERT INTO market_reviews(id,order_id,author_user_id,target_user_id,rating,comment) VALUES(?,?,?,?,?,?)',
                    [DB::id(), $id, $user, $target, $rating, $reason]);
                self::event($o, $user, $a, 'Оставлен отзыв.');
        }
        return ['id' => $id];
    }
    /** Вызывается при удалении аккаунта внутри транзакции с заблокированной записью пользователя. */
    public static function eraseMember(string $user): void
    {
        $orders = DB::all("SELECT o.id,o.listing_id,o.kind,o.status,o.version,o.customer_user_id,o.performer_user_id,o.support,
            t.agreed_at,t.refund_agreed,
            EXISTS(SELECT 1 FROM market_direct_transfers x WHERE x.order_id=o.id AND x.state<>'voided') has_transfers,
            (SELECT COALESCE(SUM(x.amount),0) FROM market_direct_transfers x
                WHERE x.order_id=o.id AND x.phase<>'refund' AND x.state='confirmed') received,
            EXISTS(SELECT 1 FROM market_direct_transfers x WHERE x.order_id=o.id AND x.phase='refund' AND x.state='confirmed') returned,
            o.price FROM market_orders o LEFT JOIN market_direct_terms t ON t.order_id=o.id
            WHERE (o.customer_user_id=? OR o.performer_user_id=?)
              AND o.status IN ('choosing','awaiting_acceptance','negotiating','in_progress','revision','submitted','disputed','completed','cancelled')
            ORDER BY o.id FOR UPDATE OF o", [$user, $user]);
        foreach ($orders as $order) {
            $id = $order['id'];
            $status = $order['status'];
            $reason = 'Один из участников удалил аккаунт.';
            if (in_array($status, ['choosing', 'awaiting_acceptance'], true)
                || ($status === 'negotiating' && !$order['has_transfers'])) {
                self::cancel($order, $user, $reason);
            } elseif (in_array($status, ['negotiating', 'in_progress', 'revision', 'submitted'], true)) {
                self::move($order, $user, 'dispute', 'disputed', $reason . ' История и материалы сохранены.');
            } elseif (in_array($status, ['completed', 'cancelled'], true) && !$order['support'] &&
                (($order['refund_agreed'] && !$order['returned'])
                    || (!$order['refund_agreed'] && $order['received'] < $order['price'] &&
                        ($order['has_transfers'] || ($status === 'completed' && $order['agreed_at']))))) {
                DB::run('UPDATE market_orders SET support=1,version=version+1 WHERE id=?', [$id]);
                self::event($order, $user, 'support', $reason . ' Отметки о расчётах сохранены.');
            }
        }
        DB::run('DELETE s FROM market_order_shares s JOIN market_orders o ON o.id=s.order_id
            WHERE o.customer_user_id=? OR o.performer_user_id=?', [$user, $user]);
    }
    private static function finish(array $o, ? string $actor): void
    {
        if ($o['status'] !== 'submitted') Market::changed();
        DB::run('UPDATE market_orders SET completed_at=NOW(6),warranty_until=NOW(6)+INTERVAL 48 HOUR WHERE id=?', [$o['id']]);
        self::move($o, $actor, 'complete', 'completed', $actor ? 'Заказчик подтвердил результат.' : 'Проверка завершена автоматически через 24 часа.');
    }
    private static function cancel(array $o, string $user, string $comment): void
    {
        self::move($o, $user, 'cancel', 'cancelled', $comment);
        DB::run('DELETE FROM market_order_shares WHERE order_id=?', [$o['id']]);
        if ($o['kind'] !== 'task' || $o['status'] === 'choosing') return;
        $listing = Market::listing($o['listing_id'], true);
        if ($listing['state'] !== 'assigned') return;
        $open = strtotime($listing['due_at'] . ' UTC') > time() && DB::one("SELECT id FROM users WHERE id=? AND status='active'", [$o['customer_user_id']]);
        DB::run('UPDATE market_listings SET state=?,revision=revision+1 WHERE id=?', [$open ? 'open' : 'closed', $listing['id']]);
        if ($open) self::create($listing, $o['customer_user_id']);
    }
    public static function tick(): void
    {
        $stop = microtime(true) + 4;
        $batch = DB::all("SELECT id FROM market_orders WHERE status='submitted' AND review_at<=NOW(6) ORDER BY review_at,id LIMIT 40");
        foreach ($batch as ['id' => $last]) {
            if (microtime(true) >= $stop) break;
            DB::transaction(static function() use ($last) {
                $o = self::get($last, true);
                if ($o['status'] === 'submitted' && strtotime($o['review_at'] . ' UTC') <= time()) self::finish($o, null);
            });
        }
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
}
