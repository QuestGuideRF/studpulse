<?php

declare(strict_types=1);

namespace StudPulse\Domain;

use DateTimeImmutable;
use DateTimeZone;
use StudPulse\Database\DB;
use StudPulse\Http\ApiError;
use StudPulse\Security\{Auth, Crypto};

/**
 * Ведёт каталог СтудМаркета, объявления, контакты и отклики. Проверяет доступ подтверждённых студентов.
 */
final class Market
{
    public const CATEGORIES = [
        'engineering' => 'Чертежи и проектирование',
        'programming' => 'Программирование',
        'math-physics' => 'Математика и физика',
        'tutoring' => 'Консультации и репетиторство',
        'design' => 'Дизайн и презентации',
        'documents' => 'Работа с документами',
        'other' => 'Прочее',
    ];
    private const PAGE = 24;
    private const LISTING_COLUMNS = 'l.*, u.display_name AS owner_name,
        EXISTS(SELECT 1 FROM user_profiles p WHERE p.user_id=u.id AND p.avatar_jpeg IS NOT NULL) AS owner_avatar,
        (SELECT g.canonical_code FROM group_memberships m JOIN academic_groups g ON g.id=m.group_id
         JOIN terms t ON t.id=m.term_id WHERE m.user_id=u.id AND m.valid_from<=UTC_TIMESTAMP(6)
         AND m.valid_to>UTC_TIMESTAMP(6) AND g.archived_at IS NULL AND t.archived_at IS NULL
         AND UTC_DATE() BETWEEN t.begins_at AND t.ends_at ORDER BY m.verified_at DESC,m.id DESC LIMIT 1) AS owner_group,
        (SELECT COUNT(*) FROM market_files f WHERE f.listing_id=l.id) AS file_count,
        (SELECT COUNT(*) FROM market_responses r WHERE r.listing_id=l.id AND r.state IN (\'active\',\'selected\')) AS response_count';

    public static function student(Auth $auth, bool $write = false): string
    {
        $auth->browserOnly();
        $id = $auth->user['id'];
        $user = $write ? DB::one('SELECT status,university_verified_at FROM users WHERE id=? FOR SHARE', [$id]) : $auth->user;
        if (($user['status'] ?? null) !== 'active' || empty($user['university_verified_at'])) {
            throw new ApiError(
                403,
                'MARKET_STUDENT',
                'СтудМаркет доступен студентам с подтверждённым аккаунтом МЭИ.'
            );
        }

        return $id;
    }

    public static function contact(string $user): ?array
    {
        $row = DB::one(
            "SELECT c.ciphertext FROM market_contacts c JOIN users u ON u.id=c.user_id AND u.status='active' WHERE c.user_id=?",
            [$user]
        );

        return $row ? json_decode(Crypto::decrypt($row['ciphertext']), true, 8, JSON_THROW_ON_ERROR) : null;
    }

    public static function requireContact(string $user, bool $own = true): array
    {
        return self::contact($user) ?? throw $own ? new ApiError(422, 'MARKET_CONTACT_REQUIRED', 'Укажите контактный телефон для участия в заказе.') : new ApiError(409, 'MARKET_CONTACT_UNAVAILABLE', 'Контакт второй стороны недоступен.');
    }

    public static function saveContact(string $user, array $body): array
    {
        $phone = Input::text($body, 'phone', 32);
        if (!preg_match('/^[+\d\s()\-]+$/uD', $phone)) {
            self::invalid('Введите российский номер телефона.');
        }
        $digits = preg_replace('/\D/', '', $phone);
        if (str_starts_with($phone, '+') && !preg_match('/^\+7[\d\s()\-]+$/uD', $phone)) {
            self::invalid('Используйте код +7.');
        }
        if (strlen($digits) === 11 && in_array($digits[0], ['7', '8'], true)) {
            $digits = substr($digits, 1);
        }
        if (!preg_match('/^[3489]\d{9}$/D', $digits)) {
            self::invalid('Введите 10 цифр российского номера.');
        }
        $telegram = Input::text($body, 'telegram', 33, false);
        if (str_starts_with($telegram, '@')) {
            $telegram = substr($telegram, 1);
        }
        if ($telegram !== '' && !preg_match('/^[a-zA-Z][a-zA-Z0-9_]{3,30}[a-zA-Z0-9]$/D', $telegram)) {
            self::invalid('Укажите имя пользователя Telegram.');
        }
        $value = ['phone' => '+7' . $digits, 'telegram' => $telegram];
        if (self::contact($user) !== $value) {
            DB::run(
                'INSERT INTO market_contacts(user_id,ciphertext) VALUES(?,?) AS incoming ON DUPLICATE KEY UPDATE ciphertext=incoming.ciphertext',
                [$user, Crypto::encrypt(json_encode($value, JSON_THROW_ON_ERROR))]
            );
        }
        return $value;
    }

    public static function person(string $id): array
    {
        return DB::one(
            "SELECT u.id,u.display_name AS name,
            EXISTS(SELECT 1 FROM user_profiles p WHERE p.user_id=u.id AND p.avatar_jpeg IS NOT NULL) AS avatar,
            (SELECT g.canonical_code FROM group_memberships m JOIN academic_groups g ON g.id=m.group_id JOIN terms t ON t.id=m.term_id
             WHERE m.user_id=u.id AND m.valid_from<=UTC_TIMESTAMP(6) AND m.valid_to>UTC_TIMESTAMP(6)
             AND g.archived_at IS NULL AND t.archived_at IS NULL AND UTC_DATE() BETWEEN t.begins_at AND t.ends_at
             ORDER BY m.verified_at DESC,m.id DESC LIMIT 1) AS `group` FROM users u WHERE u.id=?",
            [$id]
        ) ?? [];
    }

    public static function price(mixed $value, bool $zero = false): string
    {
        if (
            !(is_string($value) || is_int($value))
            || !preg_match('/^(\d{1,8})(?:[.,](\d{1,2}))?$/D', (string) $value, $parts)
        ) {
            self::invalid('Укажите стоимость в рублях с точностью до копеек.');
        }
        $price = (int) $parts[1] . '.' . str_pad($parts[2] ?? '', 2, '0');
        if (!$zero && $price === '0.00') {
            self::invalid('Стоимость должна быть больше нуля.');
        }
        return $price;
    }

    /**
     * Принимает дату со смещением и приводит её к UTC для MySQL. При необходимости отклоняет уже истёкший
     * срок.
     */
    public static function due(mixed $value, bool $future = true): string
    {
        $date = Input::date($value);
        if (!$date) {
            self::invalid('Укажите срок выполнения.');
        }
        $instant = new DateTimeImmutable($date);
        if ($future && $instant->getTimestamp() <= time()) {
            self::invalid('Укажите будущий срок выполнения.');
        }
        return $instant->setTimezone(new DateTimeZone('UTC'))->format('Y-m-d H:i:s');
    }

    public static function invalid(string $message): never
    {
        throw new ApiError(422, 'MARKET_VALIDATION', $message);
    }

    public static function unavailable(): never
    {
        throw new ApiError(404, 'MARKET_NOT_FOUND', 'Объявление, отклик или заказ недоступны.');
    }

    public static function changed(string $message = 'Действие недоступно в текущем состоянии.'): never
    {
        throw new ApiError(409, 'MARKET_STATE', $message);
    }

    private static function fields(array $body, string $kind): array
    {
        $title = Input::text($body, 'title');
        $description = Input::text($body, 'description', 12000);
        $category = Input::text($body, 'category', 24);
        if (!isset(self::CATEGORIES[$category])) {
            self::invalid('Выберите категорию.');
        }
        $price = self::price($body['price'] ?? null);
        if ($kind === 'task') {
            return [
                $title,
                $description,
                $category,
                $price,
                self::due($body['dueAt'] ?? null),
                null,
            ];
        }

        $days = filter_var(
            $body['durationDays'] ?? null,
            FILTER_VALIDATE_INT,
            ['options' => ['min_range' => 1, 'max_range' => 365]]
        );
        if ($days === false) {
            self::invalid('Укажите ориентировочный срок от 1 до 365 дней.');
        }
        return [
            $title,
            $description,
            $category,
            $price,
            null,
            $days,
        ];
    }

    public static function paginate(string $sql, array $params, array $input): array
    {
        $page = filter_var(
            $input['page'] ?? 1,
            FILTER_VALIDATE_INT,
            ['options' => ['min_range' => 1, 'max_range' => 500]]
        );
        if ($page === false) {
            self::invalid('Некорректная страница каталога.');
        }
        $offset = ($page - 1) * self::PAGE;
        $items = DB::all($sql . ' LIMIT ' . (self::PAGE + 1) . ' OFFSET ' . $offset, $params);
        $more = count($items) > self::PAGE;
        if ($more) {
            array_pop($items);
        }
        return ['items' => $items, 'nextPage' => $more && $page < 500 ? $page + 1 : null];
    }

    public static function catalog(string $user, array $query): array
    {
        $kind = $query['kind'] ?? 'task';
        if (!in_array($kind, ['task', 'service'], true)) {
            self::invalid('Укажите вид объявления.');
        }
        $mine = ($query['mine'] ?? '') === '1';
        $where = $mine ? ['l.owner_user_id=?', "l.state<>'deleted'"] : [
            "l.kind=?",
            "l.state='open'",
            "u.status='active'",
            '(l.due_at IS NULL OR l.due_at>UTC_TIMESTAMP())',
        ];
        $params = [$mine ? $user : $kind];
        $q = Input::text($query, 'q', 120, false);
        if ($q !== '') {
            $where[] = "(l.title LIKE ? ESCAPE '!' OR l.description LIKE ? ESCAPE '!')";
            $term = '%' . strtr($q, ['!' => '!!', '%' => '!%', '_' => '!_']) . '%';
            array_push($params, $term, $term);
        }
        if (($category = Input::text($query, 'category', 24, false)) !== '') {
            if (!isset(self::CATEGORIES[$category])) {
                self::invalid('Некорректная категория.');
            }
            $where[] = 'l.category=?';
            $params[] = $category;
        }
        $min = Input::text($query, 'min', 12, false);
        $max = Input::text($query, 'max', 12, false);
        if ($min !== '') {
            $where[] = 'l.price>=?';
            $params[] = self::price($min, true);
        }
        if ($max !== '') {
            $where[] = 'l.price<=?';
            $params[] = self::price($max, true);
        }
        if (
            $min !== ''
            && $max !== ''
            && (int) str_replace('.', '', self::price($min, true)) > (int) str_replace('.', '', self::price($max, true))
        ) {
            self::invalid('Проверьте диапазон цен.');
        }
        if (($query['before'] ?? '') !== '') {
            $before = self::due($query['before'], false);
            $where[] = $kind === 'task' ? 'l.due_at<=?' : 'TIMESTAMPADD(DAY,l.duration_days,UTC_TIMESTAMP())<=?';
            $params[] = $before;
        }
        $sort = match ($query['sort'] ?? 'new') {
            'price-asc' => 'l.price ASC,',
            'price-desc' => 'l.price DESC,',
            'new' => '',
            default => self::invalid('Некорректная сортировка.'),
        };
        $columns = str_replace(
            'l.*',
            'l.id,l.kind,l.owner_user_id,l.title,LEFT(l.description,280) AS description,l.category,l.price,l.due_at,l.duration_days,l.state,l.created_at',
            self::LISTING_COLUMNS
        );

        return self::paginate(
            'SELECT ' . $columns . ' FROM market_listings l JOIN users u ON u.id=l.owner_user_id WHERE '
                . implode(' AND ', $where)
                . ' ORDER BY '
                . $sort
                . 'l.created_at DESC,l.id DESC',
            $params,
            $query
        ) + ['categories' => self::CATEGORIES];
    }

    public static function listing(string $id, bool $lock = false): array
    {
        return DB::one('SELECT * FROM market_listings WHERE id=?' . ($lock ? ' FOR UPDATE' : ''), [$id]) ?? self::unavailable();
    }

    /**
     * Вызывается под блокировкой объявления, которую также берёт создание отклика. Это сохраняет
     * условия и исходные файлы задания, на которые уже согласились откликнувшиеся.
     */
    private static function requireEditableTerms(array $listing): void
    {
        if (
            $listing['kind'] === 'task'
            && DB::one("SELECT id FROM market_responses WHERE listing_id=? AND state='active' LIMIT 1 FOR UPDATE", [$listing['id']])
        ) {
            self::changed('У задания есть активные отклики. Условия и вложения изменить нельзя.');
        }
    }

    public static function participantOrder(string $user, string $listing, bool $accepted = false): ?array
    {
        return DB::one(
            'SELECT id FROM market_orders WHERE listing_id=? AND (customer_user_id=? OR performer_user_id=?)'
                . ($accepted ? ' AND accepted_at IS NOT NULL' : '')
                . ' ORDER BY created_at DESC,id DESC LIMIT 1',
            [$listing, $user, $user]
        );
    }

    public static function detail(string $user, string $id): array
    {
        $listing = DB::one(
            'SELECT ' . self::LISTING_COLUMNS
                . ",u.status AS owner_status,
                EXISTS(SELECT 1 FROM market_responses r WHERE r.listing_id=l.id AND r.state='active') AS active_response
                FROM market_listings l JOIN users u ON u.id=l.owner_user_id WHERE l.id=?",
            [$id]
        );
        if (!$listing) {
            self::unavailable();
        }
        $owner = $listing['owner_user_id'] === $user;
        $order = $listing['kind'] === 'task' ? self::participantOrder($user, $id, true) : null;
        $public = $listing['state'] === 'open' && $listing['owner_status'] === 'active';
        $listing['myResponse'] = $listing['kind'] === 'task' && !$owner ? DB::one(
            "SELECT id,comment,price,due_at,state FROM market_responses
            WHERE listing_id=? AND applicant_user_id=? ORDER BY (state='active') DESC,updated_at DESC,id DESC LIMIT 1",
            [$id, $user]
        ) : null;
        $ownResponse = $listing['myResponse'] && in_array($listing['state'], ['closed', 'assigned'], true);
        if (!$owner && !$public && !$order && !$ownResponse) {
            self::unavailable();
        }
        $listing['termsLocked'] = $owner && $listing['kind'] === 'task' && (bool) $listing['active_response'];
        unset($listing['owner_status'], $listing['active_response']);
        $listing['categories'] = self::CATEGORIES;
        $listing['files'] = $owner || $public && $listing['kind'] === 'service' ? MarketStorage::listingFiles($id) : ($order ? MarketStorage::snapshotFiles(json_decode(MarketOrders::record($user, $order['id'])['source_files'], true, 8, JSON_THROW_ON_ERROR)) : []);
        $listing['myOrderId'] = $order['id'] ?? null;

        return $listing;
    }

    public static function create(string $user, array $body): array
    {
        self::requireContact($user);
        $kind = $body['kind'] ?? null;
        if (!in_array($kind, ['task', 'service'], true)) {
            self::invalid('Укажите вид объявления.');
        }
        $fields = self::fields($body, $kind);
        $id = DB::id();
        DB::run(
            'INSERT INTO market_listings(id,owner_user_id,kind,title,description,category,price,due_at,duration_days) VALUES(?,?,?,?,?,?,?,?,?)',
            [$id, $user, $kind, ...$fields]
        );
        MarketStorage::store($user, $kind === 'task' ? 'source' : 'sample', listing: $id, body: $body);
        if ($kind === 'task') {
            Notices::marketNewTask($user, $id);
        }
        return ['id' => $id];
    }

    public static function modify(string $user, string $id, array $body, ?string $command = null): array
    {
        $listing = self::listing($id, true);
        if ($listing['owner_user_id'] !== $user) {
            self::unavailable();
        }
        if (in_array($listing['state'], ['assigned', 'deleted', 'moderated'], true)) {
            self::changed();
        }
        $kind = $listing['kind'];
        if ($command !== null) {
            $state = match ($command) {
                'close' => 'closed',
                'publish' => 'open',
                'delete' => 'deleted',
                default => self::invalid('Неизвестное действие.'),
            };
            if ($listing['state'] === $state) {
                return ['id' => $id];
            }
            if ($state === 'open') {
                self::requireContact($user);
                if ($kind === 'task' && strtotime($listing['due_at'] . ' UTC') <= time()) {
                    self::invalid('Перед публикацией укажите новый срок.');
                }
            }
            if ($state === 'deleted' && $kind === 'task' && self::participantOrder($user, $id, true)) {
                self::changed('История принятого заказа сохранена.');
            }
            DB::run('UPDATE market_listings SET state=? WHERE id=?', [$state, $id]);
            if ($state === 'deleted') {
                DB::run(
                    "UPDATE market_responses SET state='closed' WHERE listing_id=? AND state='active'",
                    [$id]
                );
                DB::run('DELETE FROM market_files WHERE listing_id=?', [$id]);
            }
            return ['id' => $id];
        }
        $defaults = [
            'title' => $listing['title'],
            'description' => $listing['description'],
            'category' => $listing['category'],
            'price' => $listing['price'],
            'dueAt' => $listing['due_at'] ? gmdate('c', strtotime($listing['due_at'] . ' UTC')) : null,
            'durationDays' => $listing['duration_days'],
        ];
        $fields = self::fields(array_replace($defaults, $body), $kind);
        $current = [
            $listing['title'], $listing['description'], $listing['category'], $listing['price'],
            $listing['due_at'], $listing['duration_days'],
        ];
        if ($fields === $current) {
            return ['id' => $id];
        }
        self::requireEditableTerms($listing);
        DB::run(
            'UPDATE market_listings SET title=?,description=?,category=?,price=?,due_at=?,duration_days=? WHERE id=?',
            [...$fields, $id]
        );

        return ['id' => $id];
    }

    public static function listingAttachments(string $user, string $id, array $body = []): array
    {
        $listing = self::listing($id, true);
        if ($listing['owner_user_id'] !== $user || !in_array($listing['state'], ['open', 'closed'], true)) {
            self::unavailable();
        }
        self::requireEditableTerms($listing);
        $files = MarketStorage::store($user, $listing['kind'] === 'task' ? 'source' : 'sample', listing: $id, body: $body);
        if (!$files) {
            self::invalid('Выберите файлы для загрузки.');
        }
        return ['files' => $files];
    }

    public static function removeAttachment(string $user, string $id): array
    {
        $file = DB::one('SELECT listing_id,owner_user_id FROM market_files WHERE id=?', [$id]);
        if (!$file || !$file['listing_id'] || $file['owner_user_id'] !== $user) {
            self::unavailable();
        }
        $listing = self::listing($file['listing_id'], true);
        if ($listing['owner_user_id'] !== $user || !in_array($listing['state'], ['open', 'closed'], true)) {
            self::unavailable();
        }
        if ($listing['kind'] === 'task' && self::participantOrder($user, $listing['id'], true)) {
            self::changed('Вложения принятых заказов сохраняются.');
        }
        self::requireEditableTerms($listing);
        DB::run('DELETE FROM market_files WHERE id=?', [$id]);

        return ['deleted' => true];
    }

    /**
     * Проверяет состояние задания и участника, сохраняет отклик и уведомляет владельца. Выбор отклика и
     * создание заказа происходят отдельной операцией.
     */
    public static function respond(string $user, string $id, array $body): array
    {
        self::requireContact($user);
        $listing = self::listing($id, true);
        if (
            $listing['kind'] !== 'task'
            || $listing['state'] !== 'open'
            || strtotime($listing['due_at'] . ' UTC') <= time()
        ) {
            self::changed();
        }
        self::requireContact($listing['owner_user_id'], false);
        if ($listing['owner_user_id'] === $user) {
            self::invalid('Нельзя откликнуться на своё задание.');
        }
        $comment = Input::text($body, 'comment', 3000);
        $price = self::price($body['price'] ?? $listing['price']);
        $due = self::due($body['dueAt'] ?? gmdate('c', strtotime($listing['due_at'] . ' UTC')));
        if (
            DB::one(
                'SELECT id FROM market_responses WHERE listing_id=? AND active_applicant=?',
                [$id, $user]
            )
        ) {
            self::changed('У вас уже есть активный отклик.');
        }
        $rid = DB::id();
        DB::run(
            'INSERT INTO market_responses(id,listing_id,applicant_user_id,comment,price,due_at) VALUES(?,?,?,?,?,?)',
            [
                $rid,
                $id,
                $user,
                $comment,
                $price,
                $due,
            ]
        );
        Notices::market($listing['owner_user_id'], 'Новый отклик на задание', 'marketListing', $id, DB::id());

        return ['id' => $rid];
    }

    public static function responses(string $user, ?string $id, array $query): array
    {
        if ($id !== null && self::listing($id)['owner_user_id'] !== $user) {
            self::unavailable();
        }
        $result = self::paginate(
            'SELECT r.*,l.title,l.state AS listing_state,u.display_name AS applicant_name
            FROM market_responses r JOIN market_listings l ON l.id=r.listing_id JOIN users u ON u.id=r.applicant_user_id WHERE '
                . ($id === null ? 'r.applicant_user_id=?' : 'r.listing_id=? AND l.owner_user_id=?')
                . ' ORDER BY r.updated_at DESC,r.id DESC',
            $id === null ? [$user] : [$id, $user],
            $query
        );
        if ($id !== null) {
            foreach ($result['items'] as &$row) {
                $row['applicant'] = self::person($row['applicant_user_id']);
            }
        }
        return $result;
    }

    public static function withdraw(string $user, string $id): array
    {
        $response = DB::one(
            'SELECT listing_id FROM market_responses WHERE id=? AND applicant_user_id=?',
            [$id, $user]
        );
        if (!$response) {
            self::unavailable();
        }
        self::listing($response['listing_id'], true);
        if (
            !DB::run(
                "UPDATE market_responses SET state='withdrawn' WHERE id=? AND applicant_user_id=? AND state='active'",
                [$id, $user]
            )->rowCount()
        ) {
            self::changed();
        }
        return ['withdrawn' => true];
    }

    public static function report(string $user, string $id, string $reason): array
    {
        $listing = self::listing($id, true);
        if ($listing['state'] !== 'open' || $listing['owner_user_id'] === $user) {
            self::unavailable();
        }
        $existing = DB::one(
            "SELECT id FROM content_reports WHERE user_id=? AND target_type='market' AND target_id=? AND reason=? LIMIT 1",
            [$user, $id, $reason]
        );
        if ($existing) {
            return ['id' => $existing['id'], 'message' => 'Обращение уже зарегистрировано'];
        }

        $report = DB::id();
        DB::run(
            "INSERT INTO content_reports(id,user_id,target_type,target_id,reason) VALUES(?,?,'market',?,?)",
            [$report, $user, $id, $reason]
        );

        return ['id' => $report, 'message' => 'Обращение сохранено для оператора проекта'];
    }
}
