<?php
declare(strict_types=1);
namespace StudPulse\Security;
use StudPulse\Config;
/**
 * Выпускает случайные токены, вычисляет их HMAC и шифрует данные подключений через Sodium.
 */
final class Crypto
{
    private const PACKED = "\x01";
    private const CACHE = "\x02";
    private const MAX_CACHE_BYTES = 16 * 1024 * 1024;
    public static function token(): string
    {
        return rtrim(strtr(base64_encode(random_bytes(32)), '+/', '-_'), '=');
    }
    /**
     * Хеширует непрозрачный токен с серверным секретом, чтобы в базе можно было искать подтверждение
     * токена без хранения его исходного значения.
     */
    public static function hash(string $raw): string
    {
        return hash_hmac('sha256', $raw, Config::get('SESSION_SECRET'));
    }
    /**
     * Создаёт новый nonce для каждого сообщения. В зашифрованной записи хранится идентификатор ключа, по
     * которому её можно прочитать после смены ключа.
     */
    public static function encrypt(string $plain): string
    {
        return Config::get('TOKEN_KEY_ID', 'v1') . '.' . base64_encode(self::seal($plain));
    }
    /** Формат для бинарных столбцов. Признак сжатия аутентифицируется вместе с данными. */
    public static function encryptCache(string $plain): string
    {
        if (strlen($plain) > self::MAX_CACHE_BYTES) {
            throw new \RuntimeException('Cache payload too large');
        }
        $compressed = strlen($plain) >= 128 ? gzdeflate($plain, 6) : false;
        $payload = $compressed !== false && strlen($compressed) < strlen($plain)
            ? "\x01" . $compressed : "\x00" . $plain;
        return self::CACHE . Config::get('TOKEN_KEY_ID', 'v1') . '.' . self::seal($payload);
    }
    private static function seal(string $plain): string
    {
        $nonce = random_bytes(SODIUM_CRYPTO_SECRETBOX_NONCEBYTES);
        return $nonce . sodium_crypto_secretbox($plain, $nonce, base64_decode(Config::get('TOKEN_ENCRYPTION_KEY'), true));
    }
    /**
     * Выбирает текущий или сохранённый предыдущий ключ. Неподходящий ключ и неподтверждённая подлинность
     * записи приводят к исключению.
     */
    public static function decrypt(string $cipher): string
    {
        $format = $cipher[0] ?? '';
        $binary = $format === self::PACKED || $format === self::CACHE;
        $parts = explode('.', $binary ? substr($cipher, 1) : $cipher, 2);
        if (count($parts) !== 2) {
            throw new \RuntimeException('Invalid ciphertext format');
        }
        [$keyId, $encoded] = $parts;
        $key = $keyId === Config::get('TOKEN_KEY_ID', 'v1') ? Config::get('TOKEN_ENCRYPTION_KEY') : Config::get('TOKEN_PREVIOUS_KEY_' . strtoupper($keyId));
        $nonceAndCiphertext = $binary ? $encoded : base64_decode($encoded, true);
        $decodedKey = base64_decode($key, true);
        $nonceSize = SODIUM_CRYPTO_SECRETBOX_NONCEBYTES;
        if ($nonceAndCiphertext === false || strlen($nonceAndCiphertext) < $nonceSize + SODIUM_CRYPTO_SECRETBOX_MACBYTES
            || !$decodedKey || strlen($decodedKey) !== SODIUM_CRYPTO_SECRETBOX_KEYBYTES) {
            throw new \RuntimeException('Encryption key unavailable');
        }
        $plaintext = sodium_crypto_secretbox_open(
            substr($nonceAndCiphertext, $nonceSize),
            substr($nonceAndCiphertext, 0, $nonceSize),
            $decodedKey
        );
        if ($plaintext === false) {
            throw new \RuntimeException('Ciphertext authentication failed');
        }
        if ($format !== self::CACHE) {
            return $plaintext;
        }
        $data = match ($plaintext[0] ?? '') {
            "\x00" => substr($plaintext, 1),
            "\x01" => @gzinflate(substr($plaintext, 1), self::MAX_CACHE_BYTES),
            default => false,
        };
        if ($data === false || strlen($data) > self::MAX_CACHE_BYTES) {
            throw new \RuntimeException('Invalid cache payload');
        }
        return $data;
    }
}
