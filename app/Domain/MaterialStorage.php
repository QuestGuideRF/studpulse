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
    /** Ограничиваем число кандидатов отдельно для каждого хеша, даже при множестве одинаковых версий. */
    public static function duplicates(string $owner, array $hashes): array
    {
        $hashes = array_values(array_unique($hashes));
        $marks = implode(',', array_fill(0, count($hashes), '?'));
        $candidates = DB::all(
            "SELECT storage_key,size_bytes,checksum_sha256 FROM (
                SELECT f.storage_key,f.size_bytes,f.checksum_sha256,
                    ROW_NUMBER() OVER (PARTITION BY f.checksum_sha256 ORDER BY f.id) AS position_in_hash
                FROM material_files f JOIN materials m ON m.id=f.material_id
                WHERE m.owner_user_id=? AND m.deleted_at IS NULL
                  AND f.file_status='available' AND f.checksum_sha256 IN ($marks)
            ) files WHERE position_in_hash<=4",
            [$owner, ...$hashes]
        );
        $byHash = [];
        foreach ($candidates as $file) {
            $byHash[$file['checksum_sha256']][] = $file;
        }
        return $byHash;
    }
    public static function linkDuplicate(string $owner, string $target, int $size, string $sha256, ?array $files = null): bool
    {
        $files ??= self::duplicates($owner, [$sha256])[$sha256] ?? [];
        foreach ($files as $file) {
            $path = self::path($file);
            if ((int) $file['size_bytes'] === $size && self::matches($path, $file) && @link($path, $target)) {
                return true;
            }
        }
        return false;
    }
    /** Инвентаризирует старые файлы библиотеки без записи о версии в MySQL. */
    public static function auditOrphans(): array
    {
        $directory = Config::storage() . '/files';
        $cutoff = time() - 7 * 86400;
        $count = $bytes = 0;
        $batch = [];
        $check = static function (array $files) use (&$count, &$bytes): void {
            $parameters = implode(',', array_fill(0, count($files), '?'));
            $referenced = DB::all("SELECT storage_key FROM material_files WHERE storage_key IN ($parameters)", array_keys($files));
            $orphans = array_diff_key($files, array_flip(array_column($referenced, 'storage_key')));
            $count += count($orphans);
            $bytes += array_sum($orphans);
        };
        if (is_dir($directory)) {
            foreach (new \FilesystemIterator($directory) as $entry) {
                if (!$entry->isLink() && $entry->isFile() && max($entry->getMTime(), $entry->getCTime()) < $cutoff
                    && preg_match('/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/D', $entry->getFilename())) {
                    $batch[$entry->getFilename()] = $entry->getSize();
                    if (count($batch) === 250) {
                        $check($batch);
                        $batch = [];
                    }
                }
            }
        }
        if ($batch) {
            $check($batch);
        }
        return ['files' => $count, 'bytes' => $bytes];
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
        $ids = [];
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
            $ids[] = $file['id'];
        }
        $removed = 0;
        if ($ids) {
            $marks = implode(',', array_fill(0, count($ids), '?'));
            $removed = DB::run(
                "DELETE f FROM material_files f JOIN materials m ON m.id=f.material_id
                JOIN users u ON u.id=m.owner_user_id WHERE f.id IN ($marks) AND u.status='deleted'",
                $ids
            )->rowCount();
        }
        if ($failed) {
            throw new \RuntimeException('Private storage files could not be removed');
        }
        return $removed;
    }
}
