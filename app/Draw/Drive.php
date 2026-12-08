<?php

declare(strict_types=1);

namespace StudPulse\Draw;

use StudPulse\Http\ApiError;

/**
 * Публикует и восстанавливает версии Draw в Google Drive, используя записи о принадлежности и версии
 * удалённых файлов.
 */
final class Drive
{
    private const API = 'https://www.googleapis.com/drive/v3/';
    private const UPLOAD = 'https://www.googleapis.com/upload/drive/v3/';
    private const FIELDS = 'id,name,mimeType,version,parents,appProperties,trashed,explicitlyTrashed,sha256Checksum,md5Checksum,size';
    private const FOLDER = 'application/vnd.google-apps.folder';
    private array $folders = [];

    public function __construct(
        private readonly string $access,
        private readonly Registry $database,
        private readonly string $account,
        private readonly string $parent,
    ) {
    }

    private function request(
        string $method,
        string $path,
        array $query = [],
        array $headers = [],
        mixed $body = null,
        bool $download = false,
        bool $upload = false,
        bool $responseHeaders = false,
    ): mixed {
        $url = ($upload ? self::UPLOAD : self::API) . $path . ($query ? '?' . http_build_query($query, '', '&', PHP_QUERY_RFC3986) : '');

        return GoogleHttp::call($method, $url, [...$headers, $this->access], $body, $download, $responseHeaders);
    }

    private static function property(string $key, string $value): string
    {
        return "appProperties has { key='" . $key . "' and value='" . str_replace(["\\", "'"], ["\\\\", "\\'"], $value) . "' }";
    }

    private function files(string $query, bool $withTrash = false): \Generator
    {
        $params = [
            'q' => $withTrash ? $query : 'trashed = false and (' . $query . ')',
            'spaces' => 'drive',
            'fields' => 'nextPageToken,files(' . self::FIELDS . ')',
            'pageSize' => 1000,
            'orderBy' => 'createdTime',
        ];
        do {
            $page = $this->request('GET', 'files', $params);
            yield from $page['files'] ?? [];
            $params['pageToken'] = $page['nextPageToken'] ?? null;
        } while ($params['pageToken']);
    }

    private function owned(array $file, string $key): bool
    {
        $properties = $file['appProperties'] ?? [];

        return ($properties['drawKey'] ?? null) === $key && ($properties['spDrawOwner'] ?? null) === $this->account;
    }

    private function find(string $key, ?string $parent = null): ?array
    {
        $known = $this->database->driveId($this->account, $key);
        if ($known) {
            try {
                $reply = $this->request(
                    'GET',
                    'files/' . rawurlencode($known['file_id']),
                    ['fields' => self::FIELDS],
                    responseHeaders: true
                );
                if (!$known['confirmed']) {
                    // Выданный идентификатор уже занят, даже если объект находится вне нужной папки.
                    $this->database->saveDriveId($this->account, $key, $known['file_id'], true);
                }
                if ($this->owned($reply['data'], $key) && self::inParent($reply['data'], $parent)) {
                    return $reply['data'] + ['_etag' => $reply['headers']['etag'] ?? ''];
                }
            } catch (ApiError $error) {
                if ($error->status !== 404) {
                    throw $error;
                }
            }
        }
        foreach (
            $this->files(
                self::property('drawKey', $key) . ' and ' . self::property('spDrawOwner', $this->account),
                true
            ) as $file
        ) {
            if (!$this->owned($file, $key) || !self::inParent($file, $parent)) {
                continue;
            }
            if ($parent !== null || !$known || $known['confirmed']) {
                $this->database->saveDriveId($this->account, $key, $file['id'], true);
            }
            return $file;
        }

        return null;
    }

    private function reserve(string $key): string
    {
        $known = $this->database->driveId($this->account, $key);
        if ($known && !$known['confirmed']) {
            return $known['file_id'];
        }

        $id = $this->request('GET', 'files/generateIds', ['count' => 1, 'space' => 'drive'])['ids'][0] ?? null;
        if (!$id) {
            throw new ApiError(502, 'DRAW_DRIVE_ID', 'Google Drive не выделил идентификатор файла.');
        }

        $this->database->saveDriveId($this->account, $key, $id, false);

        return $id;
    }


    public function index(): array
    {
        $files = $folders = [];
        $registered = $this->database->backups($this->account);
        $kinds = array_map(static fn(string $kind): string => self::property('drawKind', $kind), ['archive', 'pdf', 'history']);
        $query = self::property('spDrawOwner', $this->account)
            . " and (mimeType='" . self::FOLDER . "' or " . implode(' or ', $kinds) . ')';
        foreach ($this->files($query, true) as $file) {
            if (($file['appProperties']['spDrawOwner'] ?? null) !== $this->account) {
                continue;
            }
            if ($file['mimeType'] === self::FOLDER) {
                $folders[$file['id']] = $file;
            } else {
                $files[] = $file;
            }
        }

        $copies = [];
        foreach ($files as $file) {
            $properties = $file['appProperties'] ?? [];
            $book = $properties['drawBook'] ?? '';
            $kind = $properties['drawKind'] ?? '';
            if (!ArchiveFiles::validOwner($book) || !in_array($kind, ['archive', 'pdf', 'history'], true)
                || !$this->owned($file, $kind . ':' . $book)) {
                continue;
            }
            $parent = $file['parents'][0] ?? '';
            $canonical = $this->inNotebookFolder($parent, $book, $folders) && self::inParent($file, $parent);
            $bucket = $canonical ? $parent : '';
            $receipt = $registered[$book] ?? [];
            $previous = $copies[$book][$bucket][$kind] ?? null;
            $preferred = $kind === 'archive'
                ? ($receipt['archive_id'] ?? null) === $file['id']
                : ($receipt[$kind . '_version'] ?? null) === (string) $file['version'];
            if ($previous === null || $preferred && ($kind === 'archive' || empty($file['trashed']))) {
                $copies[$book][$bucket][$kind] = $file;
            }
        }

        $items = [];
        foreach ($copies as $book => $paths) {
            $receipt = $registered[$book] ?? [];
            $path = isset($paths[$receipt['history_parent'] ?? '']['archive']) ? $receipt['history_parent'] ?? '' : '';
            if ($path === '') {
                foreach ($paths as $parent => $set) {
                    if ($parent !== '' && isset($set['archive'])) {
                        $path = $parent;
                        break;
                    }
                }
            }
            $selected = $paths[$path] ?? [];
            $archive = $selected['archive'] ?? null;
            if (!$archive) {
                continue;
            }
            $stamp = $archive['appProperties']['drawStamp'] ?? null;
            $archiveSha = $archive['sha256Checksum'] ?? null;
            $backup = $receipt['backup_stamp'] ?? null;
            $pdf = $selected['pdf'] ?? null;
            $history = $selected['history'] ?? null;
            $pdfConfirmed = $pdf && isset($receipt['pdf_version']) && $stamp === $backup
                && self::matchesPdf($pdf, $backup, $receipt['pdf_version'], $archiveSha);
            $items[] = [
                'id' => $book,
                'fileId' => $archive['id'],
                'version' => (string) $archive['version'],
                'stamp' => $stamp,
                'registeredVersion' => ($receipt['archive_id'] ?? null) === $archive['id'] ? $receipt['archive_version'] : null,
                'backupStamp' => $backup,
                'archiveInPlace' => $path !== '',
                'pdfConfirmed' => (bool) $pdfConfirmed,
                'historyConfirmed' => $path !== '' && $pdfConfirmed && $history && $stamp !== null
                    && ($receipt['history_stamp'] ?? null) === $stamp
                    && ($receipt['history_parent'] ?? null) === $path
                    && ($receipt['history_version'] ?? null) === (string) $history['version']
                    && empty($history['trashed']) && ($history['appProperties']['drawStamp'] ?? null) === $stamp
                    && ($archiveSha === null || ($history['appProperties']['drawArchiveSha'] ?? null) === $archiveSha),
                'sha256' => $archiveSha,
                'trashed' => (bool) ($archive['trashed'] ?? false),
                'pending' => str_ends_with($archive['name'], '.pending'),
            ];
        }

        return ['items' => $items];
    }

    private function inNotebookFolder(string $parent, string $book, array $folders): bool
    {
        $notebook = $folders[$parent] ?? [];
        $subjectId = $notebook['parents'][0] ?? '';
        $subject = $folders[$subjectId] ?? [];
        $drawId = $subject['parents'][0] ?? '';
        $draw = $folders[$drawId] ?? [];

        return $this->owned($notebook, 'book:' . $book) && self::inParent($notebook, $subjectId)
            && str_starts_with($subject['appProperties']['drawKey'] ?? '', 'subject:')
            && self::inParent($subject, $drawId) && $this->owned($draw, 'folder:root')
            && self::inParent($draw, $this->parent) && ($draw['name'] ?? null) === 'Draw'
            && empty($notebook['trashed']) && empty($subject['trashed']) && empty($draw['trashed']);
    }

    public function content(string $book, string $expected, string $fileId = '')
    {
        $key = 'archive:' . $book;
        $file = $fileId === '' ? $this->find($key) : $this->getById($fileId);
        if (!$file || !$this->owned($file, $key)) {
            throw new ApiError(404, 'DRAW_DRIVE_MISSING', 'Тетрадь на Google Drive недоступна.');
        }

        $this->checkVersion($file, $expected);
        $path = 'files/' . rawurlencode($file['id']);
        $body = $this->request('GET', $path, ['alt' => 'media'], download: true);

        try {
            if (
                !self::verified($file, $body)
                || (string) $this->request('GET', $path, ['fields' => 'version'])['version'] !== $expected
            ) {
                throw $this->conflict();
            }

            return $body;
        } catch (\Throwable $error) {
            fclose($body);
            throw $error;
        }
    }


    public function publishArchive(array $book, array $job, $archive): array
    {
        $parent = $this->parent($book);
        $key = 'archive:' . $book['id'];
        $existing = $this->find($key, $parent);
        $same = $existing && self::verified($existing, $archive, $book['sha256']);
        if (!$same && ($existing || $job['expected_version'] !== '')) {
            $this->checkVersion($existing ?? $this->find($key), $job['expected_version']);
        }
        $meta = $this->metadata($book, 'archive', 'Конспект.draw', 'application/zip');
        $job['upload_scope'] = 'archive:' . $parent;

        return $this->publish($meta, $parent, $existing, $archive, $same, $job, $book['sha256']);
    }

    public function publishPdf(array $book, array $archive, $pdf, array $job, string $digest): array
    {
        $parent = $this->parent($book);
        $job['upload_scope'] = 'pdf:' . $parent . ':' . $digest;
        $this->checkArchive($book, $archive, $parent);
        $existing = $this->find('pdf:' . $book['id'], $parent);
        $meta = $this->metadata($book, 'pdf', 'Конспект.pdf', 'application/pdf');
        $meta['appProperties']['drawArchiveSha'] = $book['sha256'];
        $meta['appProperties']['drawPdfSha'] = $digest;

        $result = $this->publish($meta, $parent, $existing, $pdf, $existing && self::verified($existing, $pdf, $digest), $job, $digest);
        $this->checkArchive($book, $archive, $parent);
        return $result;
    }

    public function publishHistory(array $book, array $archive, string $pdfVersion, string $markdown): array
    {
        $parent = $this->parent($book);
        $this->checkPair($book, $archive, $parent, $pdfVersion);
        $meta = $this->metadata($book, 'history', 'История изменений.md', 'text/markdown');
        $meta['appProperties']['drawArchiveSha'] = $book['sha256'];
        $existing = $this->find('history:' . $book['id'], $parent);
        $body = tmpfile();
        if (!$body) {
            throw new ApiError(507, 'DRAW_DRIVE_STORAGE', 'Не удалось подготовить файл истории Draw.');
        }
        try {
            if (fwrite($body, $markdown) !== strlen($markdown)) {
                throw new ApiError(507, 'DRAW_DRIVE_STORAGE', 'Не удалось записать файл истории Draw.');
            }
            $result = $this->publish($meta, $parent, $existing, $body, $existing && self::verified($existing, $body));
        } finally {
            fclose($body);
        }
        $this->checkPair($book, $archive, $parent, $pdfVersion);
        return $result;
    }

    /** Повторно проверяет родителей и обе копии перед фиксацией истории. */
    private function checkPair(array $book, array $archive, string $parent, string $pdfVersion): void
    {
        $this->folders = [];
        if ($this->parent($book) !== $parent || !$this->pdfMatches($book, $pdfVersion, $parent)) {
            throw new ApiError(502, 'DRAW_DRIVE_CONFIRM', 'Google Drive не подтвердил папку и PDF для истории Draw.');
        }
        $this->checkArchive($book, $archive, $parent);
    }

    private function checkArchive(array $book, array $expected, string $parent): void
    {
        $current = $this->getById($expected['id']);
        if (!self::inParent($current, $parent)) {
            throw new ApiError(502, 'DRAW_DRIVE_PATH', 'Родительская папка архива Draw изменилась.');
        }
        $this->checkVersion($current, (string) $expected['version']);
        if (
            !$this->owned($current, 'archive:' . $book['id'])
            || ($current['appProperties']['drawStamp'] ?? null) !== $book['stamp']
            || !empty($current['trashed'])
            || isset($current['sha256Checksum']) && !hash_equals($book['sha256'], $current['sha256Checksum'])
        ) {
            throw $this->conflict();
        }
    }

    public function pdfMatches(array $book, ?string $version, string $parent): bool
    {
        if ($version === null) {
            return false;
        }

        $file = $this->find('pdf:' . $book['id'], $parent);
        return $file && self::matchesPdf($file, $book['stamp'], $version, $book['sha256']);
    }

    private static function matchesPdf(array $file, ?string $stamp, string $version, ?string $archiveSha): bool
    {
        $properties = $file['appProperties'] ?? [];
        return $stamp !== null
            && empty($file['trashed'])
            && (string) ($file['version'] ?? '') === $version
            && ($properties['drawStamp'] ?? null) === $stamp
            // Подтверждённые старые копии не требуют переотправки только из-за новой метки.
            && (!isset($properties['drawArchiveSha'], $archiveSha) || $properties['drawArchiveSha'] === $archiveSha)
            && (!isset($properties['drawPdfSha'], $file['sha256Checksum']) || $properties['drawPdfSha'] === $file['sha256Checksum']);
    }

    public function trashCopies(string $book, string $expected): void
    {
        $archive = $this->find('archive:' . $book);
        if ($archive && !($archive['trashed'] ?? false)) {
            $this->checkVersion($archive, $expected);
            $this->patch($archive, ['trashed' => true]);
        }
        $pdf = $this->find('pdf:' . $book);
        if ($pdf && !($pdf['trashed'] ?? false)) {
            $this->patch($pdf, ['trashed' => true]);
        }

        // Только явное окончательное удаление тетради затрагивает её актуальные копии.
        $history = $this->find('history:' . $book);
        if ($history && empty($history['trashed'])) {
            $this->patch($history, ['trashed' => true]);
        }
    }

    private function metadata(array $book, string $kind, string $name, string $mime): array
    {
        return [
            'name' => $name,
            'mimeType' => $mime,
            'appProperties' => [
                'drawKey' => $kind . ':' . $book['id'],
                'spDrawOwner' => $this->account,
                'drawBook' => $book['id'],
                'drawKind' => $kind,
                'drawStamp' => $book['stamp'],
                'drawDeleted' => $book['deleted_at'] ? '1' : '0',
            ],
        ];
    }

    private function parent(array $book): string
    {

        try {
            $root = $this->folder('folder:root', 'Draw', $this->parent);
            $subject = $this->folder('subject:' . ($book['subject_id'] ?? 'none'), $book['subject'] ?? 'Без предмета', $root);
            return $this->folder('book:' . $book['id'], $book['title'], $subject);
        } catch (ApiError $error) {
            if (!in_array($error->status, [404, 409, 410, 412], true)) {
                throw $error;
            }
            throw new ApiError(502, 'DRAW_DRIVE_PATH', 'Не удалось подтвердить папку тетради на Google Drive.');
        }
    }

    private function folder(string $key, string $name, string $parent): string
    {
        if (isset($this->folders[$key])) {
            return $this->folders[$key];
        }

        $found = $this->find($key, $parent);
        if ($found) {
            if ($found['mimeType'] !== self::FOLDER) {
                throw $this->conflict();
            }


            if ($found['name'] !== $name || ($found['explicitlyTrashed'] ?? false)) {
                $found = $this->patch($found, ['name' => $name, 'trashed' => false]);
            }
            $this->confirmFolder($found, $key, $name, $parent);
            return $this->folders[$key] = $found['id'];
        }
        $id = $this->reserve($key);
        $made = $this->request(
            'POST',
            'files',
            ['fields' => self::FIELDS],
            ['Content-Type: application/json'],
            json_encode(
                [
                    'id' => $id,
                    'name' => $name,
                    'mimeType' => self::FOLDER,
                    'parents' => [$parent],
                    'appProperties' => ['drawKey' => $key, 'spDrawOwner' => $this->account],
                ],
                JSON_THROW_ON_ERROR | JSON_UNESCAPED_UNICODE
            )
        );

        if (($made['id'] ?? null) !== $id) {
            throw new ApiError(502, 'DRAW_DRIVE_ID', 'Google Drive не подтвердил папку Draw.');
        }
        $this->confirmFolder($made, $key, $name, $parent);

        $this->database->saveDriveId($this->account, $key, $id, true);

        return $this->folders[$key] = $id;
    }

    private function confirmFolder(array $folder, string $key, string $name, string $parent): void
    {
        if (!$this->owned($folder, $key) || !self::inParent($folder, $parent) || !empty($folder['trashed'])
            || ($folder['mimeType'] ?? null) !== self::FOLDER || ($folder['name'] ?? null) !== $name) {
            throw new ApiError(502, 'DRAW_DRIVE_PATH', 'Не удалось подтвердить папку тетради на Google Drive.');
        }
    }

    private function publish(array $meta, string $parent, ?array $existing, $body, bool $same, ?array $job = null, ?string $digest = null): array
    {
        $key = $meta['appProperties']['drawKey'];
        if ($same && $existing['mimeType'] === $meta['mimeType']) {
            $changed = array_diff_assoc($meta['appProperties'], $existing['appProperties']);
            $result = $changed || $existing['name'] !== $meta['name'] || ($existing['trashed'] ?? false) ? $this->patch(
                $existing,
                [
                    'name' => $meta['name'],
                    'appProperties' => $meta['appProperties'],
                    'trashed' => false,
                ]
            ) : $existing;
        } else {
            if (!$existing) {
                $meta['id'] = $this->reserve($key);
                $meta['parents'] = [$parent];
            } elseif ($existing['trashed'] ?? false) {
                $meta['trashed'] = false;
            }
            $result = $this->upload($meta, $existing, $body, $job);
        }
        if (
            ($result['id'] ?? null) !== ($existing['id'] ?? $meta['id'])
            || !$this->owned($result, $key) || !self::inParent($result, $parent) || !empty($result['trashed'])
            || array_diff_assoc($meta['appProperties'], $result['appProperties'] ?? [])
            || ($result['name'] ?? null) !== $meta['name']
            || ($result['mimeType'] ?? null) !== $meta['mimeType']
            || empty($result['version'])
            || !self::verified($result, $body, $digest)
        ) {
            throw new ApiError(
                502,
                'DRAW_DRIVE_CONFIRM',
                'Google Drive не подтвердил размер и контрольную сумму файла.'
            );
        }

        $this->database->saveDriveId($this->account, $key, $result['id'], true);

        return $result;
    }

    private function upload(array $meta, ?array $existing, $file, ?array $job): array
    {
        $query = ['fields' => self::FIELDS];
        $method = $existing ? 'PATCH' : 'POST';
        $path = $existing ? 'files/' . rawurlencode($existing['id']) : 'files';
        $etag = $this->etag($existing);
        $size = fstat($file)['size'];
        $mime = $meta['mimeType'];
        if ($size > 5 * 1024 * 1024) {
            return $this->resumable($method, $path, $meta, $query, $etag, $file, $size, $job, $existing);
        }

        $boundary = 'draw_' . bin2hex(random_bytes(20));
        $body = tmpfile();
        if (!$body) {
            throw new ApiError(507, 'DRAW_DRIVE_STORAGE', 'Не удалось подготовить временную отправку Draw.');
        }

        try {
            fwrite($body, "--$boundary\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n");
            fwrite($body, json_encode($meta, JSON_THROW_ON_ERROR | JSON_UNESCAPED_UNICODE));
            fwrite($body, "\r\n--$boundary\r\nContent-Type: $mime\r\n\r\n");
            rewind($file);
            if (stream_copy_to_stream($file, $body) !== $size) {
                throw new ApiError(503, 'DRAW_DRIVE_READ', 'Не удалось прочитать файл Draw.');
            }

            fwrite($body, "\r\n--$boundary--\r\n");
            if ($existing) {
                $this->checkVersion($this->getById($existing['id']), (string) $existing['version']);
            }
            return $this->request(
                $method,
                $path,
                $query + ['uploadType' => 'multipart'],
                ['Content-Type: multipart/related; boundary=' . $boundary, 'Expect:', ...$etag],
                $body,
                upload: true
            );
        } finally {
            fclose($body);
        }
    }

    private function resumable(
        string $method,
        string $path,
        array $meta,
        array $query,
        array $etag,
        $file,
        int $size,
        ?array $job,
        ?array $existing,
    ): array {
        $valid = static fn(string $url): bool => (bool) preg_match(
            '~^https://www\.googleapis\.com/upload/drive/v3/files(?:/[A-Za-z0-9_-]+)?\?[^\s]+$~D',
            $url
        );
        $headers = ['Content-Type: ' . $meta['mimeType'], 'Expect:', $this->access];
        $probe = static fn(string $url): array => GoogleHttp::call(
            'PUT',
            $url,
            [...$headers, 'Content-Length: 0', 'Content-Range: bytes */' . $size],
            '',
            responseHeaders: true
        );
        $offset = 0;
        $url = $job ? $this->database->uploadSession($job) ?? '' : '';
        if ($valid($url)) {
            try {
                $reply = $probe($url);
                if ($reply['status'] !== 308) {
                    return $reply['data'];
                }

                $offset = self::offset($reply);
            } catch (ApiError $error) {
                if (!in_array($error->status, [404, 410], true)) {
                    throw $error;
                }

                $url = '';
            }
        }
        if (!$valid($url)) {
            $session = $this->request(
                $method,
                $path,
                $query + ['uploadType' => 'resumable'],
                [
                    'Content-Type: application/json',
                    'X-Upload-Content-Type: ' . $meta['mimeType'],
                    'X-Upload-Content-Length: ' . $size,
                    ...$etag,
                ],
                json_encode($meta, JSON_THROW_ON_ERROR | JSON_UNESCAPED_UNICODE),
                upload: true,
                responseHeaders: true
            );
            $url = $session['headers']['location'] ?? '';
            if (!$valid($url)) {
                throw new ApiError(502, 'DRAW_DRIVE_SESSION', 'Google Drive не открыл возобновляемую загрузку.');
            }
            if ($job) {
                $this->database->saveUploadSession($job, $url);
            }
        }
        while ($offset < $size) {
            $length = min(4 * 1024 * 1024, $size - $offset);
            if (fseek($file, $offset) !== 0 || strlen($chunk = fread($file, $length) ?: '') !== $length) {
                throw new ApiError(503, 'DRAW_DRIVE_READ', 'Не удалось прочитать часть файла Draw.');
            }
            if ($existing && $offset + $length === $size) {
                $this->checkVersion($this->getById($existing['id']), (string) $existing['version']);
            }
            $reply = GoogleHttp::call(
                'PUT',
                $url,
                [
                    ...$headers,
                    'Content-Range: bytes ' . $offset . '-' . ($offset + $length - 1) . '/' . $size,
                ],
                $chunk,
                responseHeaders: true
            );
            if ($reply['status'] !== 308) {
                return $reply['data'];
            }

            $next = self::offset($reply);
            if ($next <= $offset || $next >= $size) {
                break;
            }
            $offset = $next;
        }
        throw new ApiError(502, 'DRAW_DRIVE_CONFIRM', 'Google Drive не подтвердил завершение загрузки.');
    }

    private static function offset(array $reply): int
    {
        return preg_match('/^bytes=0-(\d+)$/D', $reply['headers']['range'] ?? '', $match) ? (int) $match[1] + 1 : 0;
    }

    private function getById(string $id): array
    {
        try {
            return $this->request('GET', 'files/' . rawurlencode($id), ['fields' => self::FIELDS]);
        } catch (ApiError $error) {
            if ($error->status !== 404) {
                throw $error;
            }

            throw $this->conflict();
        }
    }

    private function checkVersion(?array $file, string $expected): void
    {
        if ((string) ($file['version'] ?? '') !== $expected) {
            throw $this->conflict();
        }
    }

    private function conflict(): ApiError
    {
        return new ApiError(
            409,
            'DRAW_DRIVE_VERSION',
            'Тетрадь на Google Drive изменилась. Синхронизируйте версии ещё раз.'
        );
    }


    private static function inParent(array $file, ?string $parent): bool
    {
        return $parent === null || ($file['parents'] ?? []) === [$parent];
    }

    private function patch(array $file, array $body, array $query = []): array
    {
        return $this->request(
            'PATCH',
            'files/' . rawurlencode($file['id']),
            ['fields' => self::FIELDS] + $query,
            ['Content-Type: application/json', ...$this->etag($file)],
            json_encode($body, JSON_THROW_ON_ERROR | JSON_UNESCAPED_UNICODE)
        );
    }

    private function etag(?array $file): array
    {
        $etag = $file['_etag'] ?? '';

        return preg_match('/^"[^"\x00-\x20\x7f]+"$/D', $etag) ? ['If-Match: ' . $etag] : [];
    }

    private static function verified(array $file, $body, ?string $sha256 = null): bool
    {
        $algorithm = isset($file['sha256Checksum']) ? 'sha256' : 'md5';
        $expected = $file['sha256Checksum'] ?? $file['md5Checksum'] ?? null;
        if (!is_string($expected) || (string) ($file['size'] ?? '') !== (string) fstat($body)['size']) {
            return false;
        }
        if ($algorithm === 'sha256' && $sha256 !== null) {
            return hash_equals($expected, $sha256);
        }

        rewind($body);
        $context = hash_init($algorithm);
        $read = hash_update_stream($context, $body);
        rewind($body);

        return $read === fstat($body)['size'] && hash_equals($expected, hash_final($context));
    }
}
