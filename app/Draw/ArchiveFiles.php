<?php
declare(strict_types=1);
namespace StudPulse\Draw;
use StudPulse\Config;
use StudPulse\Http\ApiError;
/**
 * Работает с физическими архивами Draw в приватном хранилище и проверяет их размер и контрольную сумму.
 */
final class ArchiveFiles
{
    private static array $verified = [];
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
            throw self::error(
                'DRAW_STORAGE_UNAVAILABLE',
                'Не удалось создать приватный каталог хранения Draw. Проверьте свободное место и права записи.'
            );
        }
        $storage = realpath($storage);
        if ($storage === false) {
            return null;
        }
        $public = realpath(ROOT . '/public');
        if (
            $public !== false
            && (strcasecmp($public, $storage) === 0 || strncasecmp($storage, $public . DIRECTORY_SEPARATOR, strlen($public) + 1) === 0)
        ) {
            throw self::error(
                'DRAW_STORAGE_PUBLIC',
                'Каталог Draw расположен внутри публичной папки, поэтому доступ к архиву запрещён.'
            );
        }
        $directory = $storage . DIRECTORY_SEPARATOR . 'draw';
        if ($owner !== null && !self::validOwner($owner)) {
            throw self::error('DRAW_STORAGE_OWNER', 'Некорректный идентификатор владельца архива.');
        }
        foreach ($owner === null ? [$directory] : [$directory, $directory . DIRECTORY_SEPARATOR . $owner] as $path) {
            clearstatcache(true, $path);
            if (is_link($path)) {
                throw self::error(
                    'DRAW_STORAGE_LINK',
                    'Путь к архиву Draw содержит символическую ссылку; чтение заблокировано.'
                );
            }
            if (!is_dir($path)) {
                if (!$create && !file_exists($path)) {
                    return null;
                }
                if (!$create || !@mkdir($path, 0700) && !is_dir($path)) {
                    throw self::error(
                        'DRAW_STORAGE_UNAVAILABLE',
                        'Каталог Draw отсутствует или недоступен для записи. Проверьте права приватного хранилища.'
                    );
                }
            }
            if (is_link($path) || realpath($path) !== $path) {
                throw self::error(
                    'DRAW_STORAGE_PATH',
                    'Путь к архиву Draw выходит за пределы приватного хранилища; доступ заблокирован.'
                );
            }
            if (
                !is_readable($path)
                || DIRECTORY_SEPARATOR === '/' && !is_executable($path)
                || $create && !is_writable($path)
            ) {
                throw self::error(
                    'DRAW_STORAGE_PERMISSIONS',
                    'Проверьте права чтения и записи приватного каталога Draw.'
                );
            }
        }
        return $owner === null ? $directory : $directory . DIRECTORY_SEPARATOR . $owner;
    }
    public static function checkStorage(bool $create = false): void
    {
        $directory = self::directory(create: $create);
        if ($directory === null) {
            throw self::error(
                'DRAW_STORAGE_MISSING',
                'Каталог Draw отсутствует. Создайте его командой bin/preflight.php --init-draw-storage.'
            );
        }
        $path = $directory . DIRECTORY_SEPARATOR . '.probe-' . bin2hex(random_bytes(16));
        $stream = @fopen($path, 'x+b');
        if (!$stream) {
            throw self::error('DRAW_STORAGE_WRITE', 'PHP не может записывать в приватный каталог Draw.');
        }
        try {
            if (
                fwrite($stream, 'draw') !== 4
                || !fflush($stream)
                || !rewind($stream)
                || fread($stream, 4) !== 'draw'
            ) {
                throw self::error('DRAW_STORAGE_WRITE', 'Проверка записи и чтения в каталоге Draw не прошла.');
            }
        } finally {
            fclose($stream);
            @unlink($path);
        }
    }
    public static function present(?string $directory, ?string $key, int $size): bool
    {
        if (!self::validKey($key ?? '')) {
            throw self::error('DRAW_ARCHIVE_METADATA', 'Некорректная ссылка на архив Draw.');
        }
        if ($directory === null) {
            return false;
        }
        $path = $directory . DIRECTORY_SEPARATOR . $key . '.draw';
        clearstatcache(true, $path);
        if (is_link($path) || file_exists($path) && (!is_file($path) || !is_readable($path))) {
            throw self::error('DRAW_STORAGE_PATH', 'Ссылка на архив Draw не указывает на обычный файл.');
        }
        return is_file($path) && filesize($path) === $size;
    }
    public static function write($source, string $owner, ?string $verifiedHash = null): array
    {
        $key = bin2hex(random_bytes(16));
        $directory = self::directory($owner, true) ?? throw self::error('DRAW_STORAGE_UNAVAILABLE', 'Приватный каталог Draw недоступен.');
        $target = $directory . DIRECTORY_SEPARATOR . $key . '.draw';
        if ($verifiedHash !== null && preg_match('/^[a-f0-9]{64}$/D', $verifiedHash)) {
            $size = self::linkCompletedUpload($source, $directory, $target);
            if ($size !== null) {
                return ['key' => $key, 'sha256' => $verifiedHash, 'bytes' => $size];
            }
        }
        $staging = $directory . DIRECTORY_SEPARATOR . bin2hex(random_bytes(16)) . '.tmp';
        $file = @fopen($staging, 'x+b');
        if (!$file) {
            throw self::error(
                'DRAW_STORAGE_WRITE',
                'Не удалось создать временный файл в приватном хранилище Draw. Проверьте права записи и свободное место.'
            );
        }
        if (!@chmod($staging, 0600)) {
            fclose($file);
            @unlink($staging);
            throw self::error(
                'DRAW_STORAGE_PERMISSIONS',
                'Не удалось ограничить доступ к временному файлу Draw. Запись остановлена.'
            );
        }
        $bytes = 0;
        $hash = hash_init('sha256');
        try {
            if (!rewind($source)) {
                throw self::error('DRAW_SOURCE_READ', 'Не удалось прочитать загруженный архив Draw.');
            }
            while (!feof($source)) {
                $chunk = fread($source, 262144);
                if ($chunk === false || $chunk === '' && !feof($source)) {
                    throw self::error('DRAW_SOURCE_READ', 'Не удалось прочитать загруженный архив Draw.');
                }
                if ($chunk === '') {
                    break;
                }
                $length = strlen($chunk);
                if (fwrite($file, $chunk) !== $length) {
                    throw self::error(
                        'DRAW_STORAGE_WRITE',
                        'Архив Draw записан не полностью. Проверьте свободное место в хранилище.'
                    );
                }
                $bytes += $length;
                hash_update($hash, $chunk);
            }
            if (!$bytes || !fflush($file) || !fsync($file)) {
                throw self::error('DRAW_STORAGE_WRITE', 'Не удалось завершить запись архива Draw на диск.');
            }
            fclose($file);
            $file = null;
            if (DIRECTORY_SEPARATOR === '/' && !@chmod($staging, 0400)) {
                throw self::error(
                    'DRAW_STORAGE_PERMISSIONS',
                    'Не удалось защитить сохранённый архив Draw от записи.'
                );
            }
            $digest = hash_final($hash);
            if ($verifiedHash !== null && !hash_equals($verifiedHash, $digest)) {
                throw new ApiError(409, 'DRAW_UPLOAD_HASH', 'Контрольная сумма полного архива не совпала. Отправьте архив заново.');
            }
            if (file_exists($target) || is_link($target) || !@rename($staging, $target)) {
                throw self::error(
                    'DRAW_STORAGE_COMMIT',
                    'Не удалось безопасно сохранить архив Draw под постоянным именем.'
                );
            }
            return ['key' => $key, 'sha256' => $digest, 'bytes' => $bytes];
        } finally {
            if (is_resource($file)) {
                fclose($file);
            }
            if (is_file($staging)) {
                @unlink($staging);
            }
        }
    }
    /**
     * Публикует уже проверенную часть под новым именем на том же диске. Исходная
     * ссылка остаётся до подтверждения транзакции MySQL и позволяет повторить сохранение.
     */
    private static function linkCompletedUpload($source, string $directory, string $target): ?int
    {
        $path = stream_get_meta_data($source)['uri'] ?? '';
        clearstatcache(true, $path);
        if (!preg_match('/^\.upload-[a-f0-9-]{36}\.part$/D', basename($path))
            || realpath(dirname($path)) !== realpath($directory) || is_link($path)
        ) {
            return null;
        }
        $actual = fstat($source);
        $entry = @lstat($path);
        if (!$actual || !$entry || ($actual['mode'] & 0170000) !== 0100000
            || $actual['size'] < 1 || self::identity($actual) !== self::identity($entry)
            || !function_exists('link') || !@link($path, $target)
        ) {
            return null;
        }
        $linked = @lstat($target);
        if (!$linked || ($linked['mode'] & 0170000) !== 0100000
            || $linked['ino'] !== $actual['ino'] || $linked['dev'] !== $actual['dev'] || $linked['size'] !== $actual['size']
            || DIRECTORY_SEPARATOR === '/' && !@chmod($target, 0400)
        ) {
            @unlink($target);
            return null;
        }
        return $actual['size'];
    }
    private static function openFile(string $owner, string $key, string $hash, int $size): array
    {
        if (!self::validKey($key) || !preg_match('/^[a-f0-9]{64}$/D', $hash) || $size < 1) {
            throw self::error(
                'DRAW_ARCHIVE_METADATA',
                'Ссылка, контрольная сумма или размер файла архива Draw некорректны.'
            );
        }
        $directory = self::directory($owner) ?? throw self::error('DRAW_STORAGE_UNAVAILABLE', 'Каталог приватных архивов Draw отсутствует.');
        $path = $directory . DIRECTORY_SEPARATOR . $key . '.draw';
        clearstatcache(true, $path);
        if (is_link($path)) {
            throw self::error(
                'DRAW_STORAGE_LINK',
                'Файл архива Draw является символической ссылкой; чтение заблокировано.'
            );
        }
        $entry = @lstat($path);
        if ($entry === false) {
            $contents = @opendir($directory);
            if (!$contents || DIRECTORY_SEPARATOR === '/' && !is_executable($directory)) {
                if ($contents) {
                    closedir($contents);
                }
                throw self::error('DRAW_STORAGE_UNAVAILABLE', 'Приватное хранилище Draw временно недоступно.');
            }
            $listed = false;
            while (($name = readdir($contents)) !== false) {
                if ($name === $key . '.draw') {
                    $listed = true;
                    break;
                }
            }
            closedir($contents);
            if ($listed) {
                throw self::error('DRAW_ARCHIVE_FILE_UNREADABLE', 'Файл архива временно недоступен для чтения.');
            }
            throw self::error(
                'DRAW_ARCHIVE_FILE_MISSING',
                'Файл архива не найден в доступном приватном каталоге. Проверьте резервную копию.',
                404
            );
        }
        if (($entry['mode'] & 0170000) !== 0100000) {
            throw self::error('DRAW_ARCHIVE_METADATA', 'Ссылка на архив Draw не указывает на обычный файл.');
        }
        $file = @fopen($path, 'rb');
        if (!$file) {
            throw self::error(
                'DRAW_ARCHIVE_FILE_UNREADABLE',
                'Файл архива существует, но не читается. Проверьте права доступа к приватному хранилищу.'
            );
        }
        try {
            $actual = fstat($file);
            if (!$actual || self::identity($actual) !== self::identity($entry)) {
                throw self::error('DRAW_ARCHIVE_FILE_UNREADABLE', 'Файл архива изменился во время открытия.');
            }
            if ($actual['size'] !== $size) {
                throw self::error(
                    'DRAW_ARCHIVE_SIZE_MISMATCH',
                    'Размер файла архива не совпадает с MySQL. Проверьте резервную копию.'
                );
            }
            return [$file, $actual, $directory];
        } catch (\Throwable $error) {
            fclose($file);
            throw $error;
        }
    }
    public static function open(string $owner, string $key, string $hash, int $size, bool $verify = false)
    {
        [$file, $actual, $directory] = self::openFile($owner, $key, $hash, $size);
        try {
            $fingerprint = self::identity($actual);
            $cacheable = DIRECTORY_SEPARATOR === '/' && $actual['ino'] > 0 && ($actual['mode'] & 0222) === 0 && $actual['nlink'] === 1 && max($actual['mtime'], $actual['ctime']) < time();
            $cacheKey = "$directory/$key:$hash:$size";
            if (!$verify && $cacheable && (self::$verified[$cacheKey] ?? null) === $fingerprint) {
                return $file;
            }
            unset(self::$verified[$cacheKey]);
            $context = hash_init('sha256');
            if (hash_update_stream($context, $file) !== $size) {
                throw self::error(
                    'DRAW_ARCHIVE_FILE_UNREADABLE',
                    'Не удалось прочитать файл архива Draw целиком.'
                );
            }
            $after = fstat($file);
            if (!$after || self::identity($after) !== $fingerprint) {
                throw self::error('DRAW_ARCHIVE_FILE_UNREADABLE', 'Файл архива изменился во время проверки.');
            }
            if (!hash_equals($hash, hash_final($context))) {
                throw self::error(
                    'DRAW_ARCHIVE_HASH_MISMATCH',
                    'Контрольная сумма файла архива не совпадает с MySQL. Восстановите копию из проверенного источника.'
                );
            }
            if (!rewind($file)) {
                throw self::error(
                    'DRAW_ARCHIVE_FILE_UNREADABLE',
                    'Не удалось перемотать файл архива Draw для отправки.'
                );
            }
            if ($cacheable) {
                if (count(self::$verified) >= 64) {
                    array_shift(self::$verified);
                }
                self::$verified[$cacheKey] = $fingerprint;
            }
            return $file;
        } catch (\Throwable $error) {
            fclose($file);
            throw $error;
        }
    }
    /** Для сборки нового архива достаточно проверить байты диапазона и его SHA-256. */
    public static function readRange(
        string $owner,
        array $archive,
        int $offset,
        int $length,
        string $expectedHash,
    ): ?string {
        $size = (int) ($archive['archive_bytes'] ?? 0);
        if (!empty($archive['archive_cleared_at']) || $offset < 0 || $length < 1 || $offset > $size - $length) {
            return null;
        }
        [$file, $before] = self::openFile($owner, $archive['archive_key'] ?? '', $archive['sha256'] ?? '', $size);
        try {
            $bytes = fseek($file, $offset) === 0 ? stream_get_contents($file, $length) : false;
            $after = fstat($file);
            if (
                !is_string($bytes) || strlen($bytes) !== $length
                || !$after || self::identity($after) !== self::identity($before)
                || !hash_equals($expectedHash, hash('sha256', $bytes))
            ) {
                return null;
            }
            return $bytes;
        } finally {
            fclose($file);
        }
    }
    private static function identity(array $stat): array
    {
        return [
            $stat['dev'],
            $stat['ino'],
            $stat['mode'],
            $stat['nlink'],
            $stat['size'],
            $stat['mtime'],
            $stat['ctime'],
        ];
    }
}
