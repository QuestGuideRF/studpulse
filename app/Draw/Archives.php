<?php
declare(strict_types=1);
namespace StudPulse\Draw;
use StudPulse\Database\DB;
use StudPulse\Http\ApiError;
use ZipArchive;
/**
 * Связывает ревизию тетради в MySQL с файлом `.draw` и проверяет целостность структуры архива.
 */
final class Archives
{
    public const COLUMNS = 'id,stamp,title,subject_id,revision,deleted_at,archive_cleared_at,updated_at,
        LOWER(HEX(file_key)) AS archive_key,LOWER(HEX(file_sha256)) AS sha256,file_bytes AS archive_bytes';
    public static function lookup(string $owner, string $book, string $lock = ''): ?array
    {
        return DB::one(
            'SELECT ' . self::COLUMNS . ' FROM draw_notebooks WHERE user_id=? AND id=?' . $lock,
            [$owner, $book]
        );
    }
    public static function open(string $owner, array $row)
    {
        if (
            !empty($row['archive_cleared_at'])
            || empty($row['archive_key'])
            || empty($row['sha256'])
            || !$row['archive_bytes']
        ) {
            throw new ApiError(404, 'DRAW_ARCHIVE_MISSING', 'Тетрадь или её полный архив недоступны.');
        }
        return ArchiveFiles::open($owner, $row['archive_key'], $row['sha256'], (int) $row['archive_bytes']);
    }
    /** Читает манифест той версии, SHA-256 которой проверен при открытии архива. */
    public static function backupManifest($archive, array $book): array
    {
        $error = new ApiError(409, 'DRAW_ARCHIVE_MISSING', 'Не удалось прочитать страницы подтверждённого архива Draw.');
        $zip = new ZipArchive();
        if ($zip->open(stream_get_meta_data($archive)['uri'], ZipArchive::RDONLY) !== true) {
            throw $error;
        }
        try {
            $entry = $zip->statName('notebook.json');
            if (!$entry || $entry['size'] > 32 * 1024 * 1024) {
                throw $error;
            }
            $manifest = json_decode($zip->getFromName('notebook.json') ?: '', true, 80, JSON_THROW_ON_ERROR);
        } catch (\JsonException) {
            throw $error;
        } finally {
            $zip->close();
        }
        $ids = $manifest['book']['pageIds'] ?? null;
        if (
            ($manifest['book']['id'] ?? null) !== $book['id']
            || ($manifest['book']['stamp'] ?? null) !== $book['stamp']
            || !is_array($ids) || !array_is_list($ids) || !$ids || count($ids) > 10000
        ) {
            throw $error;
        }
        $seen = [];
        foreach ($ids as $id) {
            if (!is_string($id) || !ArchiveFiles::validOwner($id) || isset($seen[$id])) {
                throw $error;
            }
            $seen[$id] = true;
        }
        return $manifest;
    }
    public static function state(string $owner, array $row, bool $verify = false): string
    {
        if (empty($row['archive_key']) || empty($row['sha256'])) {
            return 'missing';
        }
        try {
            if ($verify) {
                fclose(self::open($owner, $row));
            } elseif (!ArchiveFiles::present(ArchiveFiles::directory($owner), $row['archive_key'], (int) $row['archive_bytes'])) {
                return 'missing';
            }
            return 'available';
        } catch (ApiError $error) {
            return in_array(
                $error->errorCode,
                [
                    'DRAW_ARCHIVE_FILE_MISSING',
                    'DRAW_ARCHIVE_HASH_MISMATCH',
                    'DRAW_ARCHIVE_SIZE_MISMATCH',
                ],
                true
            ) ? 'missing' : 'unavailable';
        }
    }
    /**
     * Публикует проверенный файл и связывает его с записью версии в MySQL. Предыдущий файл передаётся
     * механизму отложенной очистки.
     */
    public static function replace(string $owner, string $book, $file, ?string $previous, ?string $verifiedHash = null): array
    {
        $reference = ArchiveFiles::write($file, $owner, $verifiedHash);
        ArchiveCleanup::scheduleReplaced($owner, $reference['key']);
        DB::run(
            'UPDATE draw_notebooks SET file_key=UNHEX(?),file_sha256=UNHEX(?),file_bytes=? WHERE user_id=? AND id=?',
            [
                $reference['key'],
                $reference['sha256'],
                $reference['bytes'],
                $owner,
                $book,
            ]
        );
        if ($previous !== null) {
            ArchiveCleanup::scheduleReplaced($owner, $previous);
        }
        return $reference;
    }
    public static function referencedFiles(string $owner, array $keys): array
    {
        if (!$keys) {
            return [];
        }
        $slots = implode(',', array_fill(0, count($keys), 'UNHEX(?)'));
        return array_fill_keys(
            array_column(
                DB::all(
                    "SELECT LOWER(HEX(file_key)) AS file_key FROM draw_notebooks WHERE user_id=? AND file_key IN ($slots)",
                    [$owner, ...$keys]
                ),
                'file_key'
            ),
            true
        );
    }
    /**
     * Читает манифест ZIP и проверяет структуру тетради, ссылки на вложения и цепочку версий. Проверка
     * ожидаемого stamp защищает от вытеснения более новой серверной версии.
     */
    public static function recoveryManifest(
        $file,
        string $id,
        string $stamp,
        string $expected,
        bool $allowEmpty = false,
        bool $allowDeleted = false,
    ): array {
        $invalid = static fn() => new ApiError(
            422,
            'DRAW_REPAIR_INVALID',
            'Для восстановления нужна полная копия этой тетради с подходящей историей.'
        );
        $zip = new ZipArchive();
        if ($zip->open(stream_get_meta_data($file)['uri'], ZipArchive::RDONLY | ZipArchive::CHECKCONS) !== true) {
            throw $invalid();
        }
        try {
            $manifest = $zip->statName('notebook.json');
            $limit = ini_parse_quantity((string) ini_get('memory_limit'));
            $max = $limit > 0 ? min(32 * 1024 * 1024, intdiv($limit, 12)) : 32 * 1024 * 1024;
            if (!$manifest || $manifest['size'] < 2 || $manifest['size'] > $max) {
                throw $invalid();
            }
            $json = $zip->getFromName('notebook.json');
            if ($json === false || hash('crc32b', $json) !== sprintf('%08x', $manifest['crc'])) {
                throw $invalid();
            }
            $data = json_decode($json, true, 80);
            unset($json);
            $book = $data['book'] ?? [];
            $journal = $data['journal'] ?? null;
            $pages = $data['pages'] ?? null;
            $assets = $data['attachments'] ?? null;
            $objects = $data['objects'] ?? null;
            if (
                ($data['format'] ?? null) !== 'draw'
                || ($data['version'] ?? null) !== 1
                || ($book['id'] ?? null) !== $id
                || !is_array($journal)
                || !array_is_list($journal)
                || !is_array($pages)
                || !$pages
                || !is_array($assets)
                || !is_array($objects)
                || !is_int($book['revision'] ?? null)
                || !is_array($book['pageIds'] ?? null)
                || !is_string($book['title'] ?? null)
                || !$allowDeleted && !empty($book['deleted'])
            ) {
                throw $invalid();
            }
            $uuid = static fn($value): bool => is_string($value) && ArchiveFiles::validOwner($value);
            $assetIds = [];
            foreach ($assets as $asset) {
                $key = $asset['id'] ?? null;
                if (!$uuid($key) || isset($assetIds[$key])) {
                    throw $invalid();
                }
                $entry = $zip->statName('assets/' . $key);
                if (!$entry || $entry['size'] < 1 || $entry['size'] !== ($asset['size'] ?? null)) {
                    throw $invalid();
                }
                $stream = $zip->getStream('assets/' . $key);
                if (!$stream) {
                    throw $invalid();
                }
                try {
                    $crc = hash_init('crc32b');
                    $prefix = fread($stream, min(1024, $entry['size']));
                    if (
                        $prefix === false
                        || $prefix === ''
                        || !self::validAttachmentHeader($asset['type'] ?? null, $prefix)
                    ) {
                        throw $invalid();
                    }
                    hash_update($crc, $prefix);
                    if (
                        strlen($prefix) + @hash_update_stream($crc, $stream) !== $entry['size']
                        || hash_final($crc) !== sprintf('%08x', $entry['crc'])
                    ) {
                        throw $invalid();
                    }
                } finally {
                    fclose($stream);
                }
                $assetIds[$key] = true;
            }
            if (
                $zip->numFiles !== count($assets) + 1 + (int) ($zip->statName('assets/') !== false)
                || isset($book['cover']) && (!is_string($book['cover']) || !isset($assetIds[$book['cover']]))
            ) {
                throw $invalid();
            }
            $pageIds = [];
            $hasPdf = false;
            foreach ($pages as $page) {
                $key = $page['id'] ?? null;
                if (
                    !$uuid($key)
                    || isset($pageIds[$key])
                    || ($page['bookId'] ?? null) !== $id
                    || !is_numeric($page['width'] ?? null)
                    || !is_numeric($page['height'] ?? null)
                    || $page['width'] <= 0
                    || $page['height'] <= 0
                ) {
                    throw $invalid();
                }
                if (!empty($page['pdf'])) {
                    $attachment = $page['pdf']['attachment'] ?? null;
                    if (
                        !$uuid($attachment)
                        || !isset($assetIds[$attachment])
                        || !is_int($page['pdf']['index'] ?? null)
                        || $page['pdf']['index'] < 0
                    ) {
                        throw $invalid();
                    }
                    $hasPdf = true;
                }
                $pageIds[$key] = true;
            }
            if (count($pageIds) !== count($book['pageIds'])) {
                throw $invalid();
            }
            foreach ($book['pageIds'] as $key) {
                if (!$uuid($key) || !isset($pageIds[$key])) {
                    throw $invalid();
                }
            }
            if (count(array_unique($book['pageIds'])) !== count($pageIds)) {
                throw $invalid();
            }
            $objectIds = [];
            foreach ($objects as $object) {
                $key = $object['id'] ?? null;
                if (
                    !$uuid($key)
                    || isset($objectIds[$key])
                    || ($object['bookId'] ?? null) !== $id
                    || !$uuid($object['pageId'] ?? null)
                    || !isset($pageIds[$object['pageId']])
                ) {
                    throw $invalid();
                }
                foreach (['attachment', 'fontAttachment'] as $field) {
                    if (
                        isset($object[$field])
                        && (!$uuid($object[$field]) || !isset($assetIds[$object[$field]]))
                    ) {
                        throw $invalid();
                    }
                }
                $objectIds[$key] = true;
            }
            $last = null;
            $ancestor = false;
            $seen = [];
            foreach ($journal as $entry) {
                $key = $entry['id'] ?? null;
                $revision = $entry['revision'] ?? null;
                if (
                    !$uuid($key)
                    || isset($seen[$key])
                    || ($entry['bookId'] ?? null) !== $id
                    || !is_int($revision)
                    || $revision < 0
                    || $last !== null && $revision <= $last
                    || $ancestor && $revision !== $last + 1 && ($entry['checkpoint'] ?? false) !== true
                    || !is_array($entry['changes'] ?? null)
                ) {
                    throw $invalid();
                }
                $last = $revision;
                $seen[$key] = true;
                if ($key === $expected) {
                    $ancestor = true;
                }
            }
            $head = $journal ? $journal[array_key_last($journal)]['id'] : $id;
            if (
                $head !== $stamp
                || $last !== null && $last !== $book['revision']
                || $stamp !== $expected && !$ancestor
                || !$allowEmpty && !$journal && !$objects && !$hasPdf
            ) {
                throw $invalid();
            }
            return $book;
        } finally {
            $zip->close();
        }
    }
    private static function validAttachmentHeader(mixed $type, string $prefix): bool
    {
        return match ($type) {
            'application/pdf' => preg_match('/%PDF-\d\.\d/', $prefix) === 1,
            'image/png' => str_starts_with($prefix, "\x89PNG\r\n\x1a\n"),
            'image/jpeg' => str_starts_with($prefix, "\xff\xd8\xff"),
            'image/gif' => str_starts_with($prefix, 'GIF87a') || str_starts_with($prefix, 'GIF89a'),
            'image/webp' => str_starts_with($prefix, 'RIFF') && substr($prefix, 8, 4) === 'WEBP',
            'image/avif' => substr($prefix, 4, 4) === 'ftyp' && (str_contains($prefix, 'avif') || str_contains($prefix, 'avis')),
            default => is_string($type) && (str_starts_with($type, 'font/') || $type === 'application/vnd.studpulse.draw.glyphs+json'),
        };
    }
    public static function download($file): never
    {
        header('Cache-Control: private, no-store');
        header('Content-Type: application/zip');
        header('Content-Disposition: attachment; filename="notebook.draw"');
        header('Content-Length: ' . fstat($file)['size']);
        rewind($file);
        fpassthru($file);
        fclose($file);
        exit;
    }
}
