<?php

declare(strict_types=1);

namespace StudPulse;

/**
 * Читает параметры окружения и проверяет конфигурацию сервера до подключения к хранилищу и базе.
 */
final class Config
{
    private static array $values = [];

    public static function load(string $path): void
    {
        if (!is_file($path)) {
            return;
        }

        foreach (file($path, FILE_IGNORE_NEW_LINES) as $line) {
            $line = trim($line);
            if ($line === '' || str_starts_with($line, '#')) {
                continue;
            }
            if (!preg_match('/^([A-Z][A-Z0-9_]*)=(.*)$/', $line, $setting)) {
                throw new \RuntimeException('Invalid .env syntax');
            }

            self::$values[$setting[1]] = trim($setting[2], "\"'");
        }
    }

    public static function get(string $key, string $default = ''): string
    {
        $environmentValue = getenv($key);

        return $environmentValue !== false ? $environmentValue : self::$values[$key] ?? $default;
    }

    public static function bool(string $key): bool
    {
        return self::get($key) === 'true';
    }

    public static function local(): bool
    {
        return in_array(self::get('APP_ENV'), ['development', 'test'], true);
    }

    public static function storage(): string
    {
        $configuredPath = self::get('STORAGE_PATH', 'storage');

        return preg_match('~^(?:[A-Za-z]:[\\\\/]|/)~', $configuredPath) ? $configuredPath : ROOT . '/' . $configuredPath;
    }

    public static function validate(): void
    {
        if (!in_array(self::get('APP_ENV'), ['development', 'test', 'staging', 'production'], true)) {
            throw new \RuntimeException('APP_ENV required');
        }
        if (
            self::local()
            && !in_array(
                parse_url(self::get('APP_BASE_URL'), PHP_URL_HOST),
                ['127.0.0.1', 'localhost', '::1', '[::1]'],
                true
            )
        ) {
            throw new \RuntimeException('Development/test deployments must use a loopback origin');
        }
        if (
            self::local()
            && PHP_SAPI !== 'cli'
            && !in_array($_SERVER['REMOTE_ADDR'] ?? '', ['127.0.0.1', '::1'], true)
        ) {
            throw new \RuntimeException('Local environment is restricted to loopback clients');
        }

        foreach (['SESSION_SECRET', 'TOKEN_ENCRYPTION_KEY'] as $key) {
            $decoded = base64_decode(self::get($key), true);
            if ($decoded === false || strlen($decoded) !== 32) {
                throw new \RuntimeException($key . ' must be base64 of 32 random bytes');
            }
        }

        if (!str_starts_with(self::get('DATABASE_URL'), 'mysql://')) {
            throw new \RuntimeException('MySQL 8.0 DATABASE_URL required');
        }

        foreach (['SESSION_DAYS' => [1, 30], 'SESSION_IDLE_DAYS' => [1, 30]] as $key => [$min, $max]) {
            if (!ctype_digit(self::get($key)) || (int) self::get($key) < $min || (int) self::get($key) > $max) {
                throw new \RuntimeException('Invalid ' . $key);
            }
        }
        foreach (['APP_BASE_URL', 'FRONTEND_ORIGIN'] as $key) {
            $url = self::get($key);
            if (!filter_var($url, FILTER_VALIDATE_URL) || !self::local() && !str_starts_with($url, 'https://')) {
                throw new \RuntimeException('Invalid secure origin ' . $key);
            }
        }

        if (!in_array(self::get('BARS_PROVIDER_MODE'), ['unavailable', 'official'], true)) {
            throw new \RuntimeException('Invalid provider mode');
        }
        if (!in_array(self::get('COOKIE_SAMESITE', 'Lax'), ['Lax', 'Strict', 'None'], true)) {
            throw new \RuntimeException('Invalid cookie mode');
        }
        if (self::get('COOKIE_SAMESITE') === 'None' && self::local()) {
            throw new \RuntimeException('SameSite=None requires HTTPS');
        }

        $candidate = self::storage();
        while (($storage = realpath($candidate)) === false && dirname($candidate) !== $candidate) {
            $candidate = dirname($candidate);
        }
        $public = realpath(ROOT . '/public');
        if (
            $storage
            && $public
            && ($storage === $public || str_starts_with(strtolower($storage), strtolower($public . DIRECTORY_SEPARATOR)))
        ) {
            throw new \RuntimeException('Storage must be outside public');
        }
    }
}
