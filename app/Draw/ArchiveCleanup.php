<?php
declare(strict_types=1);
namespace StudPulse\Draw;
use StudPulse\Database\DB;
/**
 * Удаляет устаревшие архивы и служебные файлы Draw с учётом активных ссылок и срока хранения.
 */
final class ArchiveCleanup
{
    private const GRACE = 172800;
    private const FILE_PATTERN = '/^([a-f0-9]{32})\.(draw|pdf|tmp)$/D';
    private const ERASE_PATTERN = '/^(?:[a-f0-9]{32}\.(?:draw|pdf|tmp|bin)|\.upload-(?:[a-f0-9-]{36}\.(?:json|part)|index\.lock))$/D';
    private static array $replaced = [];
    private static bool $shutdownRegistered = false;
    public static function scheduleReplaced(string $owner, string $key): void
    {
        if (!ArchiveFiles::validOwner($owner) || !preg_match('/^[a-f0-9]{32}$/D', $key)) {
            return;
        }
        self::$replaced[$owner][$key] = true;
        if (self::$shutdownRegistered) {
            return;
        }
        self::$shutdownRegistered = true;
        register_shutdown_function(
            static function (): void {
                try {
                    if (DB::connection()->inTransaction()) {
                        return;
                    }
                } catch (\Throwable) {
                    return;
                }
                foreach (self::$replaced as $owner => $keys) {
                    try {
                        self::removeUnreferenced($owner, array_keys($keys));
                    } catch (\Throwable) {
                    }
                }
            }
        );
    }
    /**
     * Очищает архивы, оставшиеся после замены или удаления. Перед удалением проверяет действующие ссылки и
     * доступное время прохода.
     */
    public static function collect(
        int $scanLimit = 1000,
        int $deleteLimit = 100,
        ?bool &$complete = null,
        ?float $deadline = null,
    ): int {
        $complete = true;
        $root = ArchiveFiles::directory();
        if ($root === null) {
            return 0;
        }
        $lock = 'studpulse:draw-file-gc';
        $acquired = DB::one('SELECT GET_LOCK(?,0) AS acquired', [$lock])['acquired'] ?? null;
        if ($acquired === null) {
            throw new \RuntimeException('Draw cleanup lock unavailable');
        }
        if (!(int) $acquired) {
            $complete = false;
            return 0;
        }
        try {
            $cursorPath = $root . DIRECTORY_SEPARATOR . '.cleanup-cursor';
            $cursor = !is_link($cursorPath) && is_file($cursorPath) ? (string) @file_get_contents($cursorPath, false, null, 0, 99) : '';
            $remaining = min(5000, max(1, $scanLimit));
            $deleteLimit = min(250, max(1, $deleteLimit));
            $removed = 0;
            $last = $cursor;
            $done = true;
            foreach (scandir($root) ?: [] as $owner) {
                if (!ArchiveFiles::validOwner($owner) || strcmp($owner, substr($cursor, 0, 36)) < 0) {
                    continue;
                }
                $directory = $root . DIRECTORY_SEPARATOR . $owner;
                if (!is_dir($directory) || is_link($directory)) {
                    continue;
                }
                $candidates = [];
                foreach (scandir($directory) ?: [] as $name) {
                    if (!preg_match(self::FILE_PATTERN, $name)) {
                        continue;
                    }
                    $entry = $owner . '/' . $name;
                    if (strcmp($entry, $cursor) <= 0) {
                        continue;
                    }
                    if (
                        microtime(true) >= ($deadline ?? INF)
                        || $remaining === 0
                        || count($candidates) >= $deleteLimit - $removed
                    ) {
                        $done = false;
                        break;
                    }
                    $remaining--;
                    $last = $entry;
                    $path = $directory . DIRECTORY_SEPARATOR . $name;
                    $modified = @filemtime($path);
                    if (
                        $modified !== false
                        && $modified <= time() - self::GRACE
                        && is_file($path)
                        && !is_link($path)
                    ) {
                        $candidates[] = $name;
                    }
                }
                if ($candidates) {
                    $removed += self::purge($owner, $candidates, false);
                }
                if (!$done || $removed >= $deleteLimit) {
                    $done = false;
                    break;
                }
            }
            $next = $done ? '' : $last;
            $stage = $root . DIRECTORY_SEPARATOR . '.cursor-' . bin2hex(random_bytes(8));
            if (file_put_contents($stage, $next) === false) {
                throw new \RuntimeException('Draw cleanup cursor unavailable');
            }
            @chmod($stage, 0600);
            if (!@rename($stage, $cursorPath)) {
                @unlink($stage);
                throw new \RuntimeException('Draw cleanup cursor unavailable');
            }
            $complete = $done;
            return $removed;
        } finally {
            DB::run('SELECT RELEASE_LOCK(?)', [$lock]);
        }
    }
    public static function eraseOwner(string $owner): bool
    {
        $directory = ArchiveFiles::directory($owner);
        if ($directory === null) {
            return false;
        }
        $entries = array_values(
            array_filter(
                scandir($directory) ?: [],
                static fn(string $name): bool => preg_match(self::ERASE_PATTERN, $name) === 1
            )
        );
        if (!$entries) {
            return false;
        }
        $removed = self::purge($owner, array_slice($entries, 0, 100), true);
        if ($removed === count($entries)) {
            @rmdir($directory);
        }
        return $removed !== count($entries);
    }
    private static function removeUnreferenced(string $owner, array $keys): void
    {
        $keys = array_values(
            array_unique(
                array_filter(
                    $keys,
                    static fn($key): bool => is_string($key) && preg_match('/^[a-f0-9]{32}$/D', $key) === 1
                )
            )
        );
        if (!$keys || !ArchiveFiles::validOwner($owner)) {
            return;
        }
        DB::transaction(
            static function () use ($owner, $keys): void {
                if (!DB::one('SELECT id FROM users WHERE id=? FOR UPDATE', [$owner])) {
                    return;
                }
                $directory = ArchiveFiles::directory($owner);
                if ($directory === null) {
                    return;
                }
                $references = Archives::referencedFiles($owner, $keys);
                foreach ($keys as $key) {
                    if (isset($references[$key])) {
                        continue;
                    }
                    foreach (['draw', 'pdf'] as $extension) {
                        $path = $directory . DIRECTORY_SEPARATOR . $key . '.' . $extension;
                        clearstatcache(true, $path);
                        if (!is_link($path) && is_file($path)) {
                            @unlink($path);
                        }
                    }
                }
            }
        );
    }
    private static function purge(string $owner, array $entries, bool $erased): int
    {
        return DB::transaction(
            static function () use ($owner, $entries, $erased): int {
                $user = DB::one('SELECT status FROM users WHERE id=? FOR UPDATE', [$owner]);
                if ($erased && $user && $user['status'] !== 'deleted') {
                    return 0;
                }
                $directory = ArchiveFiles::directory($owner);
                if ($directory === null) {
                    return 0;
                }
                $keys = array_map(static fn(string $file): string => substr($file, 0, 32), $entries);
                $references = Archives::referencedFiles($owner, array_values(array_unique(array_filter($keys, ArchiveFiles::validKey(...)))));
                $removed = 0;
                foreach ($entries as $index => $name) {
                    if (isset($references[$keys[$index]])) {
                        continue;
                    }
                    $path = $directory . DIRECTORY_SEPARATOR . $name;
                    clearstatcache(true, $path);
                    if (is_link($path) || !is_file($path)) {
                        continue;
                    }
                    $modified = @filemtime($path);
                    if (!$erased && ($modified === false || $modified > time() - self::GRACE)) {
                        continue;
                    }
                    if (@unlink($path)) {
                        $removed++;
                    } elseif (is_file($path)) {
                        throw new \RuntimeException('Draw cleanup file could not be removed');
                    }
                }
                return $removed;
            }
        );
    }
}
