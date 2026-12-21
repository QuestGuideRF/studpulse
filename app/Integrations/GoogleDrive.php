<?php
declare(strict_types=1);
namespace StudPulse\Integrations;
use StudPulse\Config;
use StudPulse\Database\DB;
use StudPulse\Security\{Auth, Crypto};
use StudPulse\Domain\Backup;
use StudPulse\Http\{ApiError, Idempotency, Request};
/**
 * Управляет OAuth-подключением Google Drive, токенами доступа и резервными копиями аккаунта.
 */
final class GoogleDrive
{
    public const APPDATA_SCOPE = 'https://www.googleapis.com/auth/drive.appdata';
    public const FILE_SCOPE = 'https://www.googleapis.com/auth/drive.file';
    public const SYNC_SCOPE = 'https://www.googleapis.com/auth/drive';
    public function configured(): bool
    {
        return Config::get('GOOGLE_CLIENT_ID') !== '' && Config::get('GOOGLE_CLIENT_SECRET') !== '' && str_starts_with(Config::get('GOOGLE_REDIRECT_URI'), 'https://');
    }
    public function status(Auth $a): array
    {
        $a->browserOnly();
        $connection = DB::one(
            'SELECT scopes,expiry,revoked_at,google_subject,google_subject IS NOT NULL AS account_confirmed FROM google_connections WHERE user_id=?',
            [$a->user['id']]
        );
        $connected = $connection && $connection['revoked_at'] === null;
        $scopes = json_decode($connection['scopes'] ?? 'null', true);
        $fileGranted = $connected && $connection['account_confirmed'] && is_array($scopes)
            && array_intersect([self::FILE_SCOPE, self::SYNC_SCOPE], $scopes);
        $library = $fileGranted ? DriveLibrary::status($a->user['id'], $connection['google_subject']) : ['available' => false];
        unset($connection['google_subject']);
        return [
            'configured' => $this->configured(),
            'connected' => $connected,
            'fileGranted' => $fileGranted,
            'connection' => $connection,
            'scope' => 'drive.appdata drive.file',
            'library' => $library,
            'lastBackup' => DB::one(
                'SELECT id,status,finished_at,error_redacted FROM google_backup_jobs WHERE user_id=? ORDER BY started_at DESC LIMIT 1',
                [$a->user['id']]
            ),
            'calendar' => 'not_configured',
            'binaryBackup' => 'group_library',
        ];
    }
    /**
     * Начинает OAuth-подключение. Состояние операции связывает обратный вызов с текущим пользователем и
     * выбранным вариантом подключения.
     */
    public function start(Auth $a, ?Request $request = null): array
    {
        $a->browserOnly();
        $scope = self::APPDATA_SCOPE . ' ' . self::FILE_SCOPE;
        $syncConsent = ($request?->body['syncAccess'] ?? false) === true;
        $drawConsent = ($request?->body['drawAccess'] ?? false) === true;
        if ($syncConsent) {
            $root = DriveSync::groupRoot(DriveSync::manager($a));
            if ($root && $root['user_id'] !== $a->user['id']) {
                throw new ApiError(403, 'DRIVE_SYNC_OWNER', 'Доступ к папке подтверждает владелец подключения');
            }
        }
        if ($syncConsent || $drawConsent) {
            $scope .= ' ' . self::SYNC_SCOPE;
        }
        if (!$this->configured()) {
            throw new ApiError(
                503,
                'GOOGLE_NOT_CONFIGURED',
                'Нужны собственные Google OAuth credentials и HTTPS callback'
            );
        }
        $state = Crypto::token();
        $verifier = Crypto::token();
        $challenge = rtrim(strtr(base64_encode(hash('sha256', $verifier, true)), '+/', '-_'), '=');
        DB::run(
            "INSERT INTO oauth_states(id,user_id,session_id,provider,hashed_nonce,verifier_encrypted,expires_at) VALUES(?,?,?,?,?,?,DATE_ADD(UTC_TIMESTAMP(6),INTERVAL 10 MINUTE))",
            [
                DB::id(),
                $a->user['id'],
                $a->session['id'],
                $syncConsent ? 'google_sync' : ($drawConsent ? 'google_draw' : 'google'),
                Crypto::hash($state),
                Crypto::encrypt($verifier),
            ]
        );
        $params = [
            'client_id' => Config::get('GOOGLE_CLIENT_ID'),
            'redirect_uri' => Config::get('GOOGLE_REDIRECT_URI'),
            'response_type' => 'code',
            'scope' => $scope,
            'state' => $state,
            'code_challenge' => $challenge,
            'code_challenge_method' => 'S256',
            'access_type' => 'offline',
            'prompt' => 'consent',
            'include_granted_scopes' => 'true',
        ];
        return ['url' => 'https://accounts.google.com/o/oauth2/v2/auth?' . http_build_query($params)];
    }
    public function retryLibrary(Auth $a, Request $r): array
    {
        $a->browserOnly();
        DriveLibrary::requireConnection($a);
        $phase = $r->body['phase'] ?? 'folders';
        if (!in_array($phase, ['folders', 'copy', 'delete'], true)) {
            throw new ApiError(422, 'DRIVE_ACTION', 'Выберите действие с копиями');
        }
        return DriveLibrary::execute(
            user: $a->user['id'],
            phase: $phase,
            after: DriveLibrary::cursor($r->body['after'] ?? '')
        );
    }
    /**
     * Проверяет OAuth-состояние и сохраняет подключение после обмена кода на токены. Идентификатор Google
     * необходим для привязки к правильному аккаунту.
     */
    public function callback(Auth $a, Request $r): array
    {
        $a->browserOnly();
        return Idempotency::whileAccountActive($a->user['id'], fn(): array => $this->completeCallback($a, $r));
    }
    private function completeCallback(Auth $a, Request $r): array
    {
        if (!$this->configured()) {
            throw new ApiError(503, 'GOOGLE_NOT_CONFIGURED', 'Google не настроен');
        }
        $state = DB::one(
            "SELECT * FROM oauth_states WHERE hashed_nonce=? AND user_id=? AND session_id=? AND provider IN ('google','google_sync','google_draw') AND used_at IS NULL AND expires_at>UTC_TIMESTAMP(6)",
            [Crypto::hash((string) ($_GET['state'] ?? '')), $a->user['id'], $a->session['id']]
        );
        if (!$state) {
            throw new ApiError(400, 'OAUTH_STATE', 'OAuth state истёк или не совпадает');
        }
        if (
            !DB::run(
                'UPDATE oauth_states SET used_at=UTC_TIMESTAMP(6) WHERE id=? AND used_at IS NULL AND expires_at>UTC_TIMESTAMP(6)',
                [$state['id']]
            )->rowCount()
        ) {
            throw new ApiError(400, 'OAUTH_STATE', 'OAuth state уже использован');
        }
        if (isset($_GET['error'])) {
            throw new ApiError(409, 'GOOGLE_CONSENT_DENIED', 'Подключение Google отменено');
        }
        if ($state['provider'] === 'google_sync') {
            $root = DriveSync::groupRoot(DriveSync::manager($a));
            if ($root && $root['user_id'] !== $a->user['id']) {
                throw new ApiError(403, 'DRIVE_SYNC_OWNER', 'Доступ к папке подтверждает владелец подключения');
            }
        }
        $response = HttpClient::request(
            'POST',
            'https://oauth2.googleapis.com/token',
            ['Content-Type: application/x-www-form-urlencoded'],
            http_build_query(
                [
                    'client_id' => Config::get('GOOGLE_CLIENT_ID'),
                    'client_secret' => Config::get('GOOGLE_CLIENT_SECRET'),
                    'redirect_uri' => Config::get('GOOGLE_REDIRECT_URI'),
                    'grant_type' => 'authorization_code',
                    'code' => (string) ($_GET['code'] ?? ''),
                    'code_verifier' => Crypto::decrypt($state['verifier_encrypted']),
                ]
            )
        );
        $tokens = $response['json'];
        $scopes = is_array($tokens) ? preg_split('/\s+/', (string) ($tokens['scope'] ?? ''), -1, PREG_SPLIT_NO_EMPTY) : [];
        if (
            empty($tokens['access_token'])
            || !in_array(self::APPDATA_SCOPE, $scopes, true)
            || !array_intersect([self::FILE_SCOPE, self::SYNC_SCOPE], $scopes)
            || in_array($state['provider'], ['google_sync', 'google_draw'], true) && !in_array(self::SYNC_SCOPE, $scopes, true)
        ) {
            throw new ApiError(
                422,
                'GOOGLE_SCOPE',
                'Разрешите доступ к файлам StudPulse и к резервным копиям Google Drive'
            );
        }
        $about = HttpClient::request(
            'GET',
            'https://www.googleapis.com/drive/v3/about?fields=user(permissionId)',
            ['Authorization: Bearer ' . $tokens['access_token']]
        )['json'];
        $permission = $about['user']['permissionId'] ?? null;
        if (!is_string($permission) || $permission === '') {
            throw new ApiError(502, 'GOOGLE_IDENTITY', 'Google не подтвердил аккаунт Drive');
        }
        $account = hash('sha256', $permission);
        if (
            in_array(self::SYNC_SCOPE, $scopes, true)
            && DB::one(
                'SELECT id FROM drive_sync_roots WHERE user_id=? AND active=1 AND account_key<>? LIMIT 1',
                [$a->user['id'], $account]
            )
        ) {
            throw new ApiError(422, 'GOOGLE_SCOPE', 'Для общей папки подтвердите тот же Google-аккаунт');
        }
        $expiry = gmdate('Y-m-d H:i:s', time() + (int) ($tokens['expires_in'] ?? 3600));
        DB::transaction(
            function () use ($a, $account, $scopes, $tokens, $expiry, $state): void {
                if (
                    !DB::one(
                        'SELECT id FROM user_sessions WHERE id=? AND user_id=? AND revoked_at IS NULL AND expires_at>UTC_TIMESTAMP(6) FOR UPDATE',
                        [$a->session['id'], $a->user['id']]
                    )
                ) {
                    throw new ApiError(401, 'AUTH_REQUIRED', 'Сессия StudPulse истекла');
                }
                // Отключение удаляет также начатые OAuth-сессии. Пока Google
                // отвечал, пользователь мог отменить доступ и подключиться заново.
                // Порядок блокировок такой же, как при отключении.
                $old = DB::one(
                    'SELECT google_subject,tokens_encrypted,revoked_at FROM google_connections WHERE user_id=? FOR UPDATE',
                    [$a->user['id']]
                );
                if (!DB::one(
                    'SELECT id FROM oauth_states WHERE id=? AND user_id=? AND session_id=?
                     AND used_at IS NOT NULL AND expires_at>UTC_TIMESTAMP(6) FOR UPDATE',
                    [$state['id'], $a->user['id'], $a->session['id']]
                )) {
                    throw new ApiError(409, 'GOOGLE_CONNECTION_CHANGED', 'Подключение Google изменилось');
                }
                if (empty($tokens['refresh_token']) && $old && $old['revoked_at'] === null
                    && $old['google_subject'] === $account) {
                    $tokens['refresh_token'] = self::accessTokens($old)['refresh_token'] ?? null;
                }
                if (empty($tokens['refresh_token'])) {
                    throw new ApiError(
                        422,
                        'GOOGLE_OFFLINE_ACCESS',
                        'Google не разрешил фоновый доступ. Подключите Drive повторно.'
                    );
                }
                DB::run(
                    'INSERT INTO google_connections(user_id,google_subject,scopes,tokens_encrypted,expiry) VALUES(?,?,?,?,?) AS incoming ON DUPLICATE KEY UPDATE google_subject=incoming.google_subject,scopes=incoming.scopes,tokens_encrypted=incoming.tokens_encrypted,expiry=incoming.expiry,revoked_at=NULL',
                    [
                        $a->user['id'],
                        $account,
                        json_encode($scopes, JSON_THROW_ON_ERROR),
                        Crypto::encrypt(json_encode($tokens, JSON_THROW_ON_ERROR)),
                        $expiry,
                    ]
                );
            }
        );
        try {
            $library = DriveLibrary::execute(user: $a->user['id'], phase: 'folders');
        } catch (\Throwable $error) {
            error_log('StudPulse Drive setup: ' . get_class($error) . ' · ' . $r->correlationId);
            $library = ['failed' => 1, 'next' => null];
        }
        return [
            'connected' => true,
            'library' => $library,
            'draw' => $state['provider'] === 'google_draw',
        ];
    }
    private function bearer(Auth $a): string
    {
        return $this->bearerFor($a->user['id']);
    }
    /**
     * Возвращает заголовок авторизации для конкретного подключения. При обновлении срока действия
     * блокировка не даёт параллельным запросам перезаписать данные токена.
     */
    public function bearerFor(string $userId, ?string $account = null): string
    {
        $connection = self::activeConnection($userId, $account);
        if (strtotime($connection['expiry'] . ' UTC') >= time() + 60) {
            return 'Authorization: Bearer ' . self::accessTokens($connection)['access_token'];
        }

        // Сайт и фоновые задания могут одновременно обнаружить истёкший токен.
        // Не держим транзакцию открытой во время сетевого запроса.
        $lock = 'drive-oauth:' . $userId;
        if (!(int) DB::one('SELECT GET_LOCK(?,2) AS acquired', [$lock])['acquired']) {
            throw new ApiError(503, 'DRIVE_NETWORK', 'Доступ к Google Drive обновляется. Повторите запрос.');
        }
        try {
            $subject = $connection['google_subject'];
            $connection = self::activeConnection($userId, $account);
            if ($connection['google_subject'] !== $subject) {
                throw new ApiError(409, 'GOOGLE_REAUTH_REQUIRED', 'Изменилось подключение Google Drive');
            }
            $tokens = self::accessTokens($connection);
            if (strtotime($connection['expiry'] . ' UTC') >= time() + 60) {
                return 'Authorization: Bearer ' . $tokens['access_token'];
            }
            if (!isset($tokens['refresh_token'])) {
                throw new ApiError(409, 'GOOGLE_REAUTH_REQUIRED', 'Повторите подключение Google');
            }
            try {
                $new = HttpClient::request(
                    'POST',
                    'https://oauth2.googleapis.com/token',
                    ['Content-Type: application/x-www-form-urlencoded'],
                    http_build_query(
                        [
                            'client_id' => Config::get('GOOGLE_CLIENT_ID'),
                            'client_secret' => Config::get('GOOGLE_CLIENT_SECRET'),
                            'refresh_token' => $tokens['refresh_token'],
                            'grant_type' => 'refresh_token',
                        ]
                    )
                )['json'];
            } catch (ApiError $e) {
                if ($e->errorCode === 'GOOGLE_INVALID_GRANT' || $e->errorCode === 'GOOGLE_REAUTH_REQUIRED') {
                    DB::run(
                        "UPDATE google_connections SET revoked_at=UTC_TIMESTAMP(6),tokens_encrypted=''
                         WHERE user_id=? AND revoked_at IS NULL AND google_subject <=> ?
                         AND CAST(tokens_encrypted AS BINARY)=?",
                        [$userId, $connection['google_subject'], $connection['tokens_encrypted']]
                    );
                }
                throw $e;
            }
            if (!is_string($new['access_token'] ?? null) || $new['access_token'] === '') {
                throw new ApiError(502, 'GOOGLE_RESPONSE', 'Некорректный ответ Google');
            }
            $tokens = array_replace($tokens, $new);
            if (
                !DB::run(
                    'UPDATE google_connections SET tokens_encrypted=?,expiry=?
                     WHERE user_id=? AND revoked_at IS NULL AND google_subject <=> ?
                     AND CAST(tokens_encrypted AS BINARY)=?',
                    [
                        Crypto::encrypt(json_encode($tokens, JSON_THROW_ON_ERROR)),
                        gmdate('Y-m-d H:i:s', time() + (int) ($new['expires_in'] ?? 3600)),
                        $userId,
                        $connection['google_subject'],
                        $connection['tokens_encrypted'],
                    ]
                )->rowCount()
            ) {
                throw new ApiError(409, 'GOOGLE_CONNECTION_CHANGED', 'Подключение Google изменилось');
            }
            return 'Authorization: Bearer ' . $tokens['access_token'];
        } finally {
            DB::run('SELECT RELEASE_LOCK(?)', [$lock]);
        }
    }

    private static function activeConnection(string $userId, ?string $account): array
    {
        $connection = DB::one(
            'SELECT google_subject,tokens_encrypted,expiry FROM google_connections WHERE user_id=? AND revoked_at IS NULL AND (? IS NULL OR google_subject=?)',
            [$userId, $account, $account]
        );
        if (!$connection) {
            throw new ApiError(409, 'GOOGLE_REAUTH_REQUIRED', 'Подключите Google Drive');
        }
        return $connection;
    }

    private static function accessTokens(array $connection): array
    {
        try {
            $cipher = $connection['tokens_encrypted'];
            if (!str_contains($cipher, '.')) {
                throw new \RuntimeException('Invalid Google token envelope');
            }
            $tokens = json_decode(Crypto::decrypt($cipher), true, 32, JSON_THROW_ON_ERROR);
        } catch (\RuntimeException | \SodiumException | \JsonException) {
            throw new ApiError(
                409,
                'GOOGLE_TOKEN_UNREADABLE',
                'Планировщик не смог прочитать сохранённое подключение Google. Проверьте, что сайт и PHP CLI используют одну конфигурацию ключа шифрования, или подтвердите доступ Google заново.'
            );
        }
        if (!is_array($tokens) || !is_string($tokens['access_token'] ?? null) || $tokens['access_token'] === '') {
            throw new ApiError(
                409,
                'GOOGLE_REAUTH_REQUIRED',
                'В сохранённом подключении отсутствует токен доступа. Подключите Google Drive заново.'
            );
        }
        return $tokens;
    }

    public function backup(Auth $a): array
    {
        $a->browserOnly();
        return $this->backupFor($a, DB::id());
    }
    /**
     * Проверяет владельца подключения и готовит резервную копию из переданного или заново построенного
     * манифеста.
     */
    public function backupFor(Auth $a, string $id, ?string $account = null, ?array $manifest = null): array
    {
        $auth = $this->bearerFor($a->user['id'], $account);
        DB::run(
            "INSERT IGNORE INTO google_backup_jobs(id,user_id,status,started_at) VALUES(?,?,'running',UTC_TIMESTAMP(6))",
            [$id, $a->user['id']]
        );
        if ($account !== null) {
            $existing = HttpClient::request(
                'GET',
                'https://www.googleapis.com/drive/v3/files?'
                    . http_build_query(
                        [
                            'spaces' => 'appDataFolder',
                            'fields' => 'files(id)',
                            'q' => "name='studpulse-$id.json.enc' and trashed=false",
                        ],
                        '',
                        '&',
                        PHP_QUERY_RFC3986
                    ),
                [$auth]
            )['json']['files'][0]['id'] ?? null;
            if ($existing) {
                DB::run(
                    "UPDATE google_backup_jobs SET status='completed',finished_at=UTC_TIMESTAMP(6),remote_file_id=? WHERE id=?",
                    [$existing, $id]
                );
                return ['id' => $id, 'remoteFileId' => $existing, 'includes' => 'settings_only'];
            }
        }
        try {
            $content = Crypto::encrypt(json_encode($manifest ?? Backup::manifest($a), JSON_UNESCAPED_UNICODE | JSON_THROW_ON_ERROR));
            $boundary = 'sp' . bin2hex(random_bytes(16));
            $meta = json_encode(
                ['name' => 'studpulse-' . $id . '.json.enc', 'parents' => ['appDataFolder']],
                JSON_THROW_ON_ERROR
            );
            $body = "--$boundary\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n$meta\r\n--$boundary\r\nContent-Type: application/octet-stream\r\n\r\n$content\r\n--$boundary--\r\n";
            $f = HttpClient::request(
                'POST',
                'https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart',
                [$auth, 'Content-Type: multipart/related; boundary=' . $boundary],
                $body
            )['json'];
            if (!isset($f['id'])) {
                throw new ApiError(502, 'GOOGLE_RESPONSE', 'Файл копии не подтверждён');
            }
            DB::run(
                "UPDATE google_backup_jobs SET status='completed',finished_at=UTC_TIMESTAMP(6),remote_file_id=? WHERE id=?",
                [$f['id'], $id]
            );
            return ['id' => $id, 'remoteFileId' => $f['id'], 'includes' => 'settings_only'];
        } catch (\Throwable $e) {
            DB::run(
                "UPDATE google_backup_jobs SET status='failed',finished_at=UTC_TIMESTAMP(6),error_redacted='Google backup failed' WHERE id=?",
                [$id]
            );
            throw $e;
        }
    }
    public function files(Auth $a): array
    {
        $a->browserOnly();
        return HttpClient::request(
            'GET',
            'https://www.googleapis.com/drive/v3/files?spaces=appDataFolder&pageSize=50&fields=files(id,name,modifiedTime)&orderBy=modifiedTime%20desc',
            [$this->bearer($a)]
        )['json'] ?? [];
    }
    public function preview(Auth $a, Request $r): array
    {
        $a->browserOnly(true);
        $id = $r->body['fileId'] ?? '';
        if (!is_string($id) || !preg_match('/^[A-Za-z0-9_-]{1,150}$/', $id)) {
            throw new ApiError(422, 'VALIDATION', 'Некорректный файл');
        }
        $raw = HttpClient::request(
            'GET',
            'https://www.googleapis.com/drive/v3/files/' . rawurlencode($id) . '?alt=media',
            [$this->bearer($a)]
        )['raw'];
        $manifest = json_decode(Crypto::decrypt($raw), true, 32, JSON_THROW_ON_ERROR);
        $plan = Backup::preview($a, $manifest);
        return [
            'plan' => $plan,
            'manifest' => $manifest,
            'confirmation' => Crypto::hash($a->user['id'] . json_encode($manifest, JSON_THROW_ON_ERROR)),
        ];
    }
    /**
     * Получает выбранный манифест и передаёт его механизму восстановления после проверок текущего
     * подключения.
     */
    public function restore(Auth $a, Request $r): array
    {
        $a->browserOnly(true);
        $manifest = $r->body['manifest'] ?? [];
        if (
            ($r->body['confirmed'] ?? false) !== true
            || !hash_equals(
                Crypto::hash($a->user['id'] . json_encode($manifest, JSON_THROW_ON_ERROR)),
                (string) ($r->body['confirmation'] ?? '')
            )
        ) {
            throw new ApiError(422, 'RESTORE_CONFIRM', 'Нужны предпросмотр и явное подтверждение');
        }
        return Backup::restore($a, $manifest);
    }
    public function disconnect(Auth $a, ?callable $finishErasure = null): array
    {
        $a->browserOnly();
        $user = $a->user['id'];
        $lock = 'studpulse:drive';
        if (!(int) DB::one('SELECT GET_LOCK(?,2) AS acquired', [$lock])['acquired']) {
            throw new ApiError(
                409,
                'DRIVE_BUSY',
                'Google Drive сейчас синхронизируется. Повторите отключение немного позже.'
            );
        }
        try {
            [$tokens, $cleanup, $cleanupWarning] = DB::transaction(
                function () use ($user, $finishErasure): array {
                    $c = DB::one(
                        'SELECT google_subject,tokens_encrypted,revoked_at FROM google_connections WHERE user_id=? FOR UPDATE',
                        [$user]
                    );
                    $account = $c['google_subject'] ?? null;
                    $root = $account === null ? null : DB::one(
                        "SELECT drive_id FROM google_drive_folders
                    WHERE user_id=? AND account_key=? AND folder_key='root'",
                        [$user, $account]
                    );
                    $cleanup = 'none';
                    if ($root) {
                        if ($c['revoked_at'] !== null) {
                            $cleanup = 'unavailable';
                        } else {
                            $auth = null;
                            try {
                                $cleanup = DrivePersonalFolder::trash(
                                    $user,
                                    $account,
                                    $root['drive_id'],
                                    function (
                                        string $method,
                                        string $url,
                                        array $headers = [],
                                        ?string $body = null,
                                    ) use (
                                        $user,
                                        $account,
                                        &$auth
                                    ): array {
                                        $auth ??= $this->bearerFor($user, $account);
                                        return DriveHttp::request($method, $url, [$auth, ...$headers], $body);
                                    }
                                );
                            } catch (ApiError $error) {
                                if (
                                    !in_array(
                                        $error->errorCode,
                                        [
                                            'GOOGLE_REAUTH_REQUIRED',
                                            'GOOGLE_INVALID_GRANT',
                                            'GOOGLE_TOKEN_UNREADABLE',
                                        ],
                                        true
                                    )
                                ) {
                                    throw $error;
                                }
                                $cleanup = 'unavailable';
                            }
                        }
                    }
                    $copiesConfirmed = true;
                    if ($finishErasure) {
                        if (
                            $cleanup === 'none'
                            && DB::one(
                                "SELECT 1 FROM google_drive_folders
                        WHERE user_id=? AND folder_key='root' AND drive_id IS NOT NULL LIMIT 1",
                                [$user]
                            )
                        ) {
                            $cleanup = 'unavailable';
                        }
                        if ($account !== null && $c['revoked_at'] === null && $cleanup !== 'shared') {
                            $copiesConfirmed = DriveLibrary::eraseAccountCopies($user, $account);
                        }
                        $remaining = DB::one(
                            "SELECT 1 FROM google_drive_copies c WHERE c.recipient_user_id=?
                        AND c.drive_id IS NOT NULL AND c.status<>'deleted' AND NOT EXISTS(
                            SELECT 1 FROM drive_sync_entries e JOIN drive_sync_roots r ON r.id=e.root_id
                            WHERE r.user_id=c.recipient_user_id AND r.account_key=c.account_key AND e.remote_id=c.drive_id
                        ) LIMIT 1",
                            [$user]
                        );
                        $copiesConfirmed = $copiesConfirmed && !$remaining;
                    }
                    if ($finishErasure) Idempotency::requireActive($user, exclusive: true);
                    $updated = $c && $c['revoked_at'] === null ? DB::one('SELECT tokens_encrypted FROM google_connections WHERE user_id=?', [$user]) : null;
                    DB::run('DELETE FROM google_connections WHERE user_id=?', [$user]);
                    DB::run(
                        "DELETE FROM oauth_states WHERE user_id=? AND provider IN ('google','google_sync','google_draw')",
                        [$user]
                    );
                    $cleanupWarning = !in_array($cleanup, ['none', 'trashed'], true) || !$copiesConfirmed;
                    if ($finishErasure) {
                        $finishErasure($cleanupWarning);
                    }
                    return [$updated['tokens_encrypted'] ?? null, $cleanup, $cleanupWarning];
                }
            );
        } finally {
            DB::run('SELECT RELEASE_LOCK(?)', [$lock]);
        }
        $revoked = false;
        if ($tokens) {
            try {
                $credentials = json_decode(Crypto::decrypt($tokens), true, 32, JSON_THROW_ON_ERROR);
                HttpClient::request(
                    'POST',
                    'https://oauth2.googleapis.com/revoke',
                    ['Content-Type: application/x-www-form-urlencoded'],
                    http_build_query(['token' => $credentials['refresh_token'] ?? $credentials['access_token']])
                );
                $revoked = true;
            } catch (\Throwable) {
            }
        }
        return [
            'disconnected' => true,
            'remoteRevocationConfirmed' => $revoked,
            'remoteFilesDeleted' => $cleanup === 'trashed',
            'folderCleanup' => $cleanup,
            ...$finishErasure ? ['driveCleanupWarning' => $cleanupWarning] : [],
        ];
    }
}
