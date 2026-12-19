<?php
declare(strict_types=1);
namespace StudPulse\Draw;
use StudPulse\Http\ApiError;
/**
 * Связывает загруженный PDF с конкретным .draw и проверяет его перед отправкой в Google Drive.
 */
final class BackupPdf
{
    public static function present(string $owner, array $book, ?array &$index = null): bool
    {
        $index ??= ArchiveUploads::pdfIndex($owner);
        return empty($book['archive_cleared_at'])
            && !empty($book['sha256'])
            && ArchiveUploads::readyPdf($owner, $book['id'], $book['stamp'], $book['sha256'], verifiedOnly: true, candidates: $index[$book['id']] ?? []) !== null;
    }
    /**
     * Возвращает заблокированный поток, идентификатор загрузки и проверенный SHA-256.
     * Храним один временный файл до подтверждения Google. Повторы снова сверяют все байты.
     *
     * @return array{file: resource, upload: string, sha256: string}|null
     */
    public static function prepare(string $owner, array $book, $archive): ?array
    {
        $id = $book['id'];
        $stamp = $book['stamp'];
        $archiveSha = $book['sha256'];
        $upload = ArchiveUploads::readyPdf($owner, $id, $stamp, $archiveSha);
        if ($upload === null) {
            return null;
        }
        try {
            $file = ArchiveUploads::open($owner, $id, $upload, $stamp, $archiveSha, 'pdf', $sha256);
        } catch (ApiError $error) {
            if (in_array($error->errorCode, ['DRAW_UPLOAD_MISSING', 'DRAW_UPLOAD_EXPIRED', 'DRAW_UPLOAD_INCOMPLETE', 'DRAW_UPLOAD_HASH'], true)) {
                return null;
            }
            throw $error;
        }
        $invalid = false;
        try {
            if (
                ArchiveUploads::readyPdf($owner, $id, $stamp, $archiveSha, $upload, verifiedOnly: true) === null
                && !BackupPdfStructure::matches($file, self::pageDimensions($archive, $book), $stamp, $archiveSha)
            ) {
                $invalid = true;
                throw new ApiError(422, 'DRAW_PDF_INVALID', 'Структура PDF повреждена или не совпадает с текущим архивом. Сформируйте PDF заново.');
            }
            ArchiveUploads::markPdfVerified($owner, $upload, $sha256);
            return ['file' => $file, 'upload' => $upload, 'sha256' => $sha256];
        } catch (\Throwable $error) {
            fclose($file);
            if ($invalid) {
                ArchiveUploads::finish($owner, $upload, $id, $stamp, $archiveSha, 'pdf');
            }
            throw $error;
        }
    }
    private static function pageDimensions($archive, array $book): array
    {
        $manifest = Archives::backupManifest($archive, $book);
        $ids = $manifest['book']['pageIds'];
        $error = new ApiError(409, 'DRAW_ARCHIVE_MISSING', 'Не удалось прочитать страницы подтверждённого архива Draw.');
        $pages = array_column($manifest['pages'] ?? [], null, 'id');
        $dimensions = [];
        foreach ($ids as $id) {
            $page = $pages[$id] ?? null;
            if (!$page || !is_numeric($page['width'] ?? null) || !is_numeric($page['height'] ?? null)) {
                throw $error;
            }
            $dimensions[] = [(float) $page['width'], (float) $page['height']];
        }
        return $dimensions;
    }
    public static function discardConfirmed(string $owner, array $book, ?string $upload): void
    {
        $upload ??= ArchiveUploads::readyPdf($owner, $book['id'], $book['stamp'], $book['sha256'], verifiedOnly: true);
        if ($upload !== null) {
            ArchiveUploads::finish($owner, $upload, $book['id'], $book['stamp'], $book['sha256'], 'pdf');
        }
        // До перехода на проверку временных загрузок планировщик сохранял отдельный файл рядом с .draw.
        $directory = ArchiveFiles::directory($owner);
        if ($directory !== null && ArchiveFiles::validKey($book['archive_key'] ?? '')) {
            $legacy = $directory . DIRECTORY_SEPARATOR . $book['archive_key'] . '.pdf';
            if (!is_link($legacy) && is_file($legacy)) {
                @unlink($legacy);
            }
        }
    }
    public static function runtime(): array
    {
        return [
            'sapi' => PHP_SAPI,
            'validator' => 'draw-classic-xref',
            'ready' => PHP_INT_SIZE >= 8 && class_exists(\ZipArchive::class),
        ];
    }
}
