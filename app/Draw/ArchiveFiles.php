<?php
declare(strict_types=1);

namespace StudPulse\Draw;

use StudPulse\Config;
use StudPulse\Http\ApiError;

final class ArchiveFiles
{
    private static function error(string $code, string $message, int $status = 503): ApiError
    {
        return new ApiError($status, $code, $message);
    }

    public static function validOwner(string $owner): bool
    {
        return preg_match('/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/D', $owner) === 1;
    }

    public static function validKey(string $key): bool
    {
        return preg_match('/^[a-f0-9]{32}$/D', $key) === 1;
    }

    public static function directory(?string $owner = null, bool $create = false): ?string
    {
        $storage = Config::storage();
        if ($create && !is_dir($storage) && !@mkdir($storage, 0700, true) && !is_dir($storage)) {
            throw self::error('DRAW_STORAGE_UNAVAILABLE', 'Не удалось создать приватный каталог хранения Draw. Проверьте свободное место и права записи.');
        }
        $storage = realpath($storage);
        if ($storage === false) {
            return null;
        }
        $public = realpath(ROOT.'/public');
        if ($public !== false && (strcasecmp($public, $storage) === 0 || strncasecmp($storage, $public.DIRECTORY_SEPARATOR, strlen($public) + 1) === 0)) {
            throw self::error('DRAW_STORAGE_PUBLIC', 'Каталог Draw расположен внутри публичной папки, поэтому доступ к архиву запрещён.');
        }

        $directory = $storage.DIRECTORY_SEPARATOR.'draw';
        if ($owner !== null && !self::validOwner($owner)) {
            throw self::error('DRAW_STORAGE_OWNER', 'Некорректный идентификатор владельца архива.');
        }
        foreach ($owner === null ? [$directory] : [$directory, $directory.DIRECTORY_SEPARATOR.$owner] as $path) {
            clearstatcache(true, $path);
            if (is_link($path)) {
                throw self::error('DRAW_STORAGE_LINK', 'Путь к архиву Draw содержит символическую ссылку; чтение заблокировано.');
            }
            if (!is_dir($path)) {
                if (!$create && !file_exists($path)) {
                    return null;
                }
                if (!$create || (!@mkdir($path, 0700) && !is_dir($path))) {
                    throw self::error('DRAW_STORAGE_UNAVAILABLE', 'Каталог Draw отсутствует или недоступен для записи. Проверьте права приватного хранилища.');
                }
            }
            if (is_link($path) || realpath($path) !== $path) {
                throw self::error('DRAW_STORAGE_PATH', 'Путь к архиву Draw выходит за пределы приватного хранилища; доступ заблокирован.');
            }
        }
        return $owner === null ? $directory : $directory.DIRECTORY_SEPARATOR.$owner;
    }

    public static function write($source, string $owner, ?string $key = null): array
    {
        $key ??= bin2hex(random_bytes(16));
        if (!self::validKey($key)) {
            throw self::error('DRAW_STORAGE_KEY', 'Некорректная ссылка на файл архива Draw.');
        }
        $directory = self::directory($owner, true) ?? throw self::error('DRAW_STORAGE_UNAVAILABLE', 'Приватный каталог Draw недоступен.');
        $staging = $directory.DIRECTORY_SEPARATOR.bin2hex(random_bytes(16)).'.tmp';
        $target = $directory.DIRECTORY_SEPARATOR.$key.'.bin';
        $file = @fopen($staging, 'x+b');
        if (!$file) {
            throw self::error('DRAW_STORAGE_WRITE', 'Не удалось создать временный файл в приватном хранилище Draw. Проверьте права записи и свободное место.');
        }
        if (!@chmod($staging, 0600)) {
            fclose($file);
            @unlink($staging);
            throw self::error('DRAW_STORAGE_PERMISSIONS', 'Не удалось ограничить доступ к временному файлу Draw. Запись остановлена.');
        }

        $bytes = 0;
        $hash = hash_init('sha256');
        try {
            if (!rewind($source)) {
                throw self::error('DRAW_SOURCE_READ', 'Не удалось прочитать загруженный архив Draw.');
            }
            while (!feof($source)) {
                $chunk = fread($source, 262144);
                if ($chunk === false || ($chunk === '' && !feof($source))) {
                    throw self::error('DRAW_SOURCE_READ', 'Не удалось прочитать загруженный архив Draw.');
                }
                if ($chunk === '') {
                    break;
                }
                $length = strlen($chunk);
                if (fwrite($file, $chunk) !== $length) {
                    throw self::error('DRAW_STORAGE_WRITE', 'Архив Draw записан не полностью. Проверьте свободное место в хранилище.');
                }
                $bytes += $length;
                hash_update($hash, $chunk);
            }
            if (!$bytes || !fflush($file) || !fsync($file)) {
                throw self::error('DRAW_STORAGE_WRITE', 'Не удалось завершить запись архива Draw на диск.');
            }
            fclose($file);
            $file = null;
            if (file_exists($target) || is_link($target) || !@rename($staging, $target)) {
                throw self::error('DRAW_STORAGE_COMMIT', 'Не удалось безопасно сохранить архив Draw под постоянным именем.');
            }
            return ['key' => $key, 'sha256' => hash_final($hash), 'bytes' => $bytes];
        } finally {
            if (is_resource($file)) {
                fclose($file);
            }
            if (is_file($staging)) {
                @unlink($staging);
            }
        }
    }

    public static function open(string $owner, string $key, string $hash, int $size)
    {
        if (!self::validKey($key) || !preg_match('/^[a-f0-9]{64}$/D', $hash) || $size < 1) {
            throw self::error('DRAW_ARCHIVE_METADATA', 'Ссылка, контрольная сумма или размер файла архива Draw некорректны.');
        }
        $directory = self::directory($owner) ?? throw self::error('DRAW_STORAGE_UNAVAILABLE', 'Каталог приватных архивов Draw отсутствует.');
        $path = $directory.DIRECTORY_SEPARATOR.$key.'.bin';
        clearstatcache(true, $path);
        if (is_link($path)) {
            throw self::error('DRAW_STORAGE_LINK', 'Файл архива Draw является символической ссылкой; чтение заблокировано.');
        }
        if (!is_file($path)) {
            throw self::error('DRAW_ARCHIVE_FILE_MISSING', 'Файл архива не найден в приватном хранилище. Проверьте перенос и резервную копию.');
        }
        $file = @fopen($path, 'rb');
        if (!$file) {
            throw self::error('DRAW_ARCHIVE_FILE_UNREADABLE', 'Файл архива существует, но не читается. Проверьте права доступа к приватному хранилищу.');
        }
        try {
            if ((fstat($file)['size'] ?? null) !== $size) {
                throw self::error('DRAW_ARCHIVE_SIZE_MISMATCH', 'Размер файла архива не совпадает с MySQL. Запустите проверку переноса Draw.');
            }
            $context = hash_init('sha256');
            if (hash_update_stream($context, $file) !== $size || !hash_equals($hash, hash_final($context))) {
                throw self::error('DRAW_ARCHIVE_HASH_MISMATCH', 'Контрольная сумма файла архива не совпадает с MySQL. Восстановите копию из проверенного источника.');
            }
            if (!rewind($file)) {
                throw self::error('DRAW_ARCHIVE_FILE_UNREADABLE', 'Не удалось перемотать файл архива Draw для отправки.');
            }
            return $file;
        } catch (\Throwable $error) {
            fclose($file);
            throw $error;
        }
    }
}
