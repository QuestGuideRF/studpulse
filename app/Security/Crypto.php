<?php

declare(strict_types=1);

namespace StudPulse\Security;

use StudPulse\Config;

/**
 * Выпускает случайные токены, вычисляет их HMAC и шифрует данные подключений через Sodium.
 */
final class Crypto
{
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
        $nonce = random_bytes(SODIUM_CRYPTO_SECRETBOX_NONCEBYTES);

        return Config::get('TOKEN_KEY_ID', 'v1') . '.'
            . base64_encode($nonce . sodium_crypto_secretbox($plain, $nonce, base64_decode(Config::get('TOKEN_ENCRYPTION_KEY'), true)));
    }

    /**
     * Выбирает текущий или сохранённый предыдущий ключ. Неподходящий ключ и неподтверждённая подлинность
     * записи приводят к исключению.
     */
    public static function decrypt(string $cipher): string
    {
        [$keyId, $encoded] = explode('.', $cipher, 2);
        $key = $keyId === Config::get('TOKEN_KEY_ID', 'v1') ? Config::get('TOKEN_ENCRYPTION_KEY') : Config::get('TOKEN_PREVIOUS_KEY_' . strtoupper($keyId));
        $nonceAndCiphertext = base64_decode($encoded, true);
        $decodedKey = base64_decode($key, true);
        if (!$nonceAndCiphertext || !$decodedKey || strlen($decodedKey) !== 32) {
            throw new \RuntimeException('Encryption key unavailable');
        }

        $plaintext = sodium_crypto_secretbox_open(substr($nonceAndCiphertext, 24), substr($nonceAndCiphertext, 0, 24), $decodedKey);
        if ($plaintext === false) {
            throw new \RuntimeException('Ciphertext authentication failed');
        }

        return $plaintext;
    }
}
