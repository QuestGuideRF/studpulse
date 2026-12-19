<?php
declare(strict_types=1);
namespace StudPulse\Draw;
use StudPulse\Http\ApiError;
use StudPulse\Storage\UploadPart;
/**
 * Ведёт возобновляемые загрузки архивов и PDF Draw, привязанные к владельцу и версии тетради.
 */
final class ArchiveUploads
{
    public const CHUNK_BYTES = 524288;
    // Только для копирования проверенных байтов из архива того же владельца, без тела HTTP.
    public const REUSE_BYTES = 2097152;
    private const EXPIRES_AFTER = 86400;
    private const MAX_ACTIVE = 24;
    /**
     * Возвращает новую или ранее начатую сессию. Возобновление возможно, только когда владелец, тетрадь,
     * версия, назначение, размер и SHA‑256 совпадают.
     */
    public static function begin(
        string $owner,
        string $book,
        string $stamp,
        string $expected,
        int $totalBytes,
        string $sha256,
        string $purpose = 'server',
    ): array {
        $validExpected = $purpose === 'pdf' ? preg_match('/^[a-f0-9]{64}$/D', $expected) : $purpose === 'server' && ($expected === '' || ArchiveFiles::validOwner($expected));
        if (
            !ArchiveFiles::validOwner($owner)
            || !ArchiveFiles::validOwner($book)
            || !ArchiveFiles::validOwner($stamp)
            || !$validExpected
            || $totalBytes < 1
            || !preg_match('/^[a-f0-9]{64}$/D', $sha256)
        ) {
            throw new ApiError(422, 'DRAW_UPLOAD_METADATA', 'Параметры загрузки архива Draw некорректны.');
        }
        $directory = ArchiveFiles::directory($owner, true) ?? throw new ApiError(503, 'DRAW_STORAGE_UNAVAILABLE', 'Приватное хранилище Draw недоступно.');
        $index = self::lockIndex($directory);
        try {
            $active = 0;
            foreach (glob($directory . '/.upload-*.json') ?: [] as $metadataPath) {
                $metadata = self::readMetadata($metadataPath);
                if (!$metadata || $metadata['owner'] !== $owner || self::expired($directory, $metadata)) {
                    continue;
                }
                $path = self::dataPath($directory, $metadata['id']);
                clearstatcache(true, $path);
                if (is_link($path) || !is_file($path)) {
                    continue;
                }
                if ($metadata['purpose'] !== 'pdf' || @filesize($path) !== $metadata['totalBytes']) {
                    $active++;
                }
                if (
                    $metadata['book'] !== $book
                    || $metadata['stamp'] !== $stamp
                    || $metadata['expected'] !== $expected
                    || $metadata['purpose'] !== $purpose
                    || $metadata['totalBytes'] !== $totalBytes
                    || ($metadata['sha256'] ?? null) !== $sha256
                ) {
                    continue;
                }
                $stream = @fopen($path, 'rb');
                if (!$stream) {
                    continue;
                }
                try {
                    if (!flock($stream, LOCK_SH)) {
                        throw new ApiError(
                            503,
                            'DRAW_UPLOAD_BUSY',
                            'Не удалось прочитать состояние временной загрузки.'
                        );
                    }
                    $size = fstat($stream)['size'] ?? false;
                } finally {
                    fclose($stream);
                }
                if ($size === false || $size > $totalBytes) {
                    continue;
                }
                return [
                    'id' => $metadata['id'],
                    'receivedBytes' => $size,
                    'totalBytes' => $totalBytes,
                    'chunkBytes' => self::CHUNK_BYTES,
                ];
            }
            if ($active >= self::MAX_ACTIVE) {
                throw new ApiError(
                    429,
                    'DRAW_UPLOAD_SESSIONS',
                    'Слишком много незавершённых загрузок Draw. Завершите начатую синхронизацию.'
                );
            }
            self::checkSpace($directory, $totalBytes);
            $id = self::uuid();
            $dataPath = self::dataPath($directory, $id);
            $stream = @fopen($dataPath, 'x+b');
            if (!$stream) {
                throw new ApiError(
                    507,
                    'DRAW_UPLOAD_STORAGE',
                    'Не удалось создать временный архив Draw. Проверьте свободное место.'
                );
            }
            try {
                try {
                    if (!@chmod($dataPath, 0600) || !fflush($stream) || !fsync($stream)) {
                        throw new ApiError(503, 'DRAW_UPLOAD_STORAGE', 'Не удалось защитить временный архив Draw.');
                    }
                } finally {
                    fclose($stream);
                }
                $metadata = [
                    'id' => $id,
                    'owner' => $owner,
                    'book' => $book,
                    'stamp' => $stamp,
                    'purpose' => $purpose,
                    'expected' => $expected,
                    'totalBytes' => $totalBytes,
                    'sha256' => $sha256,
                    'createdAt' => time(),
                ];
                self::writeMetadata($directory, $id, $metadata);
            } catch (\Throwable $error) {
                @unlink($dataPath);
                throw $error;
            }
            return [
                'id' => $id,
                'receivedBytes' => 0,
                'totalBytes' => $totalBytes,
                'chunkBytes' => self::CHUNK_BYTES,
            ];
        } finally {
            flock($index, LOCK_UN);
            fclose($index);
        }
    }
    /**
     * Проверяет диапазон и контрольную сумму части под блокировкой файла. Повтор уже записанного диапазона
     * допустим при совпадении байтов.
     */
    public static function append(
        string $owner,
        string $id,
        string $contentRange,
        string $chunk,
        string $sha256,
        string $sourceOffset = '',
    ): array
    {
        $range = UploadPart::range($contentRange, canonical: true);
        if (
            !ArchiveFiles::validOwner($owner)
            || !ArchiveFiles::validOwner($id)
            || !preg_match('/^[a-f0-9]{64}$/D', $sha256)
            || $range === null
        ) {
            throw new ApiError(422, 'DRAW_UPLOAD_CHUNK', 'Часть архива Draw повреждена или имеет неверный размер.');
        }
        [$start, $end, $total] = $range;
        $limit = $sourceOffset === '' ? self::CHUNK_BYTES : self::REUSE_BYTES;
        if ($end < $start || $total < 1 || $end >= $total || $end - $start >= $limit) {
            throw new ApiError(422, 'DRAW_UPLOAD_RANGE', 'Диапазон части архива Draw некорректен.');
        }
        $directory = ArchiveFiles::directory($owner) ?? throw new ApiError(404, 'DRAW_UPLOAD_MISSING', 'Временная загрузка Draw не найдена.');
        $metadata = self::ownedMetadata($directory, $owner, $id);
        if ($metadata['totalBytes'] !== $total) {
            throw new ApiError(409, 'DRAW_UPLOAD_CHANGED', 'Размер архива изменился во время загрузки.');
        }
        $length = $end - $start + 1;
        if ($sourceOffset !== '') {
            if ($chunk !== '' || !preg_match('/^(0|[1-9][0-9]{0,15})$/D', $sourceOffset)) {
                throw new ApiError(422, 'DRAW_UPLOAD_CHUNK', 'Некорректная ссылка на часть исходного архива Draw.');
            }
            $chunk = self::baseChunk($metadata, (int) $sourceOffset, $length, $sha256);
        } elseif (strlen($chunk) !== $length || !hash_equals($sha256, hash('sha256', $chunk))) {
            throw new ApiError(422, 'DRAW_UPLOAD_CHUNK', 'Часть архива Draw повреждена или имеет неверный размер.');
        }
        $path = self::dataPath($directory, $id);
        clearstatcache(true, $path);
        if (is_link($path) || !is_file($path)) {
            throw new ApiError(404, 'DRAW_UPLOAD_MISSING', 'Временная загрузка Draw не найдена.');
        }
        $stream = @fopen($path, 'r+b');
        if (!$stream && @filesize($path) === $total) {
            // Опубликованный архив может ещё иметь временную ссылку до подтверждения MySQL.
            $stream = @fopen($path, 'rb');
        }
        if (!$stream || !flock($stream, LOCK_EX)) {
            if (is_resource($stream)) {
                fclose($stream);
            }
            throw new ApiError(
                503,
                'DRAW_UPLOAD_BUSY',
                'Загрузка архива Draw занята другим запросом. Повторите попытку.'
            );
        }
        try {
            self::ownedMetadata($directory, $owner, $id);
            $current = (int) (fstat($stream)['size'] ?? -1);
            if ($current < 0 || $current > $total) {
                throw new ApiError(409, 'DRAW_UPLOAD_STATE', 'Временный архив Draw имеет неверный размер.');
            }
            if ($start < $current) {
                if ($end >= $current) {
                    throw new ApiError(
                        409,
                        'DRAW_UPLOAD_OFFSET',
                        'Загрузка возобновлена с другого смещения. Повторите синхронизацию.'
                    );
                }
                if (!UploadPart::matches($stream, $start, $length, $sha256)) {
                    throw new ApiError(409, 'DRAW_UPLOAD_OFFSET', 'Часть архива не совпадает с уже принятой.');
                }
                return ['receivedBytes' => $current, 'totalBytes' => $total];
            }
            if ($start !== $current) {
                throw new ApiError(
                    409,
                    'DRAW_UPLOAD_OFFSET',
                    'Загрузка возобновлена с другого смещения. Повторите синхронизацию.'
                );
            }
            self::checkSpace($directory, $length);
            if (!UploadPart::append($stream, $start, $chunk)) {
                throw new ApiError(
                    507,
                    'DRAW_UPLOAD_STORAGE',
                    'Часть архива Draw записана не полностью. Проверьте свободное место.'
                );
            }
            return ['receivedBytes' => $start + $length, 'totalBytes' => $total];
        } finally {
            flock($stream, LOCK_UN);
            fclose($stream);
        }
    }
    /** Копирует только совпадающий диапазон из подтверждённой версии той же тетради владельца. */
    private static function baseChunk(array $metadata, int $offset, int $length, string $sha256): string
    {
        $unavailable = static fn() => new ApiError(409, 'DRAW_UPLOAD_REUSE', 'Исходная часть Draw недоступна. Отправьте её повторно.');
        if ($metadata['purpose'] !== 'server' || $metadata['expected'] === '') {
            throw $unavailable();
        }
        $owner = $metadata['owner'];
        $base = Archives::lookup($owner, $metadata['book']);
        if (!$base) {
            throw $unavailable();
        }
        if ($base['stamp'] !== $metadata['expected'] || $base['archive_cleared_at'] !== null) {
            throw new ApiError(409, 'DRAW_VERSION', 'Тетрадь изменилась на другом устройстве.');
        }
        try {
            $bytes = ArchiveFiles::readRange($owner, $base, $offset, $length, $sha256);
        } catch (ApiError) {
            throw $unavailable();
        }
        return $bytes ?? throw $unavailable();
    }
    public static function pdfIndex(string $owner): array
    {
        $directory = ArchiveFiles::directory($owner);
        if ($directory === null) return [];
        $index = [];
        foreach (glob($directory . '/.upload-*.json') ?: [] as $path) {
            $metadata = self::readMetadata($path);
            if (($metadata['purpose'] ?? null) === 'pdf' && $metadata['owner'] === $owner && !empty($metadata['pdfVerified'])) {
                $index[$metadata['book']][] = $metadata;
            }
        }
        return $index;
    }
    public static function readyPdf(
        string $owner,
        string $book,
        string $stamp,
        string $archiveSha,
        string $only = '',
        bool $verifiedOnly = false,
        ?array $candidates = null,
    ): ?string {
        if ($only !== '' && !ArchiveFiles::validOwner($only)) {
            return null;
        }
        $directory = ArchiveFiles::directory($owner);
        if ($directory === null) {
            return null;
        }
        $candidate = null;
        $paths = $candidates ?? ($only === '' ? (glob($directory . '/.upload-*.json') ?: []) : [self::metadataPath($directory, $only)]);
        foreach ($paths as $candidateMetadata) {
            $metadata = is_array($candidateMetadata) ? $candidateMetadata : self::readMetadata($candidateMetadata);
            if (
                ($metadata['purpose'] ?? null) !== 'pdf'
                || !isset($metadata['sha256'])
                || $verifiedOnly && empty($metadata['pdfVerified'])
                || $metadata['owner'] !== $owner
                || $metadata['book'] !== $book
                || $metadata['stamp'] !== $stamp
                || $metadata['expected'] !== $archiveSha
                || self::expired($directory, $metadata)
            ) {
                continue;
            }
            $path = self::dataPath($directory, $metadata['id']);
            clearstatcache(true, $path);
            if (!is_link($path) && @filesize($path) === $metadata['totalBytes']) {
                if (!empty($metadata['pdfVerified']) || $only !== '') {
                    return $metadata['id'];
                }
                $candidate ??= $metadata['id'];
            }
        }
        return $candidate;
    }
    /**
     * Отмечает структурно проверенные байты. При повторной отправке хеш снова сверяется через open().
     */
    public static function markPdfVerified(string $owner, string $id, string $sha256): void
    {
        $directory = ArchiveFiles::directory($owner) ?? throw new ApiError(404, 'DRAW_UPLOAD_MISSING', 'Временная загрузка PDF не найдена.');
        $index = self::lockIndex($directory);
        try {
            $metadata = self::ownedMetadata($directory, $owner, $id);
            if ($metadata['purpose'] !== 'pdf' || !hash_equals($metadata['sha256'], $sha256)) {
                throw new ApiError(409, 'DRAW_UPLOAD_HASH', 'Временная версия PDF изменилась.');
            }
            if (empty($metadata['pdfVerified'])) {
                $metadata['pdfVerified'] = true;
                self::writeMetadata($directory, $id, $metadata);
            }
            // Незавершённая отправка остаётся доступной следующему проходу планировщика.
            @touch(self::dataPath($directory, $id));
        } finally {
            fclose($index);
        }
    }
    /**
     * Открывает полностью принятый файл под общей блокировкой и сверяет SHA‑256 всего содержимого перед
     * передачей операции сохранения.
     */
    public static function open(
        string $owner,
        string $book,
        string $id,
        string $stamp,
        string $expected,
        string $purpose = 'server',
        ?string &$verifiedHash = null,
    ) {
        if (
            !ArchiveFiles::validOwner($owner)
            || !ArchiveFiles::validOwner($book)
            || !ArchiveFiles::validOwner($id)
        ) {
            throw new ApiError(422, 'DRAW_UPLOAD_METADATA', 'Параметры загрузки архива Draw некорректны.');
        }
        $directory = ArchiveFiles::directory($owner) ?? throw new ApiError(404, 'DRAW_UPLOAD_MISSING', 'Временная загрузка Draw не найдена.');
        $metadata = self::ownedMetadata($directory, $owner, $id);
        if (
            $metadata['book'] !== $book
            || $metadata['stamp'] !== $stamp
            || $metadata['expected'] !== $expected
            || $metadata['purpose'] !== $purpose
        ) {
            throw new ApiError(403, 'DRAW_UPLOAD_OWNER', 'Загрузка не относится к этой тетради.');
        }
        $path = self::dataPath($directory, $id);
        clearstatcache(true, $path);
        if (is_link($path) || !is_file($path) || filesize($path) !== $metadata['totalBytes']) {
            throw new ApiError(
                409,
                'DRAW_UPLOAD_INCOMPLETE',
                'Архив Draw загружен не полностью. Повторите синхронизацию.'
            );
        }
        $stream = @fopen($path, 'rb');
        if (!$stream || !flock($stream, LOCK_SH)) {
            if (is_resource($stream)) {
                fclose($stream);
            }
            throw new ApiError(503, 'DRAW_UPLOAD_BUSY', 'Не удалось открыть временный архив Draw.');
        }
        try {
            self::ownedMetadata($directory, $owner, $id);
            $context = hash_init('sha256');
            if (
                hash_update_stream($context, $stream) !== $metadata['totalBytes']
                || !hash_equals($metadata['sha256'], hash_final($context))
            ) {
                throw new ApiError(
                    409,
                    'DRAW_UPLOAD_HASH',
                    'Контрольная сумма полного архива не совпала. Отправьте архив заново.'
                );
            }
            if (!rewind($stream)) {
                throw new ApiError(503, 'DRAW_UPLOAD_STORAGE', 'Не удалось открыть проверенный архив.');
            }
            $verifiedHash = $metadata['sha256'];
            return $stream;
        } catch (\Throwable $error) {
            fclose($stream);
            if ($error instanceof ApiError && $error->errorCode === 'DRAW_UPLOAD_HASH') {
                self::finish($owner, $id);
            }
            throw $error;
        }
    }
    public static function finish(
        string $owner,
        string $id,
        ?string $book = null,
        ?string $stamp = null,
        ?string $expected = null,
        string $purpose = 'server',
    ): void {
        if (!ArchiveFiles::validOwner($owner) || !ArchiveFiles::validOwner($id)) {
            return;
        }
        try {
            $directory = ArchiveFiles::directory($owner);
            if ($directory === null) {
                return;
            }
            $index = self::lockIndex($directory);
            try {
                $metadata = self::readMetadata(self::metadataPath($directory, $id));
                if (!$metadata || $metadata['owner'] !== $owner) {
                    return;
                }
                if (
                    $book !== null
                    && ($metadata['book'] !== $book || $metadata['stamp'] !== $stamp || $metadata['expected'] !== $expected || $metadata['purpose'] !== $purpose)
                ) {
                    return;
                }
                $path = self::dataPath($directory, $id);
                if (!is_link($path) && !is_file($path)) {
                    @unlink(self::metadataPath($directory, $id));
                    return;
                }
                $stream = @fopen($path, 'rb');
                if (!$stream || !flock($stream, LOCK_EX | LOCK_NB)) {
                    if (is_resource($stream)) {
                        fclose($stream);
                    }
                    return;
                }
                try {
                    if (!is_link($path) && is_file($path) && @unlink($path)) {
                        @unlink(self::metadataPath($directory, $id));
                    }
                } finally {
                    flock($stream, LOCK_UN);
                    fclose($stream);
                }
            } finally {
                flock($index, LOCK_UN);
                fclose($index);
            }
        } catch (\Throwable) {
        }
    }
    public static function discardObsolete(string $owner, string $book, string $stamp, string $previous): void
    {
        if ($previous === '' || $previous === $stamp) {
            return;
        }
        try {
            $directory = ArchiveFiles::directory($owner);
            if ($directory === null) {
                return;
            }
            foreach (glob($directory . '/.upload-*.json') ?: [] as $path) {
                $metadata = self::readMetadata($path);
                if (
                    ($metadata['owner'] ?? null) !== $owner
                    || $metadata['book'] !== $book
                    || $metadata['stamp'] === $stamp
                ) {
                    continue;
                }
                if (
                    $metadata['stamp'] === $previous
                    || $metadata['purpose'] === 'server' && $metadata['expected'] === $previous
                ) {
                    self::finish($owner, $metadata['id']);
                }
            }
        } catch (\Throwable) {
        }
    }
    /**
     * Удаляет просроченные сессии порциями. Незавершённая выборка и занятые файлы позволяют перенести
     * оставшуюся уборку на следующий проход.
     */
    public static function collectExpired(int $limit = 100, ?bool &$complete = null, ?float $deadline = null): int
    {
        $complete = true;
        $root = ArchiveFiles::directory();
        if ($root === null) {
            return 0;
        }
        $cursorPath = $root . DIRECTORY_SEPARATOR . '.upload-cleanup-cursor';
        $cursor = !is_link($cursorPath) && is_file($cursorPath) ? file_get_contents($cursorPath, false, null, 0, 100) : '';
        if ($cursor === false) {
            throw new \RuntimeException('Cannot read Draw upload cleanup cursor');
        }
        $last = $cursor;
        $removed = 0;
        $owners = scandir($root);
        if ($owners === false) {
            throw new \RuntimeException('Cannot list Draw storage');
        }
        foreach ($owners as $owner) {
            if (!ArchiveFiles::validOwner($owner) || strcmp($owner, substr($cursor, 0, 36)) < 0) {
                continue;
            }
            if (microtime(true) >= ($deadline ?? INF)) {
                $complete = false;
                break;
            }
            $directory = $root . DIRECTORY_SEPARATOR . $owner;
            if (!is_dir($directory) || is_link($directory)) {
                continue;
            }
            $files = scandir($directory);
            if ($files === false) {
                throw new \RuntimeException('Cannot list Draw uploads');
            }
            foreach ($files as $name) {
                if (microtime(true) >= ($deadline ?? INF) || $removed >= $limit) {
                    $complete = false;
                    break 2;
                }
                if (!preg_match('/^\.upload-([a-f0-9-]{36})\.(json|part)$/D', $name, $match)) {
                    continue;
                }
                $position = $owner . '/' . $name;
                if (strcmp($position, $cursor) <= 0) {
                    continue;
                }
                $deleted = self::removeExpiredUpload($directory, $owner, $match[1], $match[2]);
                if ($deleted === null) {
                    $complete = false;
                    break 2;
                }
                $removed += $deleted;
                $last = $position;
            }
        }
        $next = $complete ? '' : $last;
        if ($next !== $cursor) {
            $stage = $root . DIRECTORY_SEPARATOR . '.cursor-' . bin2hex(random_bytes(8));
            try {
                if (
                    file_put_contents($stage, $next) === false
                    || !@chmod($stage, 0600)
                    || !@rename($stage, $cursorPath)
                ) {
                    throw new \RuntimeException('Cannot save Draw upload cleanup cursor');
                }
            } finally {
                if (is_file($stage)) {
                    @unlink($stage);
                }
            }
        }
        return $removed;
    }
    private static function removeExpiredUpload(string $directory, string $owner, string $id, string $extension): ?int
    {
        $metadataPath = self::metadataPath($directory, $id);
        $dataPath = self::dataPath($directory, $id);
        $metadata = self::readMetadata($metadataPath);
        if ($metadata && ($metadata['owner'] !== $owner || !self::expired($directory, $metadata))) {
            return 0;
        }
        $part = is_file($dataPath) && !is_link($dataPath);
        $now = time();
        if ($extension === 'json' && (!$metadata || !$part)) {
            $modified = @filemtime($metadataPath);
            return $metadata || $modified !== false && $modified < $now - self::EXPIRES_AFTER ? self::unlinkExpired($metadataPath) : 0;
        }
        if (!$part) {
            return 0;
        }
        if ($extension === 'part') {
            $modified = @filemtime($dataPath);
            if ($modified === false || $modified > $now - self::EXPIRES_AFTER) {
                return 0;
            }
        }
        $stream = @fopen($dataPath, 'rb');
        if (!$stream) {
            if (is_file($dataPath)) {
                throw new \RuntimeException('Cannot read expired Draw upload');
            }
            return 0;
        }
        try {
            if (!flock($stream, LOCK_EX | LOCK_NB)) {
                return null;
            }
            $metadata = self::readMetadata($metadataPath);
            if ($metadata && ($metadata['owner'] !== $owner || !self::expired($directory, $metadata))) {
                return 0;
            }
            $removed = self::unlinkExpired($dataPath);
            self::unlinkExpired($metadataPath);
            return $removed;
        } finally {
            fclose($stream);
        }
    }
    private static function unlinkExpired(string $path): int
    {
        clearstatcache(true, $path);
        if (is_link($path) || !is_file($path)) {
            return 0;
        }
        if (@unlink($path)) {
            return 1;
        }
        if (is_file($path)) {
            throw new \RuntimeException('Cannot remove expired Draw upload');
        }
        return 0;
    }
    private static function ownedMetadata(string $directory, string $owner, string $id): array
    {
        $metadata = self::readMetadata(self::metadataPath($directory, $id));
        if (!$metadata || $metadata['owner'] !== $owner) {
            throw new ApiError(404, 'DRAW_UPLOAD_MISSING', 'Временная загрузка Draw не найдена.');
        }
        if (!isset($metadata['sha256']) || self::expired($directory, $metadata)) {
            throw new ApiError(
                410,
                'DRAW_UPLOAD_EXPIRED',
                'Срок загрузки Draw истёк. Запустите синхронизацию повторно.'
            );
        }
        return $metadata;
    }
    private static function writeMetadata(string $directory, string $id, array $metadata): void
    {
        $target = self::metadataPath($directory, $id);
        $stage = $directory . DIRECTORY_SEPARATOR . bin2hex(random_bytes(16)) . '.tmp';
        $json = json_encode($metadata, JSON_THROW_ON_ERROR);
        $file = @fopen($stage, 'x+b');
        if (!$file) {
            throw new ApiError(507, 'DRAW_UPLOAD_STORAGE', 'Не удалось создать метаданные загрузки Draw.');
        }
        try {
            try {
                if (!@chmod($stage, 0600) || fwrite($file, $json) !== strlen($json) || !fflush($file) || !fsync($file)) {
                    throw new ApiError(507, 'DRAW_UPLOAD_STORAGE', 'Не удалось записать метаданные загрузки Draw.');
                }
            } finally {
                fclose($file);
            }
            if (is_link($target) || !@rename($stage, $target)) {
                throw new ApiError(503, 'DRAW_UPLOAD_STORAGE', 'Не удалось опубликовать метаданные загрузки Draw.');
            }
        } finally {
            if (is_file($stage)) {
                @unlink($stage);
            }
        }
    }
    private static function readMetadata(string $path): ?array
    {
        if (is_link($path) || !is_file($path) || filesize($path) > 4096) {
            return null;
        }
        $raw = @file_get_contents($path);
        if ($raw === false) {
            return null;
        }
        try {
            $value = json_decode($raw, true, 8, JSON_THROW_ON_ERROR);
        } catch (\JsonException) {
            return null;
        }
        $purpose = $value['purpose'] ?? 'server';
        $expected = $value['expected'] ?? '';
        $validExpected = is_string($expected) && ($purpose === 'pdf' ? preg_match('/^[a-f0-9]{64}$/D', $expected) : $expected === '' || ArchiveFiles::validOwner($expected));
        if (
            !is_array($value)
            || !ArchiveFiles::validOwner($value['id'] ?? '')
            || !ArchiveFiles::validOwner($value['owner'] ?? '')
            || !ArchiveFiles::validOwner($value['book'] ?? '')
            || !ArchiveFiles::validOwner($value['stamp'] ?? '')
            || !$validExpected
            || !is_int($value['totalBytes'] ?? null)
            || $value['totalBytes'] < 1
            || isset($value['sha256']) && (!is_string($value['sha256']) || !preg_match('/^[a-f0-9]{64}$/D', $value['sha256']))
            || !is_int($value['createdAt'] ?? null)
            || $value['createdAt'] < 1
        ) {
            return null;
        }
        $value['purpose'] ??= 'server';
        if (!in_array($value['purpose'], ['server', 'drive', 'pdf'], true)) {
            return null;
        }
        return $value;
    }
    private static function expired(string $directory, array $metadata): bool
    {
        $path = self::dataPath($directory, $metadata['id']);
        clearstatcache(true, $path);
        $modified = is_link($path) ? 0 : (int) @filemtime($path);
        $lifetime = $metadata['purpose'] === 'pdf' ? 2 * self::EXPIRES_AFTER : self::EXPIRES_AFTER;
        return time() - max($metadata['createdAt'], $modified) > $lifetime;
    }
    private static function checkSpace(string $directory, int $bytes): void
    {
        if (!UploadPart::hasSpace($directory, $bytes, allowUnknown: true)) {
            throw new ApiError(507, 'DRAW_UPLOAD_STORAGE', 'В приватном хранилище Draw недостаточно места.');
        }
    }
    private static function lockIndex(string $directory)
    {
        $path = $directory . DIRECTORY_SEPARATOR . '.upload-index.lock';
        if (is_link($path)) {
            throw new ApiError(503, 'DRAW_UPLOAD_STORAGE', 'Путь временной загрузки Draw содержит ссылку.');
        }
        $stream = @fopen($path, 'c+b');
        if (!$stream || !flock($stream, LOCK_EX)) {
            if (is_resource($stream)) {
                fclose($stream);
            }
            throw new ApiError(503, 'DRAW_UPLOAD_STORAGE', 'Не удалось заблокировать временное хранилище Draw.');
        }
        @chmod($path, 0600);
        return $stream;
    }
    private static function metadataPath(string $directory, string $id): string
    {
        return $directory . DIRECTORY_SEPARATOR . '.upload-' . $id . '.json';
    }
    private static function dataPath(string $directory, string $id): string
    {
        return $directory . DIRECTORY_SEPARATOR . '.upload-' . $id . '.part';
    }
    private static function uuid(): string
    {
        $hex = bin2hex(random_bytes(16));
        return substr($hex, 0, 8) . '-' . substr($hex, 8, 4) . '-4' . substr($hex, 13, 3) . '-a' . substr($hex, 17, 3) . '-' . substr($hex, 20);
    }
}
