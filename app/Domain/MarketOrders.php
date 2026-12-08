<?php

declare(strict_types=1);

namespace StudPulse\Domain;

use StudPulse\Database\DB;
use StudPulse\Http\ApiError;

/**
 * Ведёт жизненный цикл заказа СтудМаркета и фиксирует события между заказчиком и исполнителем.
 */
final class MarketOrders
{
    public const STATES = [
        'pending',
        'in_progress',
        'submitted',
        'revision',
        'awaiting_payment',
        'payment_sent',
        'completed',
        'cancelled',
    ];

    /**
     * Фиксирует выбор отклика и создаёт заказ с согласованной ценой, сроком и ссылками на исходные
     * вложения.
     */
    public static function choose(string $customer, string $responseId): array
    {
        Market::requireContact($customer);
        $reference = DB::one('SELECT listing_id FROM market_responses WHERE id=?', [$responseId]);
        if (!$reference) {
            Market::unavailable();
        }
        $listing = Market::listing($reference['listing_id'], true);
        if ($listing['owner_user_id'] !== $customer || $listing['kind'] !== 'task') {
            Market::unavailable();
        }
        if (!in_array($listing['state'], ['open', 'closed'], true)) {
            Market::changed('Исполнитель уже выбран или задание закрыто.');
        }
        $response = DB::one(
            "SELECT * FROM market_responses WHERE id=? AND listing_id=? AND state='active' FOR UPDATE",
            [$responseId, $listing['id']]
        );
        if (!$response || strtotime($response['due_at'] . ' UTC') <= time()) {
            Market::changed('Отклик недоступен или его срок истёк.');
        }
        $performer = $response['applicant_user_id'];
        Market::requireContact($performer, false);
        $sourceFileIds = array_column(MarketStorage::listingFiles($listing['id']), 'id');
        $order = self::create(
            $listing,
            $customer,
            $performer,
            $listing['description'],
            $response['price'],
            $response['due_at'],
            $responseId,
            $sourceFileIds
        );
        DB::run("UPDATE market_listings SET state='assigned' WHERE id=?", [$listing['id']]);
        DB::run(
            "UPDATE market_responses SET state=IF(id=?,'selected','closed') WHERE listing_id=? AND state='active'",
            [$responseId, $listing['id']]
        );
        $event = self::event($order, $customer, 'accept');
        Notices::market($performer, 'Тебя выбрали исполнителем', 'marketOrder', $order, $event);
        Notices::market($customer, 'Задание взяли в работу', 'marketOrder', $order, $event);

        return ['id' => $order];
    }

    /**
     * Создаёт заказ по текущей цене услуги. Идентификатор зависит от заказчика и ключа запроса, поэтому
     * подтверждённый заказ можно найти после истечения кэша ответа.
     */
    public static function requestService(string $customer, string $id, array $body, string $requestKey): array
    {
        // An order continues to identify the same submission after the response cache expires.
        $digest = hash('sha256', 'market-order:' . $customer . ':' . $requestKey);
        $orderId = substr($digest, 0, 8) . '-' . substr($digest, 8, 4) . '-8' . substr($digest, 13, 3) . '-a' . substr($digest, 17, 3) . '-'
            . substr($digest, 20, 12);
        $existing = DB::one(
            'SELECT id,listing_id FROM market_orders WHERE id=? AND customer_user_id=?',
            [$orderId, $customer]
        );
        if ($existing) {
            if ($existing['listing_id'] !== $id) {
                throw new ApiError(409, 'IDEMPOTENCY_CONFLICT', 'Этот ключ уже использован для другого заказа.');
            }

            return ['id' => $existing['id']];
        }
        Market::requireContact($customer);
        $listing = Market::listing($id, true);
        $performer = $listing['owner_user_id'];
        if ($listing['kind'] !== 'service' || $listing['state'] !== 'open') {
            Market::unavailable();
        }
        if ($performer === $customer) {
            Market::invalid('Нельзя заказать свою услугу.');
        }
        Market::requireContact($performer, false);
        if (Market::price($body['expectedPrice'] ?? null) !== $listing['price']) {
            Market::changed('Цена услуги изменилась. Откройте карточку заново.');
        }
        $order = self::create(
            $listing,
            $customer,
            $performer,
            Input::text($body, 'description', 12000),
            $listing['price'],
            Market::due($body['dueAt'] ?? null),
            id: $orderId
        );
        MarketStorage::store($customer, 'source', order: $order, body: $body);
        $event = self::event($order, $customer, 'request');
        Notices::market($performer, 'Заказали твою услугу', 'marketOrder', $order, $event);

        return ['id' => $order];
    }

    private static function create(
        array $listing,
        string $customer,
        string $performer,
        string $description,
        string $price,
        string $due,
        ?string $response = null,
        array $sources = [],
        ?string $id = null,
    ): string {
        $id ??= DB::id();
        $status = $response ? 'in_progress' : 'pending';
        DB::run(
            'INSERT INTO market_orders(id,listing_id,response_id,customer_user_id,performer_user_id,source_files,title,description,price,due_at,status,accepted_at)
            VALUES(?,?,?,?,?,?,?,?,?,?,?,IF(?,UTC_TIMESTAMP(6),NULL))',
            [
                $id,
                $listing['id'],
                $response,
                $customer,
                $performer,
                json_encode($sources, JSON_THROW_ON_ERROR),
                $listing['title'],
                $description,
                $price,
                $due,
                $status,
                (int) ($response !== null),
            ]
        );

        return $id;
    }

    private static function event(string $order, string $actor, string $type, string $comment = ''): string
    {
        $id = DB::id();
        DB::run(
            'INSERT INTO market_order_events(id,order_id,actor_user_id,event,comment) VALUES(?,?,?,?,?)',
            [
                $id,
                $order,
                $actor,
                $type,
                $comment,
            ]
        );

        return $id;
    }

    public static function record(string $user, string $id, bool $lock = false): array
    {
        return DB::one(
            'SELECT * FROM market_orders WHERE id=? AND (customer_user_id=? OR performer_user_id=?)'
                . ($lock ? ' FOR UPDATE' : ''),
            [$id, $user, $user]
        ) ?? Market::unavailable();
    }

    public static function list(string $user, array $query): array
    {
        $column = match ($query['role'] ?? 'customer') {
            'customer' => 'customer_user_id',
            'performer' => 'performer_user_id',
            default => Market::invalid('Некорректная роль.'),
        };
        $where = "o.$column=?";
        $params = [$user];
        if (($status = $query['status'] ?? '') !== '') {
            if (!in_array($status, self::STATES, true)) {
                Market::invalid('Некорректный статус заказа.');
            }
            $where .= ' AND o.status=?';
            $params[] = $status;
        }
        return Market::paginate(
            "SELECT o.id,o.title,o.price,o.due_at,o.status,o.cancel_requested_by,o.updated_at,o.customer_user_id,o.performer_user_id,l.kind
            FROM market_orders o JOIN market_listings l ON l.id=o.listing_id WHERE $where ORDER BY o.updated_at DESC,o.id DESC",
            $params,
            $query
        );
    }

    public static function detail(string $user, string $id): array
    {
        $order = self::record($user, $id);
        $customer = $order['customer_user_id'];
        $performer = $order['performer_user_id'];
        $other = $customer === $user ? $performer : $customer;
        $order['customer'] = Market::person($customer);
        $order['performer'] = Market::person($performer);
        $order['contact'] = $order['accepted_at'] ? Market::contact($other) : null;
        $order['files'] = MarketStorage::orderFiles($order, $user);
        unset($order['source_files']);
        $order['events'] = DB::all(
            'SELECT id,actor_user_id,event,comment,created_at FROM market_order_events WHERE order_id=? ORDER BY created_at,id',
            [$id]
        );

        return $order;
    }

    public static function result(string $user, string $id, array $body): array
    {
        $row = self::record($user, $id, true);
        if ($row['performer_user_id'] !== $user || !in_array($row['status'], ['in_progress', 'revision'], true)) {
            Market::changed();
        }
        $comment = Input::text($body, 'comment', 5000, false);
        $event = self::event($id, $user, 'submit', $comment);
        $files = MarketStorage::store($user, 'result', order: $id, event: $event, body: $body);
        if (!$files && $comment === '') {
            Market::invalid('Добавьте комментарий или файл с результатом работы.');
        }
        DB::run(
            "UPDATE market_orders SET status='submitted',cancel_requested_by=NULL WHERE id=?",
            [$id]
        );
        Notices::market($row['customer_user_id'], 'Работа готова', 'marketOrder', $id, $event);

        return ['id' => $id, 'status' => 'submitted'];
    }

    /**
     * Применяет переход состояния по роли участника и текущему состоянию заказа. Переход и запись события
     * должны зафиксироваться в одной операции.
     */
    public static function action(string $user, string $id, array $body): array
    {
        $action = Input::text($body, 'action', 24);
        $candidate = self::record($user, $id);
        // The listing lock precedes the order lock, as in performer selection and account erasure.
        $listing = Market::listing($candidate['listing_id'], true);
        $old = self::record($user, $id, true);
        $customer = $old['customer_user_id'] === $user;
        $status = $old['status'];
        $otherParticipant = $customer ? $old['performer_user_id'] : $old['customer_user_id'];
        $pending = $old['cancel_requested_by'];
        $active = in_array($status, ['in_progress', 'revision', 'submitted'], true);
        [$allowed, $next, $title] = match ($action) {
            'accept' => [!$customer && $status === 'pending', 'in_progress', 'Заказ приняли'],
            'decline' => [!$customer && $status === 'pending', 'cancelled', 'Заказ отклонили'],
            'withdraw' => [$customer && $status === 'pending', 'cancelled', 'Заказ отменён'],
            'revision' => [$customer && $status === 'submitted', 'revision', 'Работа отправлена на доработку'],
            'receive' => [$customer && $status === 'submitted', 'awaiting_payment', 'Заказчик получил работу'],
            'pay' => [
                $customer && $status === 'awaiting_payment',
                'payment_sent',
                'Заказчик сообщил о переводе',
            ],
            'confirm_payment' => [
                !$customer && $status === 'payment_sent',
                'completed',
                'Заказ завершён · исполнитель подтвердил получение оплаты',
            ],
            'cancel_request' => [$active && $pending === null, $status, 'Запрошена отмена заказа'],
            'cancel_accept' => [
                $active && $pending === $otherParticipant,
                'cancelled',
                'Заказ отменён по соглашению',
            ],
            'cancel_decline' => [$active && $pending === $otherParticipant, $status, 'Отмена заказа отклонена'],
            default => Market::invalid('Неизвестное действие.'),
        };
        if (!$allowed) {
            Market::changed();
        }
        if ($action === 'accept') {
            Market::requireContact($user);
            Market::requireContact($otherParticipant, false);
            if (strtotime($old['due_at'] . ' UTC') <= time()) {
                Market::changed('Срок заказа истёк. Предложите заказчику оформить новый заказ.');
            }
        }
        $comment = Input::text(
            $body,
            'comment',
            3000,
            in_array($action, ['revision', 'cancel_request', 'withdraw'], true)
        );
        $event = self::event($id, $user, $action, $comment);
        DB::run(
            'UPDATE market_orders SET status=?,cancel_requested_by=?,accepted_at=IF(?,UTC_TIMESTAMP(6),accepted_at) WHERE id=?',
            [
                $next,
                $action === 'cancel_request' ? $user : null,
                (int) ($action === 'accept'),
                $id,
            ]
        );
        if ($action === 'cancel_accept' && $listing['kind'] === 'task' && $listing['state'] === 'assigned') {
            DB::run("UPDATE market_listings SET state='closed' WHERE id=?", [$listing['id']]);
        }
        Notices::market($otherParticipant, $title, 'marketOrder', $id, $event);
        if ($action === 'confirm_payment') {
            Notices::market($user, 'Заказ завершён', 'marketOrder', $id, $event);
        }
        return ['id' => $id, 'status' => $next];
    }
}
