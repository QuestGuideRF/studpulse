<?php

declare(strict_types=1);

namespace StudPulse\Domain;

use StudPulse\Http\{ApiError, Request};

/**
 * Принимает временные вложения СтудМаркета по частям и проверяет готовность набора перед сохранением
 * заказа.
 */
final class MarketUploads
{
    public const CHUNK_BYTES = 524288;
    private const RESERVE_BYTES = 134217728;
    private const LIFETIME = 86400;

    private static function uuid(mixed $id): string
    {
        if (!is_string($id) || !preg_match('/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/D', $id)) {
            Market::invalid('Некорректный идентификатор вложения.');
        }
        return $id;
    }

    private static function folder(string $root, string $user, mixed $batch): string
    {
        return $root . '/.upload-' . hash('sha256', $user . ':' . self::uuid($batch));
    }

    private static function locked(string $root, callable $operation): mixed
    {
        $path = $root . '/.upload.lock';
        $lock = is_link($path) ? false : @fopen($path, 'c+b');
        if (!$lock) {
            self::storageError();
        }

        try {
            if (!flock($lock, LOCK_EX)) {
                self::storageError();
            }
            return $operation();
        } finally {
            fclose($lock);
        }
    }

    private static function checkSpace(string $root, int $bytes): void
    {
        $free = @disk_free_space($root);
        if ($free === false || $free - self::RESERVE_BYTES < $bytes) {
            self::storageError();
        }
    }

    private static function storageError(): never
    {
        throw new ApiError(507, 'MARKET_UPLOAD_STORAGE', 'Недостаточно места или хранилище вложений недоступно.');
    }

    private static function metadata(string $path): ?array
    {
        if (is_link($path) || !is_file($path)) {
            return null;
        }

        return json_decode((string) file_get_contents($path, false, null, 0, 4096), true, 8, JSON_THROW_ON_ERROR);
    }

    public static function begin(string $root, string $user, array $body): array
    {
        $folder = self::folder($root, $user, $body['batch'] ?? null);
        $id = self::uuid($body['id'] ?? null);
        $size = $body['size'] ?? null;
        $sha = $body['sha256'] ?? null;
        $original = $body['name'] ?? null;
        if (
            !is_int($size)
            || $size < 1
            || !is_string($sha)
            || !preg_match('/^[a-f0-9]{64}$/D', $sha)
            || !is_string($original)
            || $original === ''
        ) {
            Market::invalid('Некорректные параметры вложения.');
        }
        $name = MarketStorage::filename($original);

        return self::locked(
            $root,
            static function () use ($root, $folder, $id, $size, $sha, $name): array {
                if (is_link($folder) || !is_dir($folder) && !@mkdir($folder, 0700)) {
                    self::storageError();
                }
                $path = $folder . '/' . $id;
                $meta = ['name' => $name, 'size' => $size, 'sha256' => $sha];
                $previous = self::metadata($path . '.json');
                if ($previous !== null && $previous !== $meta) {
                    throw new ApiError(409, 'MARKET_UPLOAD_CHANGED', 'Параметры вложения изменились.');
                }
                if ($previous === null) {
                    self::checkSpace($root, $size);
                    $json = json_encode($meta, JSON_THROW_ON_ERROR);
                    $temp = $path . '.tmp';
                    if (
                        is_link($temp)
                        || @file_put_contents($temp, $json) !== strlen($json)
                        || !@rename($temp, $path . '.json')
                    ) {
                        self::storageError();
                    }
                }
                touch($folder);
                clearstatcache(true, $path . '.part');
                $received = is_file($path . '.part') && !is_link($path . '.part') ? filesize($path . '.part') : 0;

                return ['receivedBytes' => $received, 'chunkBytes' => self::CHUNK_BYTES];
            }
        );
    }

    /**
     * Сериализует запись частей в хранилище и проверяет остаток диска. Повтор диапазона допустим, только
     * если присланные байты совпадают с сохранёнными.
     */
    public static function append(string $root, string $user, string $batch, string $id, Request $request): array
    {
        $folder = self::folder($root, $user, $batch);
        $path = $folder . '/' . self::uuid($id);
        $chunk = $request->raw;
        $size = strlen($chunk);
        if (
            $size < 1
            || $size > self::CHUNK_BYTES
            || !hash_equals(hash('sha256', $chunk), $request->header('X-Chunk-SHA256'))
            || !preg_match('/^bytes (\d+)-(\d+)\/(\d+)$/D', $request->header('Content-Range'), $range)
        ) {
            Market::invalid('Часть вложения повреждена или имеет неверный размер.');
        }
        [$start, $end, $total] = [(int) $range[1], (int) $range[2], (int) $range[3]];
        if ($start > $end || $end >= $total || $end - $start + 1 !== $size) {
            Market::invalid('Некорректный диапазон вложения.');
        }
        return self::locked(
            $root,
            static function () use ($root, $folder, $path, $total, $start, $end, $size, $chunk): array {
                $meta = is_link($folder) ? null : self::metadata($path . '.json');
                if (!$meta) {
                    throw new ApiError(404, 'MARKET_UPLOAD_MISSING', 'Временная загрузка вложения не найдена.');
                }
                if ($total !== $meta['size']) {
                    Market::invalid('Размер вложения изменился.');
                }
                $file = is_link($path . '.part') ? false : @fopen($path . '.part', 'c+b');
                if (!$file) {
                    self::storageError();
                }

                try {
                    $offset = fstat($file)['size'];
                    if (
                        $start < $offset
                        && $end < $offset
                        && fseek($file, $start) === 0
                        && hash_equals($chunk, (string) stream_get_contents($file, $size))
                    ) {
                        return ['receivedBytes' => $offset];
                    }
                    if ($start !== $offset || fseek($file, $offset) !== 0) {
                        throw new ApiError(409, 'MARKET_UPLOAD_OFFSET', 'Смещение загрузки вложения изменилось.');
                    }

                    self::checkSpace($root, $size);
                    if (@fwrite($file, $chunk) !== $size || !fflush($file) || !fsync($file)) {
                        @ftruncate($file, $offset);
                        self::storageError();
                    }
                    touch($folder);

                    return ['receivedBytes' => $end + 1];
                } finally {
                    fclose($file);
                }
            }
        );
    }

    /**
     * Подтверждает количество и SHA‑256 завершённых файлов в пакете текущего пользователя перед переносом
     * в постоянное хранилище.
     */
    public static function ready(string $root, string $user, mixed $batch, mixed $count): iterable
    {
        if (!is_int($count) || $count < 1) {
            Market::invalid('Некорректное количество вложений.');
        }
        $folder = self::folder($root, $user, $batch);
        $entries = self::locked(
            $root,
            static function () use ($folder, $count): array {
                $entries = is_dir($folder) && !is_link($folder) ? glob($folder . '/*.json') : [];
                if ($entries === false || count($entries) !== $count) {
                    throw new ApiError(409, 'MARKET_UPLOAD_INCOMPLETE', 'Загружены не все вложения.');
                }

                touch($folder);

                return $entries;
            }
        );
        foreach ($entries as $entry) {
            $meta = self::metadata($entry);
            $base = substr($entry, 0, -5);
            $path = $base . '.part';
            if (!$meta || is_link($path) || !is_file($path) || filesize($path) !== $meta['size']) {
                throw new ApiError(409, 'MARKET_UPLOAD_INCOMPLETE', 'Вложение загружено не полностью.');
            }

            $sha = hash_file('sha256', $path);
            if (!$sha || !hash_equals($meta['sha256'], $sha)) {
                throw new ApiError(422, 'MARKET_UPLOAD_HASH', 'Контрольная сумма вложения не совпала.');
            }

            yield [
                basename($base),
                $path,
                $meta['name'],
                $meta['size'],
                $sha,
            ];
        }
    }

    public static function collect(string $root, float $deadline): int
    {
        return self::locked(
            $root,
            static function () use ($root, $deadline): int {
                $count = 0;
                foreach (new \FilesystemIterator($root) as $folder) {
                    if (microtime(true) >= $deadline) {
                        break;
                    }
                    if (
                        $folder->isLink()
                        || !$folder->isDir()
                        || !preg_match('/^\.upload-[a-f0-9]{64}$/D', $folder->getFilename())
                        || $folder->getMTime() > time() - self::LIFETIME
                    ) {
                        continue;
                    }
                    foreach (new \FilesystemIterator($folder->getPathname()) as $file) {
                        if (microtime(true) >= $deadline) {
                            return $count;
                        }
                        if (!$file->isDir() || $file->isLink()) {
                            @unlink($file->getPathname());
                        }
                    }

                    if (@rmdir($folder->getPathname())) {
                        ++$count;
                    }
                }

                return $count;
            }
        );
    }
}
