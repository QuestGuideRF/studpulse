<?php
declare(strict_types=1);

namespace StudPulse\Ntb;

use StudPulse\Http\ApiError;

/** Cached resources are limited to explicitly listed public metadata. */
final class PublicCache
{
    private const VERSION = 'v137-2';
    private const MAX_BYTES = 524288;
    private const POLICIES = [
        'book' => [600, 86400, 'opac'],
        'copies' => [20, 20, 'opac'],
        'units' => [21600, 86400, 'ntb'],
        'news' => [300, 300, 'ntb'],
    ];

    public static function get(string $resource, string $id, callable $load, bool $fresh = false): array
    {
        [$ttl, $reserve, $scope] = self::POLICIES[$resource] ?? throw new \LogicException('Uncacheable library resource');
        if (in_array($resource, ['book', 'copies'], true)) {
            Catalog::id($id);
        } elseif ($id !== '') {
            throw new \LogicException('Invalid library cache key');
        }

        $key = hash('sha256', self::VERSION . ':' . $resource . ':default:' . $id);
        $dir = SourceGate::directory() . '/public-metadata';
        if (!is_dir($dir) && !@mkdir($dir, 0700, true) && !is_dir($dir)) {
            return self::load($load, $resource);
        }
        $file = "$dir/$key.json";
        $cached = self::read($file);
        if (!$fresh && $cached && time() - $cached['checkedAt'] <= $ttl) {
            return self::hit($cached, $resource);
        }

        $lock = @fopen("$dir/" . substr($key, 0, 2) . '.lock', 'c+b');
        if (!$lock) {
            return self::load($load, $resource);
        }
        try {
            if (!flock($lock, LOCK_EX | LOCK_NB)) {
                if (!$fresh && $cached && time() - $cached['checkedAt'] <= $reserve) {
                    return self::hit($cached, $resource, true);
                }
                for ($attempt = 0; !$fresh && $attempt < 3; $attempt++) {
                    usleep(40000);
                    $result = self::read($file);
                    if ($result && time() - $result['checkedAt'] <= $ttl) {
                        return self::hit($result, $resource);
                    }
                }
                throw new ApiError(429, 'NTB_CACHE_PENDING', 'Данные библиотеки уже обновляются.',
                    ['retryAfter' => 1, 'scope' => $resource]);
            }

            try {
                $cached = self::read($file);
                if (!$fresh && $cached && time() - $cached['checkedAt'] <= $ttl) {
                    return self::hit($cached, $resource);
                }
                $answer = self::load($load, $resource);
                self::write($file, $answer);
                if (random_int(1, 64) === 1) {
                    try {
                        self::prune($dir);
                    } catch (\RuntimeException) {
                        // A concurrent cleanup cannot invalidate this response.
                    }
                }
                return $answer;
            } catch (ApiError $error) {
                if (!$fresh && $cached && time() - $cached['checkedAt'] <= $reserve
                    && in_array($error->status, [429, 502, 503], true)) {
                    return self::hit($cached, $resource, true);
                }
                throw $error;
            }
        } finally {
            fclose($lock);
        }
    }

    private static function load(callable $load, string $resource): array
    {
        $data = self::publicFields($resource, $load());
        Metrics::record('cache', ['resource' => $resource, 'result' => 'miss']);
        return ['data' => $data, 'checkedAt' => time(), 'stale' => false];
    }

    private static function publicFields(string $resource, array $data): array
    {
        $only = static fn(array $item, array $keys): array => array_intersect_key($item, array_flip($keys));
        return match ($resource) {
            'book' => $only($data, ['id', 'title', 'author', 'publisher', 'year', 'isbn', 'type', 'shelf', 'doc', 'linked']),
            'copies' => array_map(static function (array $row) use ($only): array {
                return $only($row, ['branch', 'fund', 'department', 'total', 'issue', 'reserve']) + [
                    'order' => isset($row['order']) ? $only($row['order'], ['branch', 'fund']) : null,
                ];
            }, $data),
            'units' => ['partial' => $data['partial'], 'units' => array_map(
                static fn(array $row) => $only($row, ['id', 'name', 'hours', 'phone']), $data['units']
            )],
            'news' => array_map(static fn(array $row) => $only($row, ['text', 'stamp']), $data),
        };
    }

    private static function hit(array $entry, string $resource, bool $stale = false): array
    {
        Metrics::record('cache', ['resource' => $resource, 'result' => $stale ? 'stale' : 'hit']);
        return array_replace($entry, ['stale' => $stale]);
    }

    private static function read(string $path): ?array
    {
        $raw = @file_get_contents($path, length: self::MAX_BYTES + 1);
        if ($raw === false || strlen($raw) > self::MAX_BYTES) {
            return null;
        }
        $value = json_decode($raw, true, 16);
        return is_array($value) && is_int($value['checkedAt'] ?? null) && $value['checkedAt'] <= time()
            && is_array($value['data'] ?? null) ? $value : null;
    }

    private static function write(string $path, array $result): void
    {
        $json = json_encode($result, JSON_UNESCAPED_UNICODE | JSON_INVALID_UTF8_SUBSTITUTE | JSON_THROW_ON_ERROR);
        if (strlen($json) > self::MAX_BYTES) {
            return;
        }
        $temporary = @tempnam(dirname($path), 'ntb');
        if (!$temporary) {
            return;
        }
        try {
            if (@file_put_contents($temporary, $json) === strlen($json)) {
                @rename($temporary, $path);
            }
        } finally {
            if (is_file($temporary)) {
                @unlink($temporary);
            }
        }
    }

    private static function prune(string $dir): void
    {
        $files = [];
        foreach (new \FilesystemIterator($dir, \FilesystemIterator::SKIP_DOTS) as $file) {
            if (!$file->isFile() || !preg_match('/^[a-f0-9]{64}\.json$/D', $file->getFilename())) {
                continue;
            }
            $files[$file->getPathname()] = $file->getMTime();
        }
        asort($files);
        $excess = max(0, count($files) - 1024);
        foreach ($files as $file => $modified) {
            if ($excess-- > 0 || time() - $modified > 86400) {
                @unlink($file);
            }
        }
    }
}
