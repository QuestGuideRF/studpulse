<?php
declare(strict_types=1);
namespace StudPulse\Domain;
use StudPulse\Config;
use StudPulse\Database\DB;
use StudPulse\Http\ApiError;
use StudPulse\Security\Auth;
final class Market
{
    private const PAGE = 24;
    public static function student(Auth $auth, bool $write = false): string
    {
        $auth->browserOnly();
        $id = $auth->user['id'];
        $user = $write ? DB::one('SELECT provider,status,university_verified_at FROM users WHERE id=? FOR SHARE', [$id]) : $auth->user;
        if (($user['provider'] ?? '') !== 'bars' || ($user['status'] ?? null) !== 'active' || empty($user['university_verified_at'])) {
            throw new ApiError(
                403,
                'MARKET_STUDENT',
                'СтудМаркет доступен студентам с подтверждённым аккаунтом МЭИ.'
            );
        }
        return $id;
    }
    public static function person(string $id): array
    {
        return self::people([$id])[$id] ?? [];
    }
    public static function people(array $ids): array
    {
        $ids = array_values(array_unique($ids));
        $parameters = implode(',', array_fill(0, count($ids), '?'));
        if (!$ids) return [];
        return array_column(DB::all(
            "SELECT u.id,u.display_name AS name,
            (u.avatar_jpeg IS NOT NULL) AS avatar,
            (SELECT g.canonical_code FROM group_memberships m JOIN academic_groups g ON g.id=m.group_id JOIN terms t ON t.id=m.term_id
             WHERE m.user_id=u.id AND m.valid_from<=UTC_TIMESTAMP(6) AND m.valid_to>UTC_TIMESTAMP(6)
             AND g.archived_at IS NULL AND t.archived_at IS NULL AND UTC_DATE() BETWEEN t.begins_at AND t.ends_at
             ORDER BY m.verified_at DESC,m.id DESC LIMIT 1) AS `group` FROM users u WHERE u.id IN ($parameters)",
            $ids
        ), null, 'id');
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
    public static function paginate(string $sql, array $params, array $input, ? callable $projectPage = null): array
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
        $pageSql = $sql . ' LIMIT ' . (self::PAGE + 1) . ' OFFSET ' . $offset;
        $items = DB::all($projectPage ? $projectPage($pageSql) : $pageSql, $params);
        $more = count($items) > self::PAGE;
        if ($more) {
            array_pop($items);
        }
        return ['items' => $items, 'nextPage' => $more && $page < 500 ? $page + 1 : null];
    }
    public static function listing(string $id, bool $lock = false): array
    {
        return DB::one('SELECT * FROM market_listings WHERE id=?' . ($lock ? ' FOR UPDATE' : ''), [$id]) ?? self::unavailable();
    }
    public static function member(string $id, bool $lock = false, bool $home = false): array
    {
        $extra = $home ? ", (m.seen_at IS NULL OR m.seen_at<NOW()-INTERVAL 30 SECOND) AS needs_seen,
            EXISTS(SELECT 1 FROM market_contact_profiles p WHERE p.user_id=u.id) AS profile_ready,
            (SELECT COUNT(*) FROM market_readers r JOIN market_order_events e ON e.order_id=r.order_id
              AND e.seq>r.seen_seq WHERE r.user_id=u.id AND (e.recipient IS NULL OR e.recipient=u.id)
              AND NOT(e.actor_user_id <=> u.id)) AS unread" : '';
        $row = DB::one("SELECT u.status,u.provider,u.university_verified_at,m.role,m.blocked,m.seen_at $extra
            FROM users u LEFT JOIN market_members m ON m.user_id=u.id WHERE u.id=?" . ($lock ? ' FOR SHARE' : ''), [$id]);
        if (!$row || $row['provider'] !== 'bars' || !$row['university_verified_at'] || $row['status'] !== 'active') {
            self::unavailable();
        }
        $row['role'] = strtolower($id) === strtolower(Config::get('MARKET_OWNER_ID')) ? 'owner' : ($row['role'] ?: 'student');
        return $row;
    }
    public static function active(string $user): array
    {
        $row = self::member($user, true);
        if ($row['blocked']) {
            throw new ApiError(403, 'MARKET_BLOCKED', 'Новые сделки недоступны. Открытые заказы и возвраты доступны в разделе заказов.');
        }
        return $row;
    }
    public static function home(string $user, bool $categories = true): array
    {
        $m = self::member($user, home: true);
        if ($m['needs_seen']) {
            DB::run('INSERT INTO market_members(user_id,seen_at) VALUES(?,NOW(6))
                ON DUPLICATE KEY UPDATE seen_at=IF(seen_at IS NULL OR seen_at<NOW()-INTERVAL 30 SECOND,NOW(6),seen_at)', [$user]);
        }
        return [
            'role' => $m['blocked'] ? 'student' : $m['role'],
            'blocked' => (bool) $m['blocked'],
            'profileReady' => (bool) $m['profile_ready'],
            ...($categories ? ['categories' => DB::all("SELECT id,name FROM market_categories WHERE state='open' ORDER BY name")] : []),
            'unread' => (int) $m['unread'],
        ];
    }
    public static function date(mixed $value): string
    {
        $date = Input::date($value);
        if (!$date || strtotime($date . ' UTC') <= time()) self::invalid('Укажите будущий срок выполнения.');
        return $date;
    }
    public static function category(string $name, ? string $actor, ? string $rename = null): string
    {
        $name = trim(preg_replace('/\s+/u', ' ', $name));
        $slug = preg_replace('/[^\p{L}\p{N}]/u', '', str_replace('ё', 'е', mb_strtolower($name)));
        if ($slug === '' || mb_strlen($name) > 80) self::invalid('Проверьте название категории.');
        // Сериализуем проверку похожих написаний и создание. Скрытые названия тоже заняты.
        DB::one('SELECT id FROM market_category_lock WHERE id=1 FOR UPDATE');
        $similar = false;
        $length = mb_strlen($slug);
        $distance = $length >= 5 ? 1 : 0;
        foreach (DB::all('SELECT id,slug,state,merged_into FROM market_categories WHERE CHAR_LENGTH(slug) BETWEEN ? AND ? FOR SHARE',
            [$length - $distance, $length + $distance]) as $row) {
            if ($row['id'] === $rename) continue;
            $other = $row['slug'];
            if ($slug === $other) {
                if (!$actor || $rename) self::changed('Такая категория уже существует.');
                if ($row['state'] === 'hidden') self::changed('Категория скрыта.');
                if ($row['merged_into'] && !DB::one("SELECT id FROM market_categories WHERE id=? AND state='open' FOR SHARE", [$row['merged_into']])) {
                    self::changed('Категория скрыта.');
                }
                return $row['merged_into'] ?: $row['id'];
            }
            if (!$similar && $length >= 5 && abs($length - mb_strlen($other)) <= 1) {
                $chars = array_flip(array_unique(mb_str_split($slug . $other)));
                $bytes = static fn($s) => implode('', array_map(static fn($c) => chr($chars[$c]), mb_str_split($s)));
                if (levenshtein($bytes($slug), $bytes($other)) <= 1) $similar = true;
            }
        }
        if ($similar) self::changed('Есть похожая категория. Выберите её или уточните название.');
        if ($rename) {
            DB::run("UPDATE market_categories SET name=?,slug=? WHERE id=? AND state<>'merged'", [$name, $slug, $rename]);
            return $rename;
        }
        $id = DB::id();
        DB::run('INSERT INTO market_categories(id,name,slug,owner_user_id,state) VALUES(?,?,?,?,?)',
            [$id, $name, $slug, $actor, $actor ? 'pending' : 'open']);
        return $id;
    }
    private static function fields(string $user, array $b, string $kind): array
    {
        if (!in_array($kind, ['task', 'service'], true)) self::invalid('Выберите тип объявления.');
        $category = Input::id($b['category'] ?? null);
        if (!$category) {
            $category = self::category(Input::text($b, 'proposal', 80), $user);
        } elseif (!DB::one("SELECT id FROM market_categories WHERE id=? AND state='open' FOR SHARE", [$category])) {
            self::changed('Категория недоступна.');
        }
        $days = $kind === 'service' ? filter_var($b['durationDays'] ?? null, FILTER_VALIDATE_INT, ['options' => ['min_range' => 1, 'max_range' => 365]]): null;
        $assignment = $kind === 'task' ? ($b['assignment'] ?? 'manual'): 'manual';
        if ($days === false || !in_array($assignment, ['manual', 'first'], true)) self::invalid('Проверьте срок и способ назначения.');
        $price = self::price($b['price'] ?? null);
        MarketPayments::rejectContactText(Input::text($b, 'title') . " " . Input::text($b, 'description', 8000) . " " . Input::text($b, 'subject', 120));
        return [Input::text($b, 'title'), Input::text($b, 'subject', 120), Input::text($b, 'description', 8000),
            $category, $price, $kind === 'task' ? self::date($b['dueAt'] ?? null): null, $days, $assignment];
    }
    public static function create(string $user, array $b): array
    {
        MarketProfiles::requireReady($user);
        self::active($user);
        $id = DB::id();
        $kind = Input::text($b, 'kind', 8);
        DB::run('INSERT INTO market_listings(id,owner_user_id,kind,title,subject,description,category_id,price,due_at,duration_days,assignment)
            VALUES(?,?,?,?,?,?,?,?,?,?,?)', [$id, $user, $kind, ...self::fields($user, $b, $kind)]);
        MarketStorage::store($user, 'source', $id, body: $b);
        return ['id' => $id];
    }
    public static function modify(string $user, string $id, array $body, ? string $command = null): array
    {
        $l = self::listing($id, true);
        if ($l['owner_user_id'] !== $user || in_array($l['state'], ['assigned', 'deleted'], true)) self::unavailable();
        if ($command === null) {
            self::active($user);
            if (Input::revision($body) !== $l['revision']) self::changed('Объявление уже изменилось.');
            DB::run("UPDATE market_listings SET title=?,subject=?,description=?,category_id=?,price=?,due_at=?,duration_days=?,
                assignment=?,state='pending',reason=NULL,revision=revision+1 WHERE id=?", [...self::fields($user, $body, $l['kind']), $id]);
            if (!empty($body['removeFiles'])) {
                DB::run('UPDATE market_files SET current_file=0 WHERE listing_id=?', [$id]);
            }
            MarketStorage::store($user, 'source', $id, body: $body);
        } else {
            $state = match ($command) {'delete' => 'deleted', 'close' => 'closed', 'publish' => 'pending', default => self::invalid('Выберите действие.')};
            if ($state === 'pending') self::active($user);
            DB::run('UPDATE market_listings SET state=?,revision=revision+1 WHERE id=?', [$state, $id]);
        }
        self::closeOffers($id);
        return ['id' => $id];
    }
    public static function closeOffers(string $id): void
    {
        DB::run("UPDATE market_responses SET state='closed' WHERE listing_id=? AND state='active'", [$id]);
        DB::run("UPDATE market_orders SET status='cancelled',version=version+1 WHERE listing_id=? AND status='choosing'", [$id]);
    }
    public static function available(array $l): void
    {
        if ($l['state'] !== 'open' || ($l['due_at'] && strtotime($l['due_at'] . ' UTC') <= time()) ||
            !DB::one("SELECT id FROM market_categories WHERE id=? AND state='open' FOR SHARE", [$l['category_id']])) self::changed('Объявление больше недоступно.');
        self::active($l['owner_user_id']);
    }
    public static function catalog(string $user, array $q): array
    {
        $where = ["l.state='open'", "c.state='open'", "u.status='active'", "u.university_verified_at IS NOT NULL",
            'COALESCE(m.blocked,0)=0', '(l.due_at IS NULL OR l.due_at>NOW())'];
        $p = [$user];
        if (($q['mine'] ?? '') === '1') {
            $where = ["l.owner_user_id=?", "l.state<>'deleted'"];
            $p[] = $user;
        }
        foreach (['kind' => 'l.kind', 'category' => 'l.category_id', 'owner' => 'l.owner_user_id'] as $k => $col) {
            if (!empty($q[$k])) { $where[] ="$col=?"; $p[] = Input::text($q, $k, 40); }
        }
        if (!empty($q['favorites'])) $where[] = 'f.target IS NOT NULL';
        foreach (['q' => "CONCAT_WS(' ',l.title,l.subject,l.description,c.name)", 'subject' => 'l.subject'] as $k => $col) {
            if (!empty($q[$k])) { $where[] ="LOCATE(?, $col)>0"; $p[] = Input::text($q, $k, 120); }
        }
        foreach (['min' => '>=', 'max' => '<='] as $k => $op) {
            if (!empty($q[$k])) { $where[] ="l.price $op ?"; $p[] = self::price($q[$k]); }
        }
        $sort = match ($q['sort'] ?? '') {'price-asc' => 'l.price', 'price-desc' => 'l.price DESC', 'due' => 'l.due_at IS NULL,l.due_at,l.duration_days', default => 'l.created_at DESC'};
        $fields = "l.id,l.kind,l.subject,l.title,l.price,l.state,l.owner_user_id,l.due_at,l.duration_days,l.assignment,l.revision";
        $page ="SELECT $fields,l.created_at,c.name category,u.display_name owner_name,f.target IS NOT NULL favorite
            FROM market_listings l JOIN market_categories c ON c.id=l.category_id JOIN users u ON u.id=l.owner_user_id
            LEFT JOIN market_members m ON m.user_id=l.owner_user_id
            LEFT JOIN market_favorites f ON f.user_id=? AND f.kind='listing' AND f.target=l.id
            WHERE " . implode(' AND ', $where) ." ORDER BY $sort,l.id";
        return self::paginate($page, $p, $q, static fn(string $sql): string =>
            "SELECT $fields,l.category,l.owner_name,l.favorite,
            (SELECT ROUND(AVG(r.rating),1) FROM market_reviews r WHERE r.target_user_id=l.owner_user_id AND r.published=1) rating,
            (SELECT COUNT(*) FROM market_responses r WHERE r.listing_id=l.id AND r.state='active') responses,
            (SELECT id FROM market_files x WHERE x.listing_id=l.id AND x.kind='sample' AND x.current_file=1 LIMIT 1) cover
            FROM ($sql) l ORDER BY $sort,l.id");
    }
    public static function detail(string $user, string $id): array
    {
        $l = self::listing($id);
        $own = $l['owner_user_id'] === $user;
        $staff = MarketAdmin::level($user) > 0;
        if (!$own && !$staff) self::available($l);
        if (!$own && !$staff) unset($l['reason']);
        $l['category'] = DB::one('SELECT name FROM market_categories WHERE id=?', [$l['category_id']])['name'];
        $l['owner'] = self::person($l['owner_user_id']);
        $l['files'] = array_values(array_filter(MarketStorage::listingFiles($id), fn($f) => $own || $staff || $f['kind'] === 'sample'));
        $l['favorite'] = (bool) DB::one("SELECT target FROM market_favorites WHERE user_id=? AND target=? AND kind='listing'", [$user, $id]);
        $l['quote'] = ['price' => $l['price'], 'hash' => self::quoteHash($l)];
        if ($own && $l['kind'] === 'task') $l['offers'] = self::responses($user, $id, $_GET);
        return $l;
    }
    private static function quoteHash(array $l): string
    {
        return hash('sha256', implode('|', [$l['id'], $l['revision'], $l['price'], 'direct']));
    }
    public static function price(mixed $value, int $min = 100): int
    {
        if ((!is_string($value) && !is_int($value)) ||
            !preg_match('/^(\d{1,6})(?:[.,](\d{1,2}))?$/D', (string) $value, $m)) self::invalid('Укажите сумму в рублях с точностью до копеек.');
        $n = 100 * (int) $m[1] + (int) str_pad($m[2] ?? '', 2, '0');
        if ($n < $min || $n > 10000000) self::invalid('Сумма выходит за допустимые пределы.');
        return $n;
    }
    public static function checkQuote(array $l, array $body): void
    {
        if (Input::revision($body) !== $l['revision'] || ($body['quote'] ?? '') !== self::quoteHash($l)) {
            self::changed('Условия изменились. Обновите карточку.');
        }
    }
    public static function respond(string $user, string $id, array $body): array
    {
        self::active($user);
        $l = self::listing($id, true);
        if ($l['kind'] !== 'task' || $l['owner_user_id'] === $user) self::unavailable();
        self::available($l);
        $order = MarketOrders::choosing($id);
        self::checkQuote($l, $body);
        MarketProfiles::requireProfiles($user, $l['owner_user_id']);
        if ($l['assignment'] === 'first') return MarketOrders::assign($l, $order, $user, null);
        if (DB::one("SELECT id FROM market_responses WHERE listing_id=? AND active_applicant=? FOR UPDATE", [$id, $user])) self::changed('Вы уже откликнулись.');
        $key = DB::id();
        DB::run('INSERT INTO market_responses(id,listing_id,applicant_user_id,comment) VALUES(?,?,?,?)',
            [$key, $id, $user, Input::text($body, 'comment', 1000, false)]);
        Notices::market($l['owner_user_id'], 'Новый отклик на задание', 'marketListing', $id, $key);
        return ['response' => $key];
    }
    public static function responses(string $user, ? string $id, array $q): array
    {
        return self::paginate("SELECT r.*,l.title,u.display_name name FROM market_responses r JOIN market_listings l ON l.id=r.listing_id
            JOIN users u ON r.applicant_user_id=u.id WHERE " . ($id ? "l.id=? AND l.owner_user_id=? AND r.state='active'" : 'r.applicant_user_id=?') .
            " ORDER BY r.created_at DESC,r.id", $id ? [$id, $user] : [$user], $q);
    }
    public static function withdraw(string $user, string $id): array
    {
        if (!DB::run("UPDATE market_responses SET state='withdrawn' WHERE id=? AND applicant_user_id=? AND state='active'", [$id, $user])->rowCount()) self::changed();
        return ['id' => $id];
    }
    public static function profile(string $user, string $id, array $query): array
    {
        self::member($id);
        $p = self::person($id);
        $p['completed'] = DB::one("SELECT COUNT(*) n FROM market_orders WHERE status='completed' AND (customer_user_id=? OR performer_user_id=?)", [$id, $id])['n'];
        $p += DB::one('SELECT ROUND(AVG(rating),2) rating,COUNT(*) review_count FROM market_reviews WHERE published=1 AND target_user_id=?', [$id]);
        $p += DB::one('SELECT p.created_at registered_at
            FROM users u LEFT JOIN market_contact_profiles p ON p.user_id=u.id
            WHERE u.id=?', [$id]);
        $p['favorite'] = (bool) DB::one("SELECT target FROM market_favorites WHERE kind='person' AND user_id=? AND target=?", [$user, $id]);
        $p['reviews'] = self::paginate("SELECT r.id,r.rating,r.comment,r.created_at,u.display_name name FROM market_reviews r
            JOIN users u ON u.id=r.author_user_id WHERE r.published=1 AND r.target_user_id=? ORDER BY r.created_at DESC,r.id", [$id], $query);
        $p['services'] = self::catalog($user, ['owner' => $id, 'page' => $query['services'] ?? 1]);
        return $p;
    }
    public static function favorite(string $user, string $id, array $b): array
    {
        $kind = Input::text($b, 'kind', 12);
        if (!in_array($kind, ['listing', 'person'], true)) self::invalid('Неизвестный тип.');
        if (!empty($b['save'])) {
            self::active($user);
            if ($kind === 'listing') self::available(self::listing($id));
            else self::member($id);
            DB::run("INSERT IGNORE INTO market_favorites(user_id,kind,target) VALUES(?,?,?)", [$user, $kind, $id]);
        } else DB::run("DELETE FROM market_favorites WHERE user_id=? AND kind=? AND target=?", [$user, $kind, $id]);
        return ['id' => $id];
    }
    public static function report(string $user, string $id, string $reason, string $kind = 'listing'): array
    {
        self::active($user);
        if ($kind === 'listing') self::available(self::listing($id));
        elseif ($kind === 'person') {
            if ($user === $id) self::unavailable();
            self::member($id);
        } elseif ($kind === 'order') {
            if (!MarketOrders::participant(MarketOrders::get($id), $user)) self::unavailable();
        } elseif ($kind !== 'review' || !DB::one('SELECT id FROM market_reviews WHERE id=? AND published=1', [$id])) self::unavailable();
        MarketPayments::rejectContactText($reason);
        $event = DB::id();
        if (DB::run('INSERT IGNORE INTO market_reports(id,user_id,kind,target,reason) VALUES(?,?,?,?,?)', [$event, $user, $kind, $id, $reason])->rowCount()) {
            $count = (int) DB::one('SELECT COUNT(DISTINCT user_id) n FROM market_reports
                WHERE kind=? AND target=? AND created_at>=NOW()-INTERVAL 7 DAY', [$kind, $id])['n'];
            if ($count >= 3) {
                $admins = array_column(DB::all("SELECT user_id FROM market_members WHERE role IN ('admin','moderator') AND blocked=0"), 'user_id');
                Notices::marketFor([...$admins, Config::get('MARKET_OWNER_ID')], 'Несколько жалоб на один объект', 'marketReports', $id, gmdate('Y-m-d'));
            }
        }
        return ['id' => $id];
    }
}
