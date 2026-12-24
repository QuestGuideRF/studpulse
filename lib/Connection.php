<?php
declare(strict_types=1);

namespace StudPulse\Ntb;

use StudPulse\Config;
use StudPulse\Database\DB;
use StudPulse\Http\ApiError;
use StudPulse\Security\{Auth,Crypto};

final class Connection
{
    public static function allowed(): bool
    {
        return Config::bool('NTB_OPAC_APPROVED');
    }

    public static function find(Auth $auth): ?array
    {
        $auth->browserOnly();
        if (!self::allowed()) {
            return null;
        }
        return DB::one('SELECT * FROM ntb_connections WHERE user_id=? AND session_id=? AND expires_at>UTC_TIMESTAMP(6)',
            [$auth->user['id'], $auth->session['id']]);
    }

    public static function connect(Auth $auth, #[\SensitiveParameter] array $input): void
    {
        $auth->browserOnly();
        if (!self::allowed()) {
            throw new ApiError(403, 'NTB_DISABLED', 'Вход доступен только на сайте МЭИ.');
        }
        $ticket = Reader::ticket($input['ticket'] ?? null);
        $secret = $input['password'] ?? '';
        if ($secret === '') {
            $secret = $input['name'] ?? '';
        }
        if (!is_string($secret) || trim($secret) === '' || strlen($secret) > 160) {
            throw new ApiError(422, 'NTB_NAME', 'Укажите имя или индивидуальный пароль.');
        }
        $client = new Transport();
        $form = Transport::html($client->read('login'));
        if (!$form->query('//form[@id="UserLoginForm"]//input[@name="data[User][MotPasse]"]')->length || !$client->session()) {
            throw Transport::unexpected();
        }
        $client->read('login', form: ['_method'=>'POST','data'=>['User'=>['CodbarU'=>$ticket,'MotPasse'=>$secret]]]);
        $hash = Crypto::hash('ntb:' . $ticket);
        Reader::current($client->read('reader'), $hash);
        $user = $auth->user['id'];
        $session = $auth->session['id'];
        $cookie = $client->session() ?? throw Transport::expired();
        $value = Crypto::encrypt(json_encode([$user,$session,$hash,$cookie], JSON_THROW_ON_ERROR));
        $check = ($input['reminders'] ?? '') === '1' && Config::bool('NTB_LOANS_VERIFIED') ? gmdate('Y-m-d H:i:s') : null;
        DB::transaction(static function () use ($user,$session,$value,$check) {
            DB::one('SELECT id FROM users WHERE id=? FOR UPDATE', [$user]);
            if (!DB::one('SELECT id FROM user_sessions WHERE user_id=? AND id=? AND revoked_at IS NULL AND expires_at>UTC_TIMESTAMP(6) FOR UPDATE', [$user,$session])) {
                throw Transport::expired();
            }
            DB::run('DELETE FROM ntb_connections WHERE user_id=? AND session_id=?', [$user,$session]);
            DB::run('INSERT INTO ntb_connections(user_id,session_id,ciphertext,expires_at,next_check)
                SELECT user_id,id,?,LEAST(expires_at,DATE_ADD(UTC_TIMESTAMP(6),INTERVAL 14 DAY)),?
                FROM user_sessions WHERE user_id=? AND id=?', [$value,$check,$user,$session]);
        });
    }

    private static function state(#[\SensitiveParameter] array $row): array
    {
        $state = json_decode(Crypto::decrypt($row['ciphertext']), true, 8, JSON_THROW_ON_ERROR);
        if (!self::allowed() || !is_array($state) || !array_is_list($state) || count($state) !== 4
            || $row['user_id'] !== $state[0] || $row['session_id'] !== $state[1]
            || !is_string($state[2]) || !is_string($state[3])) {
            throw Transport::expired();
        }
        return $state;
    }

    public static function identity(#[\SensitiveParameter] array $row): string
    {
        return self::state($row)[2];
    }

    private static function client(#[\SensitiveParameter] array $row): array
    {
        [,, $hash, $cookie] = self::state($row);
        return [new Transport($cookie), $hash];
    }

    public static function read(#[\SensitiveParameter] array $row, int $timeout = 10, bool $includeHistory = false): array
    {
        [$client,$hash] = self::client($row);
        try {
            $data = Reader::current($client->read('reader', timeout: $timeout), $hash);
            if ($includeHistory) {
                try {
                    $data['history'] = Reader::history($client->read('history', timeout: $timeout));
                } catch (ApiError $e) {
                    if ($e->errorCode === 'NTB_LOGIN') {
                        throw $e;
                    }
                    $data['history'] = null;
                }
            }
            if (!DB::one('SELECT c.user_id FROM ntb_connections c JOIN user_sessions s ON s.id=c.session_id AND s.user_id=c.user_id
                WHERE s.revoked_at IS NULL AND s.expires_at>UTC_TIMESTAMP(6) AND c.expires_at>UTC_TIMESTAMP(6)
                AND c.session_id=? AND c.user_id=? AND BINARY c.ciphertext=?', [$row['session_id'],$row['user_id'],$row['ciphertext']])) {
                throw Transport::expired();
            }
            return $data;
        } catch (ApiError $e) {
            if ($e->errorCode === 'NTB_LOGIN') {
                self::forget($row);
            }
            throw $e;
        }
    }

    public static function forget(#[\SensitiveParameter] array $row): void
    {
        DB::run('DELETE FROM ntb_connections WHERE session_id=? AND user_id=? AND BINARY ciphertext=?',
            [$row['session_id'],$row['user_id'],$row['ciphertext']]);
    }

    public static function disconnect(Auth $auth): void
    {
        $row = self::find($auth);
        if (!$row) {
            return;
        }
        self::forget($row);
        try {
            [$client] = self::client($row);
            $client->read('logout', timeout: 4);
        } catch (ApiError) {
            // Local disconnection is final even when OPAC is unavailable.
        }
    }
}
