<?php
declare(strict_types=1);
namespace StudPulse\Domain;
use StudPulse\Database\DB;
final class MarketPayments
{
    private const PATTERNS = ['prepay', 'after', 'partial', 'cash', 'custom'];
    private const METHODS = ['sbp', 'card', 'cash', 'other'];
    public static function details(array $order, ? string $user, bool $lock = false): ? array
    {
        if (!$order['performer_user_id'] || $order['status'] === 'archived') return null;
        $locking = $lock ? ' FOR UPDATE' : '';
        $terms = DB::one('SELECT * FROM market_direct_terms WHERE order_id=?' . $locking, [$order['id']]);
        if (!$terms && in_array($order['status'], ['cancelled', 'completed'], true)) return null;
        if ($terms && $terms['proposal'] !== null) $terms['proposal'] = json_decode($terms['proposal'], true, 8, JSON_THROW_ON_ERROR);
        $history = DB::all('SELECT phase,attempt,amount,state,sent_at,confirmed_at FROM market_direct_transfers WHERE order_id=?
            ORDER BY phase,attempt' . $locking, [$order['id']]);
        $transfers = array_column(array_filter($history, static fn(array $row): bool => $row['state'] !== 'voided'), null, 'phase');
        $pending = self::pending($transfers);
        $received = 0;
        foreach ($transfers as $phase => $entry) {
            if ($phase !== 'refund' && $entry['state'] === 'confirmed') $received += (int) $entry['amount'];
        }
        $state = match (true) {
            !empty($terms['disputed']) => 'contested',
            ($transfers['refund']['state'] ?? null) === 'confirmed' => 'returned',
            !empty($terms['refund_agreed']) => 'refund_agreed',
            empty($terms['agreed_at']) => 'unagreed',
            $received === $order['price'] => 'confirmed',
            $pending !== null => 'sent',
            $received > 0 => 'partial',
            default => 'awaiting',
        };
        $available = [];
        $hasShare = $ownShare = false;
        if ($user !== null) {
            $other = $user === $order['customer_user_id'] ? $order['performer_user_id'] : $order['customer_user_id'];
            $people = array_column(DB::all("SELECT u.id,p.user_id IS NOT NULL AND s.owner_id IS NOT NULL shared
                FROM users u LEFT JOIN market_contact_profiles p ON p.user_id=u.id
                LEFT JOIN market_order_shares s ON s.order_id=? AND s.owner_id=u.id
                WHERE u.id IN (?,?) AND u.status='active'", [$order['id'], $other, $user]), null, 'id');
            $available = self::available($order, $user, $terms, $transfers, $pending, $received, isset($people[$other]));
            if ($order['status'] !== 'cancelled') {
                $hasShare = !empty($people[$other]['shared']);
                $ownShare = !empty($people[$user]['shared']);
            }
        }
        return ['state' => $state, 'terms' => $terms, 'transfers' => $history, 'received' => $received,
            'resolution' => $user === null && !empty($terms['disputed']) ? ($pending ? ['void', 'awaitReceipt'] : ['resume']): [],
            'remaining' => max(0, $order['price'] - $received), 'canReveal' => $hasShare, 'canRevoke' => $ownShare, 'actions' => $available];
    }
    private static function pending(array $transfers): ? array
    {
        foreach ($transfers as $entry) if (in_array($entry['state'], ['sent', 'disputed'], true)) return $entry;
        return null;
    }
    private static function available(array $o, string $u, ? array $terms, array $transfers, ? array $pending, int $received, bool $peerActive): array
    {
        if (!MarketOrders::participant($o, $u) || in_array($o['status'], ['choosing', 'awaiting_acceptance'], true)) return [];
        $buyer = $u === $o['customer_user_id'];
        $phase = $pending['phase'] ?? null;
        $disputed = !empty($terms['disputed']);
        $actions = [];
        if ($phase !== null) {
            if ($buyer === ($phase === 'refund')) {
                $actions[$buyer ? 'refundReceived' : 'received'] = $phase;
                if (!$disputed) $actions['paymentProblem'] = true;
            } elseif (!$disputed) {
                $actions['withdrawMark'] = $phase;
            }
        }
        if (!$peerActive) return $actions;
        if (!empty($terms['refund_agreed'])) {
            if ($disputed) return $actions;
            if (!isset($transfers['refund']) && !$buyer) $actions['refundSent'] = 'refund';
            return $actions;
        }
        if ($o['status'] === 'cancelled' && !$transfers) return [];
        $canReport = $o['status'] !== 'completed' || $o['support'] || $o['warranty_until'] > gmdate('Y-m-d H:i:s') || $received < $o['price'];
        if ($canReport && !$disputed) $actions['paymentProblem'] = true;
        if ($o['status'] !== 'cancelled' && $phase === null && $received < $o['price'] && empty($terms['refund_by']) && !$disputed && $o['status'] !== 'disputed') {
            $actions['proposeTerms'] = true;
            if (!empty($terms['proposal']) && $terms['proposal']['by'] !== $u) $actions['acceptTerms'] = true;
        }
        if (!empty($terms['refund_by']) && $terms['refund_by'] !== $u && $phase === null) $actions['acceptRefund'] = true;
        if ($received > 0 && $phase === null && ($o['status'] === 'disputed' || $o['support'] || $disputed || $o['status'] === 'cancelled')) $actions['proposeRefund'] = true;
        if ($buyer && !empty($terms['agreed_at']) && !$disputed && empty($terms['refund_by'])
            && !in_array($o['status'], ['disputed', 'cancelled'], true) && $phase === null) {
            $phase = ($terms['advance'] > 0 && !isset($transfers['advance'])) ? 'advance' : 'final';
            if (!isset($transfers[$phase]) && $received < $o['price'] &&
                ($phase === 'advance' || $o['status'] === 'completed' || $terms['pattern'] === 'custom')) $actions['sent'] = $phase;
        }
        if ($o['status'] === 'negotiating' && !empty($terms['agreed_at']) && !$buyer
            && !$disputed && empty($terms['refund_by']) && $received >= $terms['advance']) $actions['startWork'] = true;
        return $actions;
    }
    public static function action(string $user, string $id, array $body): array
    {
        $o = MarketOrders::get($id, true);
        if (!$o['performer_user_id'] || !MarketOrders::participant($o, $user)) Market::unavailable();
        if ($o['version'] !== filter_var($body['version'] ?? null, FILTER_VALIDATE_INT)) Market::changed('Заказ изменился. Обновите страницу.');
        $details = self::details($o, $user, true);
        if (!$details) Market::changed('В этом заказе нет согласуемых расчётов.');
        $terms = $details['terms'];
        $action = Input::text($body, 'action', 30);
        $allowed = $details['actions'][$action] ?? null;
        if (!$allowed) Market::changed('Эта отметка сейчас недоступна.');
        $pending = self::pending($details['transfers']);
        $latest = array_column($details['transfers'], null, 'phase');
        $detail = '';
        switch ($action) {
            case 'proposeTerms' :
                MarketProfiles::requireProfiles($o['customer_user_id'], $o['performer_user_id']);
                $pattern = Input::text($body, 'pattern', 12);
                $method = Input::text($body, 'method', 10);
                if (!in_array($pattern, self::PATTERNS, true) || !in_array($method, self::METHODS, true)
                    || ($pattern === 'cash' && $method !== 'cash')) Market::invalid('Выберите порядок и способ расчёта.');
                $advance = match ($pattern) {
                    'prepay' => $o['price'], 'partial' => Market::price($body['advance'] ?? null, 1),
                    default => 0,
                };
                if ($pattern === 'partial' && $advance >= $o['price']) Market::invalid('Предоплата должна быть меньше стоимости заказа.');
                if ($details['received'] > 0 && ($pattern !== $terms['pattern'] || $advance !== $terms['advance'])) {
                    Market::invalid('После отметки перевода можно изменить способ расчёта и пояснение.');
                }
                $note = Input::text($body, 'note', 500, $pattern === 'custom');
                self::rejectContactText($note);
                $proposal = json_encode(['pattern' => $pattern, 'method' => $method, 'advance' => $advance, 'note' => $note, 'by' => $user], JSON_THROW_ON_ERROR);
                DB::run('INSERT INTO market_direct_terms(order_id,proposal) VALUES(?,?) ON DUPLICATE KEY UPDATE proposal=?',
                    [$id, $proposal, $proposal]);
                $detail = 'Предложены условия оплаты. ' . self::describe($pattern, $method, $advance, $o['price'], $note);
                break;
            case 'acceptTerms' :
                MarketProfiles::requireProfiles($o['customer_user_id'], $o['performer_user_id']);
                $p = $terms['proposal'];
                DB::run('UPDATE market_direct_terms SET pattern=?,method=?,advance=?,note=?,proposed_by=?,agreed_at=NOW(6),proposal=NULL WHERE order_id=?',
                    [$p['pattern'], $p['method'], $p['advance'], $p['note'], $p['by'], $id]);
                $detail = 'Обе стороны согласовали условия. ' . self::describe($p['pattern'], $p['method'], $p['advance'], $o['price'], $p['note']);
                break;
            case 'startWork' :
                MarketOrders::move($o, $user, 'startWork', 'in_progress', 'Исполнитель начал работу.');
                return ['id' => $id];
            case 'sent' :
            case 'refundSent' :
                if ($action === 'sent') MarketProfiles::requireProfiles($o['customer_user_id'], $o['performer_user_id']);
                $amount = match ($allowed) {'advance' => $terms['advance'], 'refund' => $terms['refund_amount'], default => $details['remaining']};
                $attempt = ($latest[$allowed]['attempt'] ?? 0) + 1;
                DB::run("INSERT INTO market_direct_transfers(order_id,phase,attempt,amount,state) VALUES(?,?,?,?,'sent')", [$id, $allowed, $attempt, $amount]);
                DB::run('UPDATE market_direct_terms SET proposal=NULL WHERE order_id=?', [$id]);
                $detail = ($action === 'refundSent' ? 'Исполнитель отметил отправку возврата' : 'Заказчик отметил отправку денег') . '. '
                    . self::transferLabel(['phase' => $allowed, 'attempt' => $attempt, 'amount' => $amount]);
                break;
            case 'received' :
            case 'refundReceived' :
                if (!DB::run("UPDATE market_direct_transfers SET state='confirmed',confirmed_at=NOW(6)
                    WHERE order_id=? AND phase=? AND attempt=? AND state IN ('sent','disputed')", [$id, $allowed, $pending['attempt']])->rowCount()) Market::changed();
                $detail = ($action === 'received' ? 'Исполнитель подтвердил получение денег.' : 'Заказчик подтвердил получение возврата.') . ' ' . self::transferLabel($pending);
                break;
            case 'withdrawMark' :
            case 'paymentProblem' :
                $detail = Input::text($body, 'comment', 1000);
                self::rejectContactText($detail);
                DB::run('INSERT INTO market_direct_terms(order_id,disputed) VALUES(?,1)
                    ON DUPLICATE KEY UPDATE disputed=1,proposal=NULL', [$id]);
                if ($pending) {
                    DB::run("UPDATE market_direct_transfers SET state='disputed' WHERE order_id=? AND phase=? AND attempt=? AND state='sent'",
                        [$id, $pending['phase'], $pending['attempt']]);
                }
                $detail = ($action === 'withdrawMark' ? 'Отправитель сообщил об ошибочной отметке. ' : 'Проблема с расчётами. ') . $detail
                    . ($pending ? ' ' . self::transferLabel($pending): '');
                break;
            case 'proposeRefund' :
                $amount = Market::price($body['amount'] ?? null, 1);
                if ($amount > $details['received']) Market::invalid('Возврат не может превышать получение, отмеченное исполнителем.');
                DB::run('UPDATE market_direct_terms SET refund_by=?,refund_amount=? WHERE order_id=?', [$user, $amount, $id]);
                $detail = 'Предложен возврат · ' . self::rubles($amount) . '.';
                break;
            case 'acceptRefund' :
                DB::run('UPDATE market_direct_terms SET refund_agreed=NOW(6) WHERE order_id=?', [$id]);
                $detail = 'Обе стороны согласовали возврат · ' . self::rubles($terms['refund_amount']) . '.';
                break;
        }
        DB::run('UPDATE market_orders SET version=version+1 WHERE id=?', [$id]);
        $event = MarketOrders::event($o, $user, $action, $detail);
        if (in_array($action, ['sent', 'refundSent', 'withdrawMark', 'paymentProblem'], true)) MarketStorage::store($user, 'evidence', null, $id, $event, $body);
        return ['id' => $id];
    }
    /** Вызывается администратором после проверки прав, версии и блокировки заказа. */
    public static function resolve(array $order, string $actor, string $decision, string $reason): void
    {
        $details = self::details($order, null, true);
        if (!in_array($decision, $details['resolution'] ?? [], true)) Market::changed('Действие по спору больше недоступно.');
        $pending = self::pending($details['transfers']);
        if ($pending) {
            $state = $decision === 'void' ? 'voided' : 'sent';
            DB::run("UPDATE market_direct_transfers SET state=? WHERE order_id=? AND phase=? AND attempt=? AND state IN ('sent','disputed')",
                [$state, $order['id'], $pending['phase'], $pending['attempt']]);
        }
        DB::run('UPDATE market_direct_terms SET disputed=0 WHERE order_id=?', [$order['id']]);
        DB::run('UPDATE market_orders SET version=version+1 WHERE id=?', [$order['id']]);
        $label = match ($decision) {'void' => 'Ошибочная отметка аннулирована.', 'awaitReceipt' => 'Отметка сохранена, ожидается подтверждение получателя.',
            'resume' => 'Рассмотрение расчётов завершено.'};
        MarketOrders::event($order, $actor, 'resolvePayment', $label . ($pending ? ' ' . self::transferLabel($pending): '') . ' ' . $reason);
    }
    private static function transferLabel(array $transfer): string
    {
        $phase = match ($transfer['phase']) {'advance' => 'Предоплата', 'final' => 'Расчёт', 'refund' => 'Возврат'};
        return sprintf('%s, отметка №%d · %s.', $phase, $transfer['attempt'], self::rubles($transfer['amount']));
    }
    private static function rubles(int $amount): string
    {
        return sprintf('%d,%02d ₽', intdiv($amount, 100), $amount % 100);
    }
    private static function describe(string $pattern, string $method, int $advance, int $total, string $note): string
    {
        $text = match ($pattern) {'prepay' => 'Полная предоплата', 'partial' => 'Частичная предоплата', 'after' => 'После выполнения',
            'cash' => 'Наличными при встрече', 'custom' => 'Индивидуальные условия'};
        $channel = match ($method) {'sbp' => 'СБП', 'card' => 'перевод по номеру карты', 'cash' => 'наличные', 'other' => 'способ согласован сторонами'};
        $text .= ' · ' . $channel . '.';
        if ($advance > 0) $text .= ' Предоплата ' . self::rubles($advance) . ', остаток ' . self::rubles($total - $advance) . '.';
        return $text . ($note !== '' ? ' ' . $note : '');
    }
    public static function rejectContactText(string $text): void
    {
        if (preg_match('~(?:\+?\d[\d ().-]{8,25}\d|https?://(?:www\.)?t\.me/|(?<![\pL\pN])@[a-z][a-z0-9_]{4,31})~iu', $text)) {
            Market::invalid('Контакты и реквизиты передавайте кнопкой «Поделиться данными».');
        }
    }
}
