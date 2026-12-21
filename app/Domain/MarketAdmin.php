<?php
declare(strict_types=1);
namespace StudPulse\Domain;
use StudPulse\Config;
use StudPulse\Database\DB;
use StudPulse\Http\ApiError;
final class MarketAdmin
{
    public static function level(string $user, bool $lock = false): int
    {
        $m = Market::member($user, $lock);
        return $m['blocked'] ? 0 : match ($m['role']) {'owner' => 3, 'admin' => 2, 'moderator' => 1, default => 0};
    }
    public static function require(string $user, int $level, bool $lock = false): void
    {
        if (self::level($user, $lock) < $level) throw new ApiError(403, 'MARKET_ADMIN', 'Недостаточно прав.');
    }
    private static function stats(array $q): array
    {
        $today = new \DateTimeImmutable('today', new \DateTimeZone('Europe/Moscow'));
        $from = match ($q['period'] ?? '') {
            'day' => $today, 'week' => $today->modify('-6 days'), 'month' => $today->modify('-29 days'),
            'custom' => Input::day($q['from'] ?? null), default => $today->setDate(2000, 1, 1)
        };
        $to = ($q['period'] ?? '') === 'custom' ? Input::day($q['to'] ?? null): $today;
        if ($to < $from) Market::invalid('Проверьте даты.');
        $range = [gmdate('Y-m-d H:i:s', $from->getTimestamp()), gmdate('Y-m-d H:i:s', $to->modify('+1 day')->getTimestamp())];
        $stats = DB::one("SELECT COUNT(*) orders_count,
            COALESCE(SUM(status IN ('awaiting_acceptance','negotiating','in_progress','revision','submitted')),0) active_count,
            COALESCE(SUM(status='completed'),0) completed,COALESCE(SUM(status='cancelled'),0) cancelled,
            COALESCE(SUM(price),0) declared
            FROM market_orders WHERE status<>'archived' AND performer_user_id IS NOT NULL AND created_at>=? AND created_at<?", $range);
        $stats += DB::one("SELECT COUNT(DISTINCT e.order_id) disputes FROM market_order_events e
            WHERE e.event IN ('dispute','paymentProblem','withdrawMark') AND e.created_at>=? AND e.created_at<?", $range);
        $stats += DB::one("SELECT COALESCE(SUM(t.state IN ('sent','disputed')),0) unconfirmed,
            COALESCE(SUM(IF(t.state='confirmed' AND t.phase<>'refund',t.amount,0)),0) marked
            FROM market_direct_transfers t JOIN market_orders o ON o.id=t.order_id WHERE o.created_at>=? AND o.created_at<?", $range);
        $stats['categories'] = DB::all("SELECT category,COUNT(*) orders_count FROM market_orders
            WHERE status<>'archived' AND performer_user_id IS NOT NULL AND created_at>=? AND created_at<?
            GROUP BY category ORDER BY orders_count DESC,category LIMIT 5", $range);
        $stats['users_active'] = DB::one('SELECT COUNT(*) n FROM market_members WHERE seen_at>=? AND seen_at<?', $range)['n'];
        return $stats;
    }
    public static function panel(string $user, array $q): array
    {
        $tab = Input::text($q, 'tab', 24, false) ?: 'queue';
        self::require($user, in_array($tab, ['queue', 'listings', 'categories', 'reviews', 'reports'], true) ? 1 : 2);
        if ($tab === 'stats') return self::stats($q);
        $params = [];
        $sql = match ($tab) {
            'users' => "SELECT u.id,u.display_name,COALESCE(m.role,'student') role,m.blocked FROM users u
                LEFT JOIN market_members m ON m.user_id=u.id WHERE u.provider='bars' AND u.university_verified_at IS NOT NULL AND u.status='active'
                AND (LOCATE(?,u.display_name)>0 OR u.id=?) ORDER BY m.role DESC,u.display_name,u.id",
            'queue', 'listings' => "SELECT l.id,l.title,l.revision,l.state,l.price,c.name category,c.state category_state FROM market_listings l
                JOIN market_categories c ON c.id=l.category_id WHERE " . ($tab === 'queue' ? "l.state='pending'" : "l.state<>'deleted'") . " ORDER BY l.updated_at DESC,l.id",
            'categories' => "SELECT id,state,name FROM market_categories WHERE state<>'merged' ORDER BY state,name",
            'orders', 'disputes' => "SELECT o.id,o.title,o.status,o.price,o.support,o.version,o.updated_at,COALESCE(t.disputed,0) payment_disputed
                FROM market_orders o LEFT JOIN market_direct_terms t ON t.order_id=o.id" .
                ($tab === 'disputes' ? " WHERE (o.status='disputed' OR o.support=1 OR (o.status<>'archived' AND t.disputed=1))" : "") . " ORDER BY o.updated_at DESC,o.id",
            'reviews' => "SELECT r.*,u.display_name name FROM market_reviews r JOIN users u ON u.id=r.author_user_id ORDER BY r.created_at DESC,r.id",
            'reports' => "SELECT p.*,r.comment,r.published,l.title,(SELECT COUNT(DISTINCT x.user_id) FROM market_reports x WHERE x.kind=p.kind AND x.target=p.target AND x.created_at>=NOW()-INTERVAL 7 DAY) reports_count FROM market_reports p LEFT JOIN market_reviews r ON p.kind='review' AND r.id=p.target
                LEFT JOIN market_listings l ON p.kind='listing' AND l.id=p.target WHERE p.closed_at IS NULL ORDER BY p.created_at,p.id",
            'audit' => "SELECT a.*,IF(a.chain_seq=1,REPEAT('0',64),p.signature) predecessor FROM market_audit a
                LEFT JOIN market_audit p ON p.chain_seq=a.chain_seq-1 ORDER BY a.id DESC",
            default => Market::unavailable()
        };
        if ($tab === 'users') $params = array_fill(0, 2, Input::text($q, 'q', 120, false));
        $page = Market::paginate($sql, $params, $q);
        if ($tab === 'users') foreach ($page['items'] as &$row) if (strtolower($row['id']) === strtolower(Config::get('MARKET_OWNER_ID'))) $row['role'] = 'owner';
        if ($tab === 'audit') {
            foreach ($page['items'] as &$entry) {
                $entry['verified'] = MarketAudit::validAudit($entry);
                unset($entry['signature'], $entry['predecessor'], $entry['previous_signature']);
            }
            $page['intact'] = MarketAudit::auditCheckpoint()['intact'];
        }
        return $page;
    }
    public static function command(string $user, array $b): array
    {
        $a = Input::text($b, 'action', 30);
        $level = match ($a) {'role' => 3, 'publish', 'reject', 'hide', 'review', 'closeReport' => 1, default => 2};
        self::require($user, $level, true);
        $id = Input::id($b['id'] ?? null);
        if ($id) $id = strtolower($id);
        if (!$id && !in_array($a, ['category'], true)) Market::invalid('Укажите объект.');
        $reason = Input::text($b, 'reason', 500, in_array($a, ['reject', 'hide', 'block', 'resolve', 'resolvePayment', 'settlementNote', 'supportClose', 'message', 'closeReport'], true));
        $value = Input::text($b, 'value', 100, false);
        switch ($a) {
            case 'role' :
            case 'block' :
                if ($id === strtolower($user)) Market::unavailable();
                $m = Market::member($id, true);
                if ($m['role'] === 'owner' || ($m['role'] === 'admin' && self::level($user) < 3)) Market::unavailable();
                DB::run('INSERT IGNORE INTO market_members(user_id) VALUES(?)', [$id]);
                if ($a === 'role') {
                    if (!in_array($value, ['admin', 'moderator', 'student'], true)) Market::invalid('Неизвестная роль.');
                    DB::run('UPDATE market_members SET role=? WHERE user_id=?', [$value, $id]);
                } else {
                    DB::run('UPDATE market_members SET blocked=? WHERE user_id=?', [(int) ($value === '1'), $id]);
                }
                $notice = DB::id();
                Notices::market($id, $a === 'role' ? 'Изменены права в СтудМаркете' : 'Изменён доступ к СтудМаркету',
                    'marketSettings', $notice, $notice);
                break;
            case 'publish' :
            case 'hide' :
            case 'reject' :
                $l = Market::listing($id, true);
                if ($l['revision'] !== Input::revision($b) || ($a === 'hide' ? $l['state'] !== 'open' : $l['state'] !== 'pending')) Market::changed();
                if ($l['owner_user_id'] === $user && self::level($user) < 3) Market::unavailable();
                if ($a === 'publish') {
                    $l['state'] = 'open';
                    Market::available($l);
                    if ($l['kind'] === 'task') {
                        MarketOrders::create($l, $l['owner_user_id']);
                        Notices::marketNewTask($l['owner_user_id'], $id);
                    }
                } else Market::closeOffers($id);
                DB::run('UPDATE market_listings SET state=?,reason=?,revision=revision+1 WHERE id=?', [$a === 'publish' ? 'open' : 'rejected', $reason, $id]);
                Notices::market($l['owner_user_id'], $a === 'publish' ? 'Объявление опубликовано' : 'Объявление снято с публикации', 'marketListing', $id, DB::id());
                break;
            case 'category' :
            case 'rename' :
                $id = Market::category(Input::text($b, 'value', 80), null, $a === 'rename' ? $id : null);
                break;
            case 'categoryState' :
            case 'merge' :
                DB::one('SELECT id FROM market_category_lock WHERE id=1 FOR UPDATE');
                $cat = DB::one("SELECT * FROM market_categories WHERE id=? AND state<>'merged' FOR UPDATE", [$id]) ?? Market::unavailable();
                if ($a === 'merge') {
                    $target = strtolower(Input::id($value) ?? '');
                    if ($target === $id || !DB::one("SELECT id FROM market_categories WHERE id=? AND state='open' FOR UPDATE", [$target])) Market::invalid('Выберите другую активную категорию.');
                    DB::run('UPDATE market_listings SET category_id=?,revision=revision+1 WHERE category_id=?', [$target, $id]);
                    DB::run("UPDATE market_categories SET merged_into=?,state='merged' WHERE id=? OR merged_into=?", [$target, $id, $id]);
                } else {
                    if (!in_array($value, ['open', 'hidden'], true)) Market::invalid('Неизвестный статус категории.');
                    DB::run('UPDATE market_categories SET state=? WHERE id=?', [$value, $id]);
                }
                break;
            case 'review' :
                $review = DB::one('SELECT author_user_id,target_user_id FROM market_reviews WHERE id=? FOR UPDATE', [$id]) ?? Market::unavailable();
                if (in_array($user, $review, true)) Market::unavailable();
                DB::run('UPDATE market_reviews SET published=? WHERE id=?', [(int) ($value === '1'), $id]);
                break;
            case 'closeReport' :
                if (!DB::run('UPDATE market_reports SET closed_at=NOW(6) WHERE id=? AND closed_at IS NULL', [$id])->rowCount()) Market::changed();
                break;
            case 'message' :
            case 'settlementNote' :
            case 'resolve' :
            case 'resolvePayment' :
            case 'supportClose' :
                MarketPayments::rejectContactText($reason);
                $o = MarketOrders::record($user, $id, true);
                if (MarketOrders::participant($o, $user)) Market::unavailable();
                if ($a === 'message') {
                    if (!in_array($value, [$o['customer_user_id'], $o['performer_user_id']], true)) Market::unavailable();
                    MarketOrders::event($o, $user, 'admin', $reason, $value);
                } elseif ($a === 'settlementNote') {
                    MarketOrders::event($o, $user, 'resolve', 'Предложение администрации. ' . $reason);
                } elseif ($a === 'resolvePayment') {
                    if (filter_var($b['version'] ?? null, FILTER_VALIDATE_INT) !== $o['version']) Market::changed();
                    MarketPayments::resolve($o, $user, $value, $reason);
                } elseif ($a === 'supportClose' && $o['support']) {
                    DB::run('UPDATE market_orders SET support=0,version=version+1 WHERE id=?', [$id]);
                    MarketOrders::event($o, $user, 'resolve', $reason);
                } else {
                    if ($a !== 'resolve' || $o['status'] !== 'disputed' || (int) ($b['version'] ?? 0) !== $o['version']) Market::changed();
                    $label = match ($value) {'completed' => 'Работа завершена', 'revision' => 'Доработка', 'cancelled' => 'Заказ отменён',
                        'negotiating' => 'Продолжить согласование', default => Market::invalid('Выберите решение.')};
                    if ($value === 'completed') DB::run('UPDATE market_orders SET completed_at=NOW(6),warranty_until=NOW(6)+INTERVAL 48 HOUR WHERE id=?', [$id]);
                    if ($value === 'cancelled') DB::run('DELETE FROM market_order_shares WHERE order_id=?', [$id]);
                    MarketOrders::move($o, $user, 'resolve', $value,"$label. $reason");
                }
                break;
            default : Market::invalid('Неизвестная операция.');
        }
        MarketAudit::audit($user, 'admin.' . $a, $id ?? 'settings', ['value' => $value, 'reason' => $a === 'message' ? '' : $reason]);
        return ['ok' => true];
    }
}
