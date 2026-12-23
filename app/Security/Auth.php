<?php
declare(strict_types=1);
namespace StudPulse\Security;
use StudPulse\Config;
use StudPulse\Bars\{BarsJournal, BarsOfficialAdapter};
use StudPulse\Database\DB;
use StudPulse\Domain\{BarsMembership, JournalScope};
use StudPulse\Http\ApiError;
use StudPulse\Http\Request;
/**
 * Распознаёт браузерную сессию или API-токен и проверяет права пользователя и учебные полномочия.
 */
final class Auth
{
    public const USER_FIELDS = 'id,external_subject,provider,display_name,app_role,university_verified_at,status,created_at,avatar_version';
    public const JOURNAL_READ = 'journal:read';
    public const JOURNAL_WRITE = 'journal:write';
    public const JOURNAL_GROUP_PREFIX = 'journal:group:';
    public const SCOPES = [
        'profile:read',
        'schedule:read',
        'grades:read',
        'attendance:read',
        'homework:read',
        'homework:write',
        'materials:read',
        'materials:write',
        'notices:read',
        'notifications:read',
        'settings:read',
        'settings:write',
        self::JOURNAL_READ,
        self::JOURNAL_WRITE,
        'headman:write',
    ];
    public ?array $user = null;
    public ?array $session = null;
    public ?array $apiToken = null;
    public ?array $membership = null;
    private ?array $initialSettings = null;
    private const MEMBERSHIP = "(group_memberships m
        JOIN academic_groups g ON g.id=m.group_id AND g.archived_at IS NULL
        JOIN terms t ON t.id=m.term_id AND t.archived_at IS NULL AND UTC_DATE() BETWEEN t.begins_at AND t.ends_at)";
    private const ACTIVE = 'm.valid_from<=UTC_TIMESTAMP(6) AND m.valid_to>UTC_TIMESTAMP(6)';
    private const PRIORITY = " ORDER BY (m.role IN ('headman','deputy')) DESC,m.verified_at DESC,m.id DESC LIMIT 1";
    private string $rawSession = '';
    private ?array $verifiedJournal = null;
    /**
     * Разрешает учётные данные из заголовка API или браузерной cookie, затем загружает действующие
     * полномочия группы. Флаг $resolve используется при создании контекста из другого подтверждённого
     * источника.
     */
    public function __construct(Request $r, bool $resolve = true, bool $withSettings = false)
    {
        if (!$resolve) {
            return;
        }
        $header = $r->header('Authorization');
        if ($header !== '') {
            if (!preg_match('/^Bearer (sp_[A-Za-z0-9_-]{43})$/', $header, $bearerMatch)) {
                throw new ApiError(401, 'INVALID_TOKEN', 'Недействительный API-токен');
            }
            $this->apiToken = $this->resolveCredential($bearerMatch[1], true);
            if (!$this->apiToken) {
                throw new ApiError(401, 'INVALID_TOKEN', 'Токен отозван или истёк');
            }
            DB::run('UPDATE api_tokens SET last_used_at=UTC_TIMESTAMP(6) WHERE id=?', [$this->apiToken['id']]);
        } elseif (isset($_COOKIE['sp_session'])) {
            $this->rawSession = (string) $_COOKIE['sp_session'];
            $this->session = $this->resolveCredential($this->rawSession, false, $withSettings);
        }
    }
    /** Одна согласованная выборка. Отсутствие действующей группы не мешает входу. */
    private function resolveCredential(string $secret, bool $token, bool $withSettings = false): ?array
    {
        $table = $token ? 'api_tokens' : 'user_sessions';
        $fields = $token ? 'c.name,c.scopes' : 'c.authenticated_at,c.last_seen_at,
            c.last_seen_at<DATE_SUB(UTC_TIMESTAMP(6),INTERVAL 5 MINUTE) AS needs_touch';
        $condition = $token ? 'c.token_hash=? AND (c.expires_at IS NULL OR c.expires_at>UTC_TIMESTAMP(6))'
            : 'c.session_token_hash=? AND c.expires_at>UTC_TIMESTAMP(6)
                AND c.last_seen_at>DATE_SUB(UTC_TIMESTAMP(6),INTERVAL ? DAY)';
        $params = [Crypto::hash($secret)];
        if (!$token) {
            $params[] = (int) Config::get('SESSION_IDLE_DAYS', '7');
        }
        $settingsJoin = '';
        if ($withSettings) {
            $fields .= ',p.preferences,p.revision AS settings_revision';
            $settingsJoin = 'LEFT JOIN user_preferences p ON p.user_id=u.id';
        }
        $row = DB::one(
            "SELECT c.id AS credential_id,c.expires_at,$fields,
                u.id AS owner_id,u.provider,u.display_name,u.external_subject,u.app_role,u.university_verified_at,u.status,u.created_at,u.avatar_version,
                m.*,g.canonical_code,g.academic_year
             FROM $table c JOIN users u ON u.id=c.user_id AND u.status='active'
             $settingsJoin
             LEFT JOIN " . self::MEMBERSHIP . ' ON m.user_id=u.id AND ' . self::ACTIVE . "
             WHERE c.revoked_at IS NULL AND $condition" . self::PRIORITY,
            $params
        );
        if (!$row) {
            return null;
        }
        if ($withSettings) {
            $this->initialSettings = ['preferences' => $row['preferences'], 'revision' => $row['settings_revision']];
        }
        $this->user = ['id' => $row['owner_id']] + array_intersect_key($row, array_flip([
            'provider', 'display_name', 'external_subject', 'app_role', 'university_verified_at', 'status', 'created_at', 'avatar_version',
        ]));
        $credential = ['id' => $row['credential_id'], 'user_id' => $row['owner_id'], 'expires_at' => $row['expires_at']];
        if ($token) {
            $credential += ['name' => $row['name'], 'scopes' => $row['scopes']];
        } else {
            $credential += ['authenticated_at' => $row['authenticated_at'], 'last_seen_at' => $row['last_seen_at']];
            if ($row['needs_touch']) {
                DB::run(
                    'UPDATE user_sessions SET last_seen_at=UTC_TIMESTAMP(6) WHERE id=? AND revoked_at IS NULL
                     AND last_seen_at<DATE_SUB(UTC_TIMESTAMP(6),INTERVAL 5 MINUTE)',
                    [$row['credential_id']]
                );
            }
        }
        if ($row['id'] !== null) {
            $this->membership = array_intersect_key($row, array_flip([
                'id', 'user_id', 'group_id', 'term_id', 'role', 'verified_source', 'verified_at',
                'valid_from', 'valid_to', 'canonical_code', 'academic_year',
            ]));
        }
        return $credential;
    }
    /** Настройки из запроса запуска доступны только в рамках текущей сессии. */
    public function settingsRow(): ?array
    {
        return $this->initialSettings ?? DB::one(
            'SELECT preferences,revision FROM user_preferences WHERE user_id=?',
            [$this->user['id']]
        );
    }
    private function loadMembership(?string $id = null): void
    {
        $this->membership = DB::one(
            'SELECT m.*,g.canonical_code,g.academic_year FROM ' . self::MEMBERSHIP .
            ' WHERE m.user_id=? AND ' . self::ACTIVE . ($id === null ? self::PRIORITY : ' AND m.id=?'),
            $id === null ? [$this->user['id']] : [$this->user['id'], $id]
        );
    }
    public function refreshBarsMembership(): void
    {
        if (
            $this->membership
            || !$this->session
            || $this->apiToken
            || ($this->user['provider'] ?? null) !== 'bars'
            || Config::get('BARS_PROVIDER_MODE') !== 'official'
        ) {
            return;
        }
        try {
            $code = (new BarsOfficialAdapter($this, microtime(true) + 8))->verifiedMembershipGroup();
            if ($code !== '') {
                DB::transaction(
                    function () use ($code): void {
                        DB::one('SELECT id FROM users WHERE id=? FOR UPDATE', [$this->user['id']]);
                        BarsMembership::record($this->user['id'], $code);
                    }
                );
                $this->loadMembership();
            }
        } catch (ApiError) {
        }
    }
    public static function deviceLabel(string $agent, string $platformHint = ''): string
    {
        if (
            preg_match(
                '/^(?:Браузер|Microsoft Edge|(?:Google )?Chrome|Safari|Firefox)(?: · (?:Windows|macOS|iPhone|iPad|Android|Linux|ChromeOS|Apple))?$/uD',
                $agent
            )
        ) {
            return $agent;
        }
        $platform = match (true) {
            stripos($agent, 'iPad') !== false => 'iPad',
            stripos($agent, 'iPhone') !== false => 'iPhone',
            stripos($agent, 'Android') !== false => 'Android',
            stripos($agent, 'Windows') !== false => 'Windows',
            stripos($agent, 'CrOS') !== false => 'ChromeOS',
            stripos($agent, 'Macintosh') !== false => 'macOS',
            stripos($agent, 'Linux') !== false => 'Linux',
            default => '',
        };
        $browser = match (true) {
            preg_match('~(?:Edg(?:A|iOS)?|Edge)/~i', $agent) === 1 => 'Microsoft Edge',
            preg_match('~(?:Firefox|FxiOS)/~i', $agent) === 1 => 'Firefox',
            preg_match(
                '~(?:OPR|Opera|SamsungBrowser|YaBrowser|Vivaldi|HeadlessChrome|Electron)/|; wv\)~i',
                $agent
            ) === 1 => 'Браузер',
            preg_match('~(?:Chrome|CriOS)/~i', $agent) === 1 => $platform === 'Android' ? 'Chrome' : 'Google Chrome',
            str_contains($agent, 'Version/') && str_contains($agent, 'Safari/') => 'Safari',
            default => 'Браузер',
        };
        if (
            $platform === 'macOS'
            && in_array($browser, ['Safari', 'Браузер'], true)
            && str_contains($agent, 'Mac OS X 10_15_7')
            && trim($platformHint, '"') !== 'macOS'
        ) {
            $platform = 'Apple';
        }
        return $browser . ($platform === '' ? '' : ' · ' . $platform);
    }
    public static function issue(
        array $user,
        bool $remember = true,
        ?string $authenticatedAt = null,
        ?callable $afterIssue = null,
    ): array {
        $token = Crypto::token();
        $id = DB::id();
        $days = $remember ? (int) Config::get('SESSION_DAYS', '30') : 1;
        $expires = time() + $days * 86400;
        DB::run(
            'INSERT INTO user_sessions(id,user_id,session_token_hash,device_label,expires_at,authenticated_at) VALUES(?,?,?,?,?,?)',
            [
                $id,
                $user['id'],
                Crypto::hash($token),
                self::deviceLabel($_SERVER['HTTP_USER_AGENT'] ?? '', $_SERVER['HTTP_SEC_CH_UA_PLATFORM'] ?? ''),
                gmdate('Y-m-d H:i:s', $expires),
                $authenticatedAt ?? gmdate('Y-m-d H:i:s'),
            ]
        );
        $previous = $_COOKIE['sp_session'] ?? '';
        if (is_string($previous) && preg_match('/^[A-Za-z0-9_-]{43}$/D', $previous)) {
            $previousHash = Crypto::hash($previous);
            try {
                DB::run(
                    'UPDATE push_subscriptions p JOIN user_sessions s ON s.id=p.session_id AND s.user_id=p.user_id
                    SET p.session_id=? WHERE p.user_id=? AND s.session_token_hash=? AND s.revoked_at IS NULL AND p.enabled=1',
                    [$id, $user['id'], $previousHash]
                );
                DB::run(
                    'DELETE p FROM push_subscriptions p JOIN user_sessions s ON s.id=p.session_id AND s.user_id=p.user_id
                    WHERE p.user_id<>? AND s.session_token_hash=?',
                    [$user['id'], $previousHash]
                );
            } catch (\PDOException $error) {
                error_log('StudPulse push session: MySQL ' . (int) ($error->errorInfo[1] ?? 0));
            }
        }
        if ($afterIssue) {
            $afterIssue(['id' => $id, 'expires_at' => gmdate('Y-m-d H:i:s', $expires)]);
        }
        self::cookie($token, $remember ? $expires : 0);
        return [
            'csrf' => hash_hmac('sha256', 'csrf:' . $token, Config::get('SESSION_SECRET')),
            'userId' => $user['id'],
        ];
    }
    /**
     * Формирует ограниченный контекст для календарного доступа после проверки владельца и указанной записи
     * членства.
     */
    public static function forCalendarFeed(string $userId, ?string $membershipId): self
    {
        $auth = new self(new Request(), false);
        $auth->user = DB::one('SELECT ' . self::USER_FIELDS . " FROM users WHERE id=? AND status='active'", [$userId]);
        if (!$auth->user) {
            throw new ApiError(410, 'FEED_EXPIRED', 'Подписка недоступна');
        }
        if ($membershipId !== null) {
            $auth->loadMembership($membershipId);
            if (!$auth->membership) {
                throw new ApiError(
                    410,
                    'FEED_EXPIRED',
                    'Членство изменилось или истекло. Создайте новую подписку.'
                );
            }
        }
        $auth->apiToken = [
            'id' => 'calendar-feed',
            'scopes' => json_encode(['schedule:read', 'homework:read'], JSON_THROW_ON_ERROR),
        ];
        return $auth;
    }
    public static function cookie(string $token, int $expires): void
    {
        setcookie(
            'sp_session',
            $token,
            [
                'expires' => $expires,
                'path' => '/',
                'secure' => !Config::local(),
                'httponly' => true,
                'samesite' => Config::get('COOKIE_SAMESITE', 'Lax'),
            ]
        );
    }
    public function csrf(): ?string
    {
        return $this->session ? hash_hmac('sha256', 'csrf:' . $this->rawSession, Config::get('SESSION_SECRET')) : null;
    }
    public function require(string $scope = ''): void
    {
        if (!$this->user) {
            throw new ApiError(401, 'AUTH_REQUIRED', 'Войдите в StudPulse');
        }
        if (
            $scope !== ''
            && $this->apiToken
            && !in_array($scope, json_decode($this->apiToken['scopes'], true), true)
        ) {
            throw new ApiError(403, 'SCOPE_REQUIRED', 'Недостаточно полномочий токена');
        }
    }
    public function browserOnly(bool $recent = false, int $maxAgeSeconds = 900): void
    {
        $this->require();
        if (!$this->session || $this->apiToken) {
            throw new ApiError(403, 'BROWSER_SESSION_REQUIRED', 'Нужна браузерная сессия');
        }
        if ($recent && strtotime($this->session['authenticated_at'] . ' UTC') < time() - $maxAgeSeconds) {
            throw new ApiError(403, 'REAUTH_REQUIRED', 'Для этого действия повторите вход');
        }
    }
    /**
     * Для браузерной сессии проверяет токен, привязанный к секрету сессии, и происхождение запроса.
     * API-токен проходит собственную проверку полномочий.
     */
    public function verifyCsrf(Request $r): void
    {
        if ($this->apiToken) {
            return;
        }
        if (!$this->session || !hash_equals($this->csrf() ?? '', $r->header('X-CSRF-Token'))) {
            throw new ApiError(403, 'CSRF', 'Проверка безопасности не пройдена');
        }
        self::origin($r);
    }
    public static function origin(Request $r): void
    {
        $origin = $r->header('Origin');
        if (
            $origin === ''
            || !in_array(
                $origin,
                [
                    rtrim(Config::get('APP_BASE_URL'), '/'),
                    rtrim(Config::get('FRONTEND_ORIGIN'), '/'),
                ],
                true
            )
        ) {
            throw new ApiError(403, 'ORIGIN', 'Недопустимый источник запроса');
        }
    }
    public function group(): array
    {
        $this->require();
        if (!$this->membership) {
            throw new ApiError(403, 'GROUP_UNVERIFIED', 'Доступ появится после проверки учебной группы');
        }
        return $this->membership;
    }
    public function headman(): array
    {
        $membership = $this->group();
        if (!$this->canManageGroupContent()) {
            throw new ApiError(403, 'HEADMAN_REQUIRED', 'Нужна подтверждённая роль старосты');
        }
        return $membership;
    }
    public function canManageGroupContent(): bool
    {
        return ($this->membership['role'] ?? null) === 'headman';
    }
    /**
     * Проверяет действующую роль и подтверждение доступа к журналу БАРС. Для API дополнительно
     * ограничивает область действия токена.
     */
    public function journal(bool $allowToken = false): array
    {
        if ($allowToken && $this->apiToken) {
            $this->require(self::JOURNAL_READ);
        } else {
            $this->browserOnly();
        }
        if ($this->verifiedJournal !== null) {
            return $this->verifiedJournal;
        }
        if (Config::get('BARS_PROVIDER_MODE') === 'official') {
            if (($this->user['provider'] ?? '') === 'bars') {
                $grant = (new BarsOfficialAdapter($this, microtime(true) + 10))->verifiedJournal();
                if ($grant !== null) {
                    if ($this->apiToken) {
                        $this->require(self::JOURNAL_GROUP_PREFIX . $grant['externalGroup']);
                    }
                    return $this->verifiedJournal = JournalScope::resolve($grant);
                }
            }
        }
        throw new ApiError(
            403,
            'JOURNAL_ROLE_REQUIRED',
            'БАРС открывает журнал старосте и ответственным за журнал своей группы.'
        );
    }
    public function offlineContext(): ?string
    {
        if (!$this->session || $this->apiToken) {
            return null;
        }
        return Crypto::hash(
            'offline:'
                . implode(
                    ':',
                    [
                        $this->session['id'],
                        $this->user['id'],
                        $this->membership['group_id'] ?? '',
                        $this->membership['term_id'] ?? '',
                    ]
                )
        );
    }
    /** Данные для меню. Доступ к самому журналу проверяет journal() при каждом запросе. */
    public function publicJournal(): ?array
    {
        if (!$this->session || $this->apiToken) {
            return null;
        }
        try {
            $scope = $this->journal();
            return ['role' => $scope['role'], 'code' => $scope['canonical_code']];
        } catch (ApiError $error) {
            return in_array($error->errorCode, ['JOURNAL_ROLE_REQUIRED', 'BARS_LOGIN_REQUIRED'], true)
                ? null : ['unavailable' => true];
        }
    }
    public function publicUser(bool $checkJournal = false, bool $deferJournal = false): ?array
    {
        if (!$this->user) {
            return null;
        }
        $bars = DB::one(
            "SELECT c.ciphertext FROM provider_connections p JOIN provider_credentials c ON c.connection_id=p.id WHERE p.user_id=? AND p.provider='bars' AND p.connection_status='connected' AND c.expires_at>UTC_TIMESTAMP(6)",
            [$this->user['id']]
        );
        $barsData = $bars ? json_decode(Crypto::decrypt($bars['ciphertext']), true, 32, JSON_THROW_ON_ERROR) : [];
        $profile = $barsData['profile'] ?? null;
        $barsEmail = $profile['email'] ?? $barsData['studyCache']['grades']['value']['profile']['email'] ?? $barsData['studyCache']['navigation']['value']['profile']['email'] ?? null;
        $barsEmail = filter_var($barsEmail, FILTER_VALIDATE_EMAIL) ?: null;
        $pending = $checkJournal && $deferJournal && $profile && $this->session && !$this->apiToken;
        $journal = $checkJournal && !$pending ? $this->publicJournal() : null;
        $headman = $checkJournal && $this->session && !$this->apiToken && !empty($profile['group']) ? BarsJournal::cachedHeadman($profile['group']) : null;
        $offlineUntil = null;
        if ($this->session && !$this->apiToken) {
            $limits = [
                time() + 3 * 86400,
                strtotime($this->session['expires_at'] . ' UTC'),
                strtotime($this->session['last_seen_at'] . ' UTC') + (int) Config::get('SESSION_IDLE_DAYS', '7') * 86400,
            ];
            if (!empty($this->membership['valid_to'])) {
                $limits[] = strtotime($this->membership['valid_to'] . ' UTC');
            }
            $offlineUntil = (int) min($limits) * 1000;
        }
        return [
            'id' => $this->user['id'],
            'displayName' => $profile['name'] ?? $this->user['display_name'],
            'email' => $barsEmail,
            'emailVerified' => $barsEmail !== null,
            'universityIdentityVerified' => $this->user['university_verified_at'] !== null,
            'barsConnected' => $profile !== null,
            'universityProfile' => $profile,
            'officialOperationsAuthorized' => false,
            'group' => $this->membership ? [
                'id' => $this->membership['group_id'],
                'code' => $this->membership['canonical_code'],
                'termId' => $this->membership['term_id'],
                'role' => $this->membership['role'],
                'canManageContent' => $this->canManageGroupContent(),
                'verifiedSource' => $this->membership['verified_source'],
                'validTo' => $this->membership['valid_to'],
            ] : null,
            'journal' => $journal,
            ...($pending ? ['journalPending' => true] : []),
            ...($pending && isset($barsData['navigation']) ? ['barsNavigationReady' => true] : []),
            'journalHeadman' => $headman,
            'offlineUntil' => $offlineUntil,
            'offlineContext' => $this->offlineContext(),
        ];
    }
}
