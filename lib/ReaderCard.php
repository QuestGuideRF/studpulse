<?php
declare(strict_types=1);

namespace StudPulse\Ntb;

use PDOException;
use StudPulse\Database\DB;
use StudPulse\Http\ApiError;
use StudPulse\Security\{Auth, Crypto};

final class ReaderCard
{
    /** A null response means the optional account-binding migration is not installed. */
    public static function snapshot(Auth $auth, bool $lock = false): ?array
    {
        $user = $auth->user['id'];
        $session = $auth->session['id'];
        try {
            if ($lock) {
                // All writes lock the account before the device and its connection.
                DB::one('SELECT id FROM users WHERE id=? FOR UPDATE', [$user]);
                DB::one('SELECT id FROM user_sessions WHERE user_id=? AND id=? FOR UPDATE', [$user, $session]);
            }
            $row = DB::one(
                "SELECT u.ntb_generation, u.provider, u.display_name, u.university_verified_at, s.ntb_auto_blocked,
                        c.binding_version, c.ciphertext, d.card_version,
                        (d.expires_at>UTC_TIMESTAMP(6)) AS has_device
                   FROM users u JOIN user_sessions s ON s.user_id=u.id
              LEFT JOIN ntb_reader_cards c ON c.user_id=u.id
              LEFT JOIN ntb_connections d ON d.session_id=s.id AND d.user_id=u.id
                  WHERE u.id=? AND s.id=? AND u.status='active' AND s.revoked_at IS NULL
                    AND s.expires_at>UTC_TIMESTAMP(6)",
                [$user, $session]
            );
        } catch (PDOException $error) {
            if (!$lock && self::schemaMissing($error)) {
                return null;
            }
            if (self::schemaMissing($error)) {
                throw self::needsMigration();
            }
            throw $error;
        }
        if (!$row) {
            throw Transport::expired();
        }
        return $row;
    }

    public static function schemaMissing(PDOException $error): bool
    {
        return in_array((int)($error->errorInfo[1] ?? 0), [1054, 1146], true);
    }

    public static function needsMigration(): ApiError
    {
        return new ApiError(503, 'NTB_SCHEMA', 'Подключение билета будет доступно после обновления базы библиотеки.');
    }

    public static function profileName(array $profile): ?string
    {
        $name = $profile['display_name'] ?? '';
        if (($profile['provider'] ?? null) !== 'bars' || empty($profile['university_verified_at'])) {
            return null;
        }
        $parts = self::nameParts($name);
        return count($parts) >= 2 ? implode(' ', $parts) : null;
    }

    public static function defaultPassword(string $name): string
    {
        $parts = self::nameParts($name);
        if (!in_array(count($parts), [2, 3], true)
            || array_filter($parts, static fn(string $part): bool => !preg_match('/^\p{L}+(?:[-‐‑]\p{L}+)*$/uD', $part))) {
            return '';
        }
        return $parts[1];
    }

    private static function nameParts(string $name): array
    {
        return preg_split('/\s+/u', trim($name), -1, PREG_SPLIT_NO_EMPTY) ?: [];
    }

    public static function profileKey(string $name): string
    {
        return Crypto::hash('ntb-profile:' . Reader::normalizedName($name));
    }

    public static function revision(Auth $auth, array $row): string
    {
        return Crypto::hash(implode(':', ['ntb-form', $auth->user['id'], $auth->session['id'], $row['ntb_generation']]));
    }

    public static function decode(string $user, array $row): ?array
    {
        if ($row['binding_version'] === null) {
            return null;
        }
        try {
            $value = json_decode(Crypto::decrypt($row['ciphertext']), true, 8, JSON_THROW_ON_ERROR);
            $name = self::profileName($row);
            if (!is_array($value)
                || ($value['purpose'] ?? null) !== 'ntb-reader-card'
                || ($value['user'] ?? null) !== $user
                || ($value['version'] ?? null) !== $row['binding_version']
                || $name === null || ($value['profile'] ?? null) !== self::profileKey($name)
                || !is_bool($value['requiresPassword'] ?? null)
                || Reader::ticket($value['ticket'] ?? null) !== $value['ticket']) {
                return null;
            }
            return $value;
        } catch (\RuntimeException | \JsonException | \TypeError) {
            // An unreadable card still exists and can be removed or replaced by its owner.
            return null;
        }
    }

    public static function save(
        string $user,
        #[\SensitiveParameter] string $ticket,
        string $name,
        bool $requiresPassword,
        ?string $version = null,
    ): string {
        $version ??= DB::id();
        $value = Crypto::encrypt(json_encode([
            'purpose' => 'ntb-reader-card', 'user' => $user, 'version' => $version, 'profile' => self::profileKey($name),
            'ticket' => $ticket, 'requiresPassword' => $requiresPassword,
        ], JSON_THROW_ON_ERROR));
        DB::run(
            'INSERT INTO ntb_reader_cards (user_id,binding_version,ciphertext) VALUES (?,?,?) AS incoming
             ON DUPLICATE KEY UPDATE binding_version=incoming.binding_version, ciphertext=incoming.ciphertext,
             verified_at=UTC_TIMESTAMP(6)',
            [$user, $version, $value]
        );
        return $version;
    }

    public static function export(string $user): ?array
    {
        try {
            return DB::one('SELECT verified_at,updated_at FROM ntb_reader_cards WHERE user_id=?', [$user]);
        } catch (PDOException $error) {
            if (self::schemaMissing($error)) return null;
            throw $error;
        }
    }

    public static function erase(string $user): void
    {
        try {
            DB::run('DELETE FROM ntb_reader_cards WHERE user_id=?', [$user]);
        } catch (PDOException $error) {
            if (!self::schemaMissing($error)) throw $error;
        }
    }

    public static function advance(string $user): void
    {
        DB::run('UPDATE users SET ntb_generation=ntb_generation+1 WHERE id=?', [$user]);
    }
}
