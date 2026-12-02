<?php
declare(strict_types=1);

namespace StudPulse\Draw;

use StudPulse\Database\DB;

final class ArchiveCleanup
{
    private const GRACE = 172800;
    private const FILE_PATTERN = '/^([a-f0-9]{32})\.(bin|tmp)$/D';

    public static function collect(int $scanLimit = 1000, int $deleteLimit = 100): int
    {
        $root = ArchiveFiles::directory();
        if ($root === null) return 0;

        $lock = 'studpulse:draw-file-gc';
        if (!(int)(DB::one('SELECT GET_LOCK(?,0) AS acquired', [$lock])['acquired'] ?? 0)) return 0;
        try {
            $cursorPath = $root.DIRECTORY_SEPARATOR.'.cleanup-cursor';
            $cursor = !is_link($cursorPath) && is_file($cursorPath)
                ? (string)@file_get_contents($cursorPath, false, null, 0, 99) : '';
            $remaining = min(5000, max(1, $scanLimit));
            $deleteLimit = min(250, max(1, $deleteLimit));
            $removed = 0;
            $last = '';
            $done = true;
            foreach (scandir($root) ?: [] as $owner) {
                if (!ArchiveFiles::validOwner($owner) || strcmp($owner, substr($cursor, 0, 36)) < 0) continue;
                $directory = $root.DIRECTORY_SEPARATOR.$owner;
                if (!is_dir($directory) || is_link($directory)) continue;
                $candidates = [];
                foreach (scandir($directory) ?: [] as $name) {
                    if (!preg_match(self::FILE_PATTERN, $name)) continue;
                    $entry = $owner.'/'.$name;
                    if (strcmp($entry, $cursor) <= 0) continue;
                    if ($remaining === 0 || count($candidates) >= $deleteLimit - $removed) {
                        $done = false;
                        break;
                    }
                    $remaining--;
                    $last = $entry;
                    $path = $directory.DIRECTORY_SEPARATOR.$name;
                    $modified = @filemtime($path);
                    if ($modified !== false && $modified <= time() - self::GRACE && is_file($path) && !is_link($path)) {
                        $candidates[] = $name;
                    }
                }
                if ($candidates) $removed += self::purge($owner, $candidates, false);
                if (!$done || $removed >= $deleteLimit) {
                    $done = false;
                    break;
                }
            }
            $next = $done ? '' : $last;
            $stage = $root.DIRECTORY_SEPARATOR.'.cursor-'.bin2hex(random_bytes(8));
            if (file_put_contents($stage, $next) !== false) {
                @chmod($stage, 0600);
                if (!@rename($stage, $cursorPath)) @unlink($stage);
            }
            return $removed;
        } finally {
            DB::run('SELECT RELEASE_LOCK(?)', [$lock]);
        }
    }

    /** Called after account deletion committed. The daily collector handles the rest. */
    public static function eraseOwner(string $owner): bool
    {
        $directory = ArchiveFiles::directory($owner);
        if ($directory === null) return false;
        $entries = array_values(array_filter(scandir($directory) ?: [],
            static fn(string $name): bool => preg_match(self::FILE_PATTERN, $name) === 1));
        if (!$entries) return false;
        $removed = self::purge($owner, array_slice($entries, 0, 100), true);
        if ($removed === count($entries)) @rmdir($directory);
        return $removed !== count($entries);
    }

    private static function purge(string $owner, array $entries, bool $erased): int
    {
        return DB::transaction(static function () use ($owner,$entries,$erased): int {
            $user = DB::one('SELECT status FROM users WHERE id=? FOR UPDATE', [$owner]);
            if ($erased && $user && $user['status'] !== 'deleted') return 0;
            $directory = ArchiveFiles::directory($owner);
            if ($directory === null) return 0;
            $keys = array_map(static fn(string $file): string => substr($file,0,32), $entries);
            $references = Archives::referencedFiles($owner, array_unique($keys));
            $removed = 0;
            foreach ($entries as $i=>$name) {
                if (isset($references[$keys[$i]])) continue;
                $path = $directory.DIRECTORY_SEPARATOR.$name;
                clearstatcache(true, $path);
                if (is_link($path) || !is_file($path)) continue;
                $modified = @filemtime($path);
                if (!$erased && ($modified === false || $modified > time()-self::GRACE)) continue;
                if (@unlink($path)) $removed++;
            }
            return $removed;
        });
    }
}
