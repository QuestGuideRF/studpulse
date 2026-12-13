<?php
declare(strict_types=1);
namespace StudPulse\Storage;
/** Низкоуровневые операции над диапазоном файла. Правила доступа задаёт вызывающий код. */
final class UploadPart
{
    public static function range(string $header, bool $canonical = false): ?array
    {
        if (!preg_match('/^bytes (\d+)-(\d+)\/(\d+)$/D', $header, $match)) {
            return null;
        }
        $numbers = [];
        foreach (array_slice($match, 1) as $value) {
            $digits = ltrim($value, '0') ?: '0';
            $number = (int) $digits;
            if ((string) $number !== $digits || $canonical && $digits !== $value) {
                return null;
            }
            $numbers[] = $number;
        }
        return $numbers;
    }
    public static function confirmedOffset(string $range): int
    {
        if (!preg_match('/^bytes=0-(\d+)$/D', $range, $match)) {
            return 0;
        }
        $last = (int) $match[1];
        return $last < PHP_INT_MAX ? $last + 1 : 0;
    }
    /** Сверяет повторную часть потоково, сохраняя проверку точной длины. */
    public static function matches($file, int $offset, int $length, string $sha256): bool
    {
        if (fseek($file, $offset) !== 0) {
            return false;
        }
        $hash = hash_init('sha256');
        return hash_update_stream($hash, $file, $length) === $length && hash_equals($sha256, hash_final($hash));
    }
    /** При неполной записи восстанавливает прежнее смещение возобновляемой загрузки. */
    public static function append($file, int $offset, string $bytes): bool
    {
        $length = strlen($bytes);
        if (fseek($file, $offset) !== 0) {
            return false;
        }
        if (@fwrite($file, $bytes) === $length && @fflush($file) && @fsync($file)
            && (fstat($file)['size'] ?? null) === $offset + $length
        ) {
            return true;
        }
        @ftruncate($file, $offset);
        @fflush($file);
        return false;
    }
    public static function hasSpace(string $directory, int $bytes, int $reserve = 0, bool $allowUnknown = false): bool
    {
        $free = @disk_free_space($directory);
        return $free === false ? $allowUnknown : $free - $reserve >= $bytes;
    }
}
