<?php
declare(strict_types=1);

namespace StudPulse\Draw;

use StudPulse\Config;
use StudPulse\Http\ApiError;

/** Files are immutable once a database row points at them. */
final class ArchiveFiles
{
    public static function validOwner(string $owner): bool
    {
        return preg_match('/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/D', $owner) === 1;
    }

    public static function validKey(string $key): bool
    {
        return preg_match('/^[a-f0-9]{32}$/D', $key) === 1;
    }

    private static function storageError(): ApiError
    {
        return new ApiError(503, 'DRAW_STORAGE', 'Не удалось открыть или проверить файл Draw в приватном хранилище.');
    }

    public static function directory(?string $owner = null, bool $create = false): ?string
    {
        $storage = Config::storage();
        if ($create && !is_dir($storage) && !@mkdir($storage, 0700, true) && !is_dir($storage)) {
            throw self::storageError();
        }
        $storage = realpath($storage);
        if ($storage === false) return null;
        $public = realpath(ROOT.'/public');
        if ($public !== false && (strcasecmp($public, $storage) === 0
            || strncasecmp($storage, $public.DIRECTORY_SEPARATOR, strlen($public)+1) === 0)) {
            throw self::storageError();
        }

        $directory = $storage.DIRECTORY_SEPARATOR.'draw';
        if ($owner !== null && !self::validOwner($owner)) throw self::storageError();
        foreach ($owner === null ? [$directory] : [$directory, $directory.DIRECTORY_SEPARATOR.$owner] as $path) {
            clearstatcache(true, $path);
            if (is_link($path)) throw self::storageError();
            if (!is_dir($path)) {
                if (!$create && !file_exists($path)) return null;
                if (!$create || (!@mkdir($path, 0700) && !is_dir($path))) throw self::storageError();
            }
            if (is_link($path) || realpath($path) !== $path) throw self::storageError();
        }
        return $owner === null ? $directory : $directory.DIRECTORY_SEPARATOR.$owner;
    }

    public static function write($source, string $owner, ?string $key = null): array
    {
        $key ??= bin2hex(random_bytes(16));
        if (!self::validKey($key)) throw self::storageError();
        $directory = self::directory($owner, true) ?? throw self::storageError();
        $staging = $directory.DIRECTORY_SEPARATOR.bin2hex(random_bytes(16)).'.tmp';
        $target = $directory.DIRECTORY_SEPARATOR.$key.'.bin';
        $file = @fopen($staging, 'x+b');
        if (!$file) throw self::storageError();
        @chmod($staging, 0600);
        $bytes = 0;
        $hash = hash_init('sha256');
        try {
            if (!rewind($source)) throw self::storageError();
            while (!feof($source)) {
                $chunk = fread($source, 262144);
                if ($chunk === false || ($chunk === '' && !feof($source))) throw self::storageError();
                if ($chunk === '') break;
                $length = strlen($chunk);
                if (fwrite($file, $chunk) !== $length) throw self::storageError();
                $bytes += $length;
                hash_update($hash, $chunk);
            }
            if (!$bytes || !fflush($file) || !fsync($file)) throw self::storageError();
            fclose($file);
            if (file_exists($target) || is_link($target) || !@rename($staging, $target)) throw self::storageError();
            return ['key'=>$key, 'sha256'=>hash_final($hash), 'bytes'=>$bytes];
        } finally {
            if (is_resource($file)) fclose($file);
            if (is_file($staging)) @unlink($staging);
        }
    }

    public static function open(string $owner, string $key, string $hash, int $size)
    {
        if (!self::validKey($key) || !preg_match('/^[a-f0-9]{64}$/D', $hash) || $size < 1) throw self::storageError();
        $directory = self::directory($owner) ?? throw self::storageError();
        $path = $directory.DIRECTORY_SEPARATOR.$key.'.bin';
        clearstatcache(true, $path);
        if (is_link($path) || !is_file($path)) throw self::storageError();
        $file = @fopen($path, 'rb');
        if (!$file) throw self::storageError();
        try {
            if (fstat($file)['size'] !== $size) throw self::storageError();
            $context = hash_init('sha256');
            if (hash_update_stream($context, $file) !== $size || !hash_equals($hash, hash_final($context)) || !rewind($file)) {
                throw self::storageError();
            }
            return $file;
        } catch (\Throwable $error) {
            fclose($file);
            throw $error;
        }
    }
}
