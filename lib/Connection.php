<?php
declare(strict_types=1);

namespace StudPulse\Ntb;

use PDOException;
use StudPulse\Config;
use StudPulse\Database\DB;
use StudPulse\Http\ApiError;
use StudPulse\Security\{Auth, Crypto};

final class Connection
{
    public static function allowed(): bool
    {
        return Config::get('NTB_OPAC_APPROVED', 'true') === 'true';
    }

    public static function loginState(Auth $auth): string
    {
        if (!self::allowed()) {
            return 'disabled';
        }
        return ReaderCard::profileName($auth->user) === null ? 'bars_required' : 'login';
    }

    public static function find(Auth $auth): ?array
    {
        $auth->browserOnly();
        if (self::loginState($auth) !== 'login') {
            return null;
        }
        try {
            $row = self::row($auth->user['id'], $auth->session['id']);
            if ($row) {
                self::state($row);
                return $row;
            }
        } catch (ApiError $error) {
            if ($error->errorCode !== 'NTB_LOGIN' && $error->errorCode !== 'NTB_CARD_STORAGE') {
                throw $error;
            }
        } catch (PDOException $error) {
            if (!ReaderCard::schemaMissing($error)) {
                throw $error;
            }
        }
        return null;
    }

    public static function status(Auth $auth, ?array $row): array
    {
        $snapshot = ReaderCard::snapshot($auth);
        $card = $snapshot ? ReaderCard::decode($auth->user['id'], $snapshot) : null;
        $state = $row ? 'connected' : self::loginState($auth);
        $canResume = $state === 'login' && $card !== null;
        $personalPassword = $canResume && ($card['requiresPassword']
            || ReaderCard::defaultPassword(ReaderCard::profileName($snapshot) ?? '') === '');
        return [
            'state' => $state,
            'hasSavedTicket' => $snapshot !== null && $snapshot['binding_version'] !== null,
            'canSave' => $snapshot !== null,
            'needsDisconnect' => !$row && !$canResume && !empty($snapshot['has_device']),
            'generation' => $row ? self::state($row)['scope'] : null,
            'canResume' => $canResume,
            'canAutoResume' => $canResume && !$personalPassword && !(int)$snapshot['ntb_auto_blocked']
                && Config::bool('NTB_AUTO_RESUME'),
            'requiresPassword' => $personalPassword,
            'revision' => $snapshot ? ReaderCard::revision($auth, $snapshot) : null,
            'csrf' => $auth->csrf(),
            'remindersAllowed' => Config::bool('NTB_LOANS_VERIFIED'),
        ];
    }

    public static function manage(Auth $auth, #[\SensitiveParameter] array $input): array
    {
        $action = $input['action'] ?? (isset($input['disconnect']) ? 'disconnect' : 'connect');
        if (!in_array($action, ['connect', 'resume', 'replace', 'disconnect', 'forget'], true)) {
            throw new ApiError(422, 'NTB_ACTION', 'Выберите действие с читательским билетом.');
        }
        $auth->browserOnly(recent: in_array($action, ['replace', 'forget'], true));
        if ($action === 'forget' && ($input['confirmForget'] ?? '') !== '1') {
            throw new ApiError(422, 'NTB_CONFIRM', 'Подтвердите удаление читательского билета.');
        }
        if ($action === 'replace' && ($input['confirmReplace'] ?? '') !== '1') {
            throw new ApiError(422, 'NTB_CONFIRM', 'Подтвердите замену читательского билета.');
        }
        $snapshot = ReaderCard::snapshot($auth);
        if ($action === 'disconnect' || $action === 'forget') {
            return self::disconnect($auth, $input, $action === 'forget', $snapshot);
        }
        if (!self::allowed()) {
            throw new ApiError(403, 'NTB_DISABLED', 'Подключение читательского билета временно недоступно.');
        }
        if (!$snapshot) {
            throw ReaderCard::needsMigration();
        }
        if (isset($input['action']) && !isset($input['revision'])) {
            throw self::connectionChanged();
        }
        $expected = $input['revision'] ?? null;
        $existing = self::find($auth);
        if ($existing && is_string($expected) && in_array($action, ['connect', 'replace'], true)) {
            $active = self::state($existing);
            if (isset($active['receipt']) && hash_equals($active['receipt'], self::receipt($input, $action) ?? '')) {
                return ['connected' => true, 'generation' => $active['scope']];
            }
        }
        if ($expected !== null || $action !== 'connect') {
            self::checkRevision($auth, $snapshot, $expected);
        }
        if ($action === 'connect' && ($snapshot['binding_version'] !== null || $existing)) {
            throw self::connectionChanged();
        }

        $user = $auth->user['id'];
        $session = $auth->session['id'];
        $name = ReaderCard::profileName($snapshot)
            ?? throw new ApiError(403, 'NTB_BARS_REQUIRED', 'Войдите в StudPulse через БАРС, чтобы подключить читательский билет.');
        $stored = $action === 'resume' ? ReaderCard::decode($user, $snapshot) : null;
        if ($action === 'resume' && $stored === null) {
            throw new ApiError(409, 'NTB_CARD_UNAVAILABLE', 'Сохранённый билет недоступен. Его можно заменить или удалить.');
        }
        if ($action === 'replace' && $snapshot['binding_version'] === null) {
            throw self::connectionChanged();
        }

        if ($stored !== null && $existing) {
            return ['connected' => true, 'generation' => self::state($existing)['scope']];
        }

        $ticket = $stored['ticket'] ?? Reader::ticket($input['ticket'] ?? null);
        $password = $input['opacPassword'] ?? '';
        if (!is_string($password) || strlen($password) > 1024) {
            throw new ApiError(422, 'NTB_OPAC_PASSWORD', 'Проверьте пароль электронного каталога.');
        }
        $personalPassword = $password !== '';
        if (!$personalPassword && ($stored['requiresPassword'] ?? false)) {
            throw self::passwordRequired();
        }
        $password = $personalPassword ? $password : ReaderCard::defaultPassword($name);
        if ($password === '') {
            throw self::passwordRequired();
        }

        $automatic = $action === 'resume' && ($input['automatic'] ?? '') === '1';
        if ($automatic && ($personalPassword || !Config::bool('NTB_AUTO_RESUME') || (int)$snapshot['ntb_auto_blocked'])) {
            throw new ApiError(409, 'NTB_RESUME_MANUAL', 'Подключитесь к OPAC по кнопке.');
        }

        $lock = 'studpulse:ntb:' . $session;
        if (!(int)DB::one('SELECT GET_LOCK(?,0) AS acquired', [$lock])['acquired']) {
            throw new ApiError(409, 'NTB_CONNECTING', 'Подключение уже обрабатывается.');
        }
        try {
            // Reserve the automatic attempt before I/O, so a failed load cannot cause repeated sign-ins.
            if ($automatic) {
                DB::transaction(static function () use ($auth, $snapshot, $session, $user): void {
                    $fresh = ReaderCard::snapshot($auth, true);
                    self::sameAccountState($snapshot, $fresh);
                    if ((int)$fresh['ntb_auto_blocked']) {
                        throw self::connectionChanged();
                    }
                    DB::run('UPDATE user_sessions SET ntb_auto_blocked=1 WHERE id=? AND user_id=?', [$session, $user]);
                });
            }

            return self::signIn($auth, $input, $snapshot, $stored, $ticket, $password, $name, $action, $personalPassword, $automatic);
        } finally {
            DB::run('SELECT RELEASE_LOCK(?)', [$lock]);
        }
    }

    private static function receipt(#[\SensitiveParameter] array $input, string $action): ?string
    {
        if (!is_string($input['revision'] ?? null) || !is_string($input['ticket'] ?? null)) {
            return null;
        }
        // Kept only in this device's encrypted state. Never include a password or any derivative of it.
        return Crypto::hash(json_encode(['ntb-receipt', $action, $input['revision'], Reader::ticket($input['ticket']),
            ($input['remember'] ?? '') === '1', ($input['reminders'] ?? '') === '1'], JSON_THROW_ON_ERROR));
    }

    private static function signIn(
        Auth $auth,
        #[\SensitiveParameter] array $input,
        #[\SensitiveParameter] array $snapshot,
        #[\SensitiveParameter] ?array $stored,
        #[\SensitiveParameter] string $ticket,
        #[\SensitiveParameter] string $password,
        string $name,
        string $action,
        bool $personalPassword,
        bool $automatic,
    ): array {
        $client = new Transport();
        $deadline = Transport::deadline(16);
        $page = Transport::html($client->read('login', timeout: 6, deadline: $deadline));
        $form = '//form[@id="UserLoginForm" and @method="post" and @action="/OpacUnicode/index.php?url=/users/login"]';
        if (!$client->session() || !$page->query($form . '[.//input[@name="data[User][CodbarU]"] and .//input[@name="data[User][MotPasse]"]]')->length) {
            throw Transport::unexpected();
        }
        try {
            $client->read('login', form: [
                '_method' => 'POST', 'data' => ['User' => ['CodbarU' => $ticket, 'MotPasse' => $password]],
            ], timeout: 8, deadline: $deadline);
            $body = $client->read('reader', timeout: 8, deadline: $deadline);
            $verified = Metrics::measure('parse', static fn() => Reader::verifiedCard($body, $ticket, $name));
        } catch (ApiError $error) {
            if ($error->errorCode === 'NTB_LOGIN') {
                throw self::passwordRequired();
            }
            throw $error;
        }

        $user = $auth->user['id'];
        $session = $auth->session['id'];
        $scope = DB::id();
        $cookie = $client->session() ?? throw Transport::expired();
        $remember = $action === 'replace' || ($action === 'connect' && ($input['remember'] ?? '') === '1');
        $receipt = $action === 'resume' ? null : self::receipt($input, $action);
        $check = ($input['reminders'] ?? '') === '1' && Config::bool('NTB_LOANS_VERIFIED') ? gmdate('Y-m-d H:i:s') : null;
        DB::transaction(static function () use (
            $auth, $snapshot, $action, $remember, $personalPassword, $automatic, $stored, $ticket, $name,
            $check, $user, $session, $scope, $verified, $cookie, $receipt
        ): void {
            $fresh = ReaderCard::snapshot($auth, true);
            self::sameAccountState($snapshot, $fresh);
            if (ReaderCard::profileName($fresh) !== $name) {
                throw self::connectionChanged();
            }
            $version = $stored['version'] ?? null;
            if ($remember) {
                self::revoke($user);
                $version = ReaderCard::save($user, $ticket, $name, $personalPassword);
                ReaderCard::advance($user);
            } else {
                if ($action !== 'resume' && self::row($user, $session)) {
                    throw self::connectionChanged();
                }
                self::revoke($user, $session);
                if ($stored !== null && ($stored['requiresPassword'] !== $personalPassword
                    || !str_starts_with($fresh['ciphertext'], Config::get('TOKEN_KEY_ID', 'v1') . '.'))) {
                    ReaderCard::save($user, $ticket, $name, $personalPassword, $version);
                }
            }

            $state = self::encrypt($user, $session, $version, [
                'receipt' => $receipt, 'hash' => $verified['hash'], 'profile' => ReaderCard::profileKey($name), 'cookie' => $cookie, 'scope' => $scope,
            ]);
            DB::run(
                'INSERT INTO ntb_connections(user_id,session_id,ciphertext,expires_at,next_check,card_version)
                 SELECT user_id,id,?,LEAST(expires_at,DATE_ADD(UTC_TIMESTAMP(6),INTERVAL 14 DAY)),?,?
                 FROM user_sessions WHERE user_id=? AND id=?',
                [$state, $check, $version, $user, $session]
            );
            DB::run('UPDATE user_sessions SET ntb_auto_blocked=? WHERE id=? AND user_id=?', [(int)$automatic, $session, $user]);
        });
        $active = self::row($user, $session);
        if (!$active || self::state($active)['scope'] !== $scope) {
            throw self::connectionChanged();
        }
        return [
            'connected' => true, 'generation' => $scope,
            'current' => ['state' => 'connected', 'generation' => $scope, 'reminders' => $check !== null,
                'hasSavedTicket' => $active['card_version'] !== null] + array_diff_key($verified['current'], ['loans' => 1, 'orders' => 1]),
        ];
    }

    private static function checkRevision(Auth $auth, array $snapshot, mixed $revision): void
    {
        if (!is_string($revision) || !hash_equals(ReaderCard::revision($auth, $snapshot), $revision)) {
            throw self::connectionChanged();
        }
    }

    private static function sameAccountState(array $before, array $after): void
    {
        if ((string)$before['ntb_generation'] !== (string)$after['ntb_generation']
            || $before['binding_version'] !== $after['binding_version']) {
            throw self::connectionChanged();
        }
    }

    private static function connectionChanged(): ApiError
    {
        return new ApiError(409, 'NTB_CONNECTION_CHANGED', 'Подключение изменилось. Обновите страницу библиотеки.');
    }

    private static function passwordRequired(): ApiError
    {
        return new ApiError(403, 'NTB_OPAC_CREDENTIALS', 'Вход в каталог МЭИ не удался. Проверьте номер билета и пароль.');
    }

    private static function row(string $user, string $session): ?array
    {
        $idle = max(1, (int)Config::get('SESSION_IDLE_DAYS', '7'));
        return DB::one(
            "SELECT c.*, u.provider, u.display_name, u.university_verified_at
               FROM ntb_connections c JOIN user_sessions s ON s.id=c.session_id AND s.user_id=c.user_id
               JOIN users u ON u.id=c.user_id AND u.status='active'
              WHERE c.user_id=? AND c.session_id=? AND c.expires_at>UTC_TIMESTAMP(6)
                AND s.revoked_at IS NULL AND s.expires_at>UTC_TIMESTAMP(6)
                AND s.last_seen_at>DATE_SUB(UTC_TIMESTAMP(6), INTERVAL $idle DAY)",
            [$user, $session]
        );
    }

    private static function encrypt(string $user, string $session, ?string $version, #[\SensitiveParameter] array $state): string
    {
        return Crypto::encrypt(json_encode([
            'purpose' => 'ntb-session', 'user' => $user, 'session' => $session, 'version' => $version,
        ] + $state, JSON_THROW_ON_ERROR));
    }

    private static function state(#[\SensitiveParameter] array $row): array
    {
        $name = ReaderCard::profileName($row);
        if (!self::allowed() || $name === null) {
            throw Transport::expired();
        }
        try {
            $state = json_decode(Crypto::decrypt($row['ciphertext']), true, 8, JSON_THROW_ON_ERROR);
        } catch (\RuntimeException | \JsonException) {
            throw new ApiError(503, 'NTB_CARD_STORAGE', 'Не удалось прочитать подключение. Подключите билет заново.');
        }
        $version = $row['card_version'] ?? null;
        if (is_array($state) && array_is_list($state) && $version === null && count($state) === 4) {
            $state = [
                'purpose' => 'ntb-session', 'user' => $state[0], 'session' => $state[1], 'version' => null,
                'hash' => $state[2], 'cookie' => $state[3], 'profile' => ReaderCard::profileKey($name),
                'scope' => Crypto::hash('ntb-legacy:' . $row['session_id'] . ':' . $row['ciphertext']),
            ];
        }
        if (!is_array($state) || ($state['purpose'] ?? null) !== 'ntb-session'
            || ($state['user'] ?? null) !== $row['user_id'] || ($state['session'] ?? null) !== $row['session_id']
            || ($state['version'] ?? null) !== $version || ($state['profile'] ?? null) !== ReaderCard::profileKey($name)
            || !is_string($state['hash'] ?? null) || !is_string($state['scope'] ?? null)
            || !is_string($state['cookie'] ?? null) || !Transport::validCookie($state['cookie'])) {
            throw Transport::expired();
        }
        if ($version !== null) {
            $active = DB::one('SELECT binding_version FROM ntb_reader_cards WHERE user_id=?', [$row['user_id']]);
            if (($active['binding_version'] ?? null) !== $version) {
                throw Transport::expired();
            }
        }
        return $state;
    }

    /** Recheck after network I/O and before using a snapshot for output or reminders. */
    public static function assertActive(#[\SensitiveParameter] array $row): array
    {
        $live = self::row($row['user_id'], $row['session_id']);
        if (!$live || !hash_equals($live['ciphertext'], $row['ciphertext'])) {
            throw Transport::expired();
        }
        return self::state($live);
    }

    public static function identity(#[\SensitiveParameter] array $row): string
    {
        return self::state($row)['hash'];
    }

    public static function read(#[\SensitiveParameter] array &$row, int $timeout = 8, bool $includeHistory = false): array
    {
        return self::readVerified($row, $timeout, $includeHistory, false);
    }

    public static function history(#[\SensitiveParameter] array &$row): array
    {
        return self::readVerified($row, 8, true, true);
    }

    private static function readVerified(
        #[\SensitiveParameter] array &$row,
        int $timeout,
        bool $includeHistory,
        bool $historyOnly,
    ): array {
        $state = self::assertActive($row);
        $client = new Transport($state['cookie']);
        $deadline = Transport::deadline($includeHistory ? 12 : $timeout);
        try {
            $currentHtml = $client->read('reader', timeout: $timeout, deadline: $deadline);
            $name = ReaderCard::profileName($row);
            $data = Metrics::measure('parse', static fn() => Reader::current($currentHtml, $state['hash'], $name));
            $verifiedCookie = $client->session();
            if ($includeHistory) {
                try {
                    $archive = $client->read('history', timeout: $timeout, deadline: $deadline);
                    $sameCookie = $verifiedCookie !== null && $client->session() === $verifiedCookie;
                    $data['history'] = Metrics::measure('parse', static fn() => Reader::history($archive, $state['hash'], $sameCookie, $name));
                    $verifiedCookie = $client->session();
                } catch (ApiError $error) {
                    if (in_array($error->errorCode, ['NTB_READER_MISMATCH', 'NTB_LOGIN'], true)) {
                        throw $error;
                    }
                    if ($historyOnly) {
                        // A valid rotation on the prerequisite page survives an archive outage.
                        $row = self::finishRead($row, $state, $verifiedCookie);
                        throw $error;
                    }
                    $data['history'] = null;
                }
            }
            $row = self::finishRead($row, $state, $verifiedCookie);
            $response = $historyOnly ? $data['history'] : $data;
            return ['generation' => $state['scope']] + $response;
        } catch (ApiError $error) {
            if (in_array($error->errorCode, ['NTB_LOGIN', 'NTB_READER_MISMATCH'], true)) {
                self::forget($row);
            }
            throw $error;
        }
    }

    private static function finishRead(
        #[\SensitiveParameter] array $row,
        #[\SensitiveParameter] array $state,
        #[\SensitiveParameter] ?string $cookie,
    ): array {
        if ($cookie === null) {
            throw Transport::expired();
        }
        if ($cookie !== $state['cookie'] || !str_starts_with($row['ciphertext'], Config::get('TOKEN_KEY_ID', 'v1') . '.')) {
            DB::transaction(static function () use (&$row, $state, $cookie): void {
                DB::one('SELECT id FROM users WHERE id=? FOR UPDATE', [$row['user_id']]);
                self::assertActive($row);
                $next = self::encrypt($row['user_id'], $row['session_id'], $row['card_version'] ?? null,
                    ['cookie' => $cookie] + $state);
                if (DB::run('UPDATE ntb_connections SET ciphertext=? WHERE user_id=? AND session_id=? AND BINARY ciphertext=?',
                    [$next, $row['user_id'], $row['session_id'], $row['ciphertext']])->rowCount() !== 1) {
                    throw Transport::expired();
                }
                $row['ciphertext'] = $next;
            });
        }
        self::assertActive($row);
        return $row;
    }

    private static function forget(#[\SensitiveParameter] array $row): void
    {
        DB::transaction(static function () use ($row): void {
            DB::one('SELECT id FROM users WHERE id=? FOR UPDATE', [$row['user_id']]);
            $removed = DB::run('DELETE FROM ntb_connections WHERE session_id=? AND user_id=? AND BINARY ciphertext=?',
                [$row['session_id'], $row['user_id'], $row['ciphertext']])->rowCount();
            if ($removed) {
                self::expireNotices($row['user_id'], $row['session_id']);
            }
        });
    }

    private static function disconnect(Auth $auth, #[\SensitiveParameter] array $input, bool $forget, ?array $snapshot): array
    {
        $user = $auth->user['id'];
        $session = $auth->session['id'];
        $cookie = null;
        if (!$forget && ($row = self::find($auth))) {
            try {
                $cookie = self::state($row)['cookie'];
            } catch (ApiError) {
                // A concurrent revoke cannot prevent local cleanup.
            }
        }
        DB::transaction(static function () use ($auth, $input, $forget, $snapshot, $user, $session): void {
            if ($snapshot) {
                $fresh = ReaderCard::snapshot($auth, true);
                if ($forget || array_key_exists('revision', $input)) {
                    self::checkRevision($auth, $fresh, $input['revision'] ?? null);
                }
                if ($forget) {
                    DB::run('DELETE FROM ntb_reader_cards WHERE user_id=?', [$user]);
                }
                ReaderCard::advance($user);
                DB::run('UPDATE user_sessions SET ntb_auto_blocked=1 WHERE id=? AND user_id=?', [$session, $user]);
            } elseif ($forget) {
                throw ReaderCard::needsMigration();
            }
            self::revoke($user, $forget ? null : $session);
        });
        if ($cookie !== null && self::allowed()) {
            try {
                (new Transport($cookie))->read('logout', timeout: 2);
            } catch (ApiError | \RuntimeException | \JsonException) {
                // Local disconnection is final even when OPAC is unavailable.
            }
        }
        return ['connected' => false];
    }

    public static function revoke(string $user, ?string $session = null): void
    {
        $where = $session === null ? '' : ' AND session_id=?';
        try {
            DB::run("DELETE FROM ntb_connections WHERE user_id=?$where", $session === null ? [$user] : [$user, $session]);
            self::expireNotices($user, $session);
        } catch (PDOException $error) {
            if (!ReaderCard::schemaMissing($error)) {
                throw $error;
            }
        }
    }

    private static function expireNotices(string $user, ?string $session): void
    {
        $sql = $session === null ? '' : ' AND related_type=?';
        $parameters = $session === null ? [$user] : [$user, 'ntb:' . $session];
        DB::run("UPDATE notifications SET expires_at=UTC_TIMESTAMP(6) WHERE recipient_user_id=? AND type='ntb_return'
                AND expires_at>UTC_TIMESTAMP(6)$sql", $parameters);
    }
}
