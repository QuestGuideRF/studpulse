<?php

declare(strict_types=1);

namespace StudPulse\Domain;

use StudPulse\Config;
use StudPulse\Database\DB;

/**
 * Проверяет файлы библиотеки и работает с приватным хранилищем их версий.
 */
final class MaterialStorage
{
    public static function path(array $file): string
    {
        return Config::storage() . '/files/' . $file['storage_key'];
    }

    public static function available(array $file): bool
    {
        $path = self::path($file);
        clearstatcache(true, $path);
        if (!is_file($path) || is_link($path) || @filesize($path) !== (int) $file['size_bytes']) {
            return false;
        }

        $stream = @fopen($path, 'rb');
        if (!$stream) {
            return false;
        }

        fclose($stream);

        return true;
    }

    public static function matches(string $path, array $file): bool
    {
        clearstatcache(true, $path);
        if (!is_file($path) || is_link($path) || @filesize($path) !== (int) $file['size_bytes']) {
            return false;
        }

        $hash = @hash_file('sha256', $path);

        return is_string($hash) && hash_equals($file['checksum_sha256'], $hash);
    }

    public static function linkDuplicate(string $owner, string $target, int $size, string $sha256): bool
    {
        $files = DB::all(
            "SELECT f.storage_key,f.size_bytes,f.checksum_sha256 FROM materials m
        JOIN material_files f ON f.material_id=m.id WHERE m.owner_user_id=? AND m.deleted_at IS NULL
        AND f.size_bytes=? AND f.checksum_sha256=? AND f.file_status='available' LIMIT 4",
            [$owner, $size, $sha256]
        );
        foreach ($files as $file) {
            $path = self::path($file);
            if (self::matches($path, $file) && @link($path, $target)) {
                return true;
            }
        }

        return false;
    }

    public static function purgeErasedFiles(?string $owner = null, int $limit = 250): int
    {
        $limit = max(1, min(500, $limit));
        $files = DB::all(
            "SELECT f.id,f.storage_key FROM material_files f
            JOIN materials m ON m.id=f.material_id JOIN users u ON u.id=m.owner_user_id
            WHERE u.status='deleted' AND (? IS NULL OR u.id=?)
            ORDER BY f.id LIMIT $limit",
            [$owner, $owner]
        );
        $directory = Config::storage() . '/files';
        if ($files && (!is_dir($directory) || !is_readable($directory) || !is_writable($directory))) {
            throw new \RuntimeException('Private file directory is unavailable');
        }

        $removed = 0;
        $failed = false;
        foreach ($files as $file) {
            if (!preg_match('/^[0-9a-f-]{36}$/D', $file['storage_key'])) {
                $failed = true;
                continue;
            }
            $path = self::path($file);
            clearstatcache(true, $path);
            if ((file_exists($path) || is_link($path)) && !@unlink($path)) {
                $failed = true;
                continue;
            }
            $removed += DB::run(
                "DELETE f FROM material_files f JOIN materials m ON m.id=f.material_id
                JOIN users u ON u.id=m.owner_user_id WHERE f.id=? AND u.status='deleted'",
                [$file['id']]
            )->rowCount();
        }

        if ($failed) {
            throw new \RuntimeException('Private storage files could not be removed');
        }

        return $removed;
    }
}
