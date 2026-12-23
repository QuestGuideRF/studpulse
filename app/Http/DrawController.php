<?php
declare(strict_types=1);
namespace StudPulse\Http;
use StudPulse\Database\DB;
use StudPulse\Domain\Access;
use StudPulse\Draw\{ArchiveCleanup, ArchiveFiles, ArchiveUploads, Archives, BackupPdf, CloudJobs, Input};
use StudPulse\Security\Auth;
/**
 * Обслуживает каталог тетрадей Draw, загрузку и восстановление архивов и запросы резервирования.
 */
final class DrawController
{
    public static function records(string $user): array
    {
        $rows = DB::all(
            'SELECT ' . Archives::COLUMNS . ' FROM draw_notebooks WHERE user_id=? ORDER BY id',
            [$user]
        );
        $pdfIndex = null;
        foreach ($rows as &$row) {
            $row['purged'] = $row['archive_cleared_at'] !== null;
            $row['archive_state'] = $row['purged'] ? null : Archives::state($user, $row);
            $row['pdf_ready'] = $row['archive_state'] === 'available' && BackupPdf::present($user, $row, $pdfIndex);
            unset($row['archive_key'], $row['archive_cleared_at']);
        }
        return $rows;
    }
    private static function notModified(string $entity): bool
    {
        $etag = '"' . hash('sha256', $entity) . '"';
        header('ETag: ' . $etag);
        header('Cache-Control: private, no-store');
        foreach (explode(',', $_SERVER['HTTP_IF_NONE_MATCH'] ?? '') as $value) {
            if (in_array(trim($value), [$etag, 'W/' . $etag], true)) {
                http_response_code(304);
                return true;
            }
        }
        return false;
    }
    public function library(Auth $auth): array
    {
        $auth->browserOnly();
        $user = $auth->user['id'];
        $items = self::records($user);
        if (self::notModified($user . ':draw-books:' . json_encode($items, JSON_THROW_ON_ERROR))) {
            exit;
        }
        return ['items' => $items];
    }
    public function save(Auth $auth, Request $request, string $id): array
    {
        return $this->commitArchive($auth, $request, $id, false);
    }
    public function repair(Auth $auth, Request $request, string $id): array
    {
        return $this->commitArchive($auth, $request, $id, true);
    }
    /**
     * Сверяет текущую и ожидаемую серверные версии под блокировкой владельца. Повтор уже подтверждённой
     * версии возвращает её реквизиты, а новый архив применяется после проверки.
     */
    private function commitArchive(Auth $auth, Request $request, string $id, bool $repair): array
    {
        $auth->browserOnly();
        $user = $auth->user['id'];
        $params = $request->body;
        $stamp = Input::id('stamp', params: $params);
        $expected = Input::id('expected', true, $params);
        $upload = Input::id('upload', true, $params);
        $purged = Input::value('purged', 1, params: $params) === '1';
        if (Input::value('delta', 1, params: $params) === '1') {
            throw new ApiError(409, 'DRAW_FULL_ARCHIVE', 'Обновите страницу для отправки полной тетради.');
        }
        $file = null;
        try {
            Idempotency::requireActive($user);
            $previousVersion = Archives::lookup($user, $id);
            $replay = false;
            $previousStamp = $previousVersion['stamp'] ?? '';
            if (
                $previousStamp === $stamp
                && ($purged ? !empty($previousVersion['archive_cleared_at']) : empty($previousVersion['archive_cleared_at']) && Archives::state($user, $previousVersion, $repair) === 'available')
            ) {
                $replay = true;
            }
            if (!$replay && (!empty($previousVersion['archive_cleared_at']) || $previousStamp !== $expected)) {
                throw new ApiError(409, 'DRAW_VERSION', 'Тетрадь изменилась на другом устройстве.');
            }
            if (
                !$replay && $repair
                && (!$previousVersion || $purged || (string) $previousVersion['revision'] !== (string) ($params['revision'] ?? '') || Archives::state($user, $previousVersion, true) !== 'missing')
            ) {
                throw new ApiError(
                    409,
                    'DRAW_REPAIR_STATE',
                    'StudPulse не подтвердил потерю архива этой версии.'
                );
            }
            $reference = $manifest = $subject = $title = null;
            if (!$purged && !$replay) {
                $verifiedHash = null;
                $file = $upload !== ''
                    ? ArchiveUploads::open($user, $id, $upload, $stamp, $expected, verifiedHash: $verifiedHash)
                    : Input::file('application/zip');
                $manifest = Archives::recoveryManifest(
                    $file,
                    $id,
                    $stamp,
                    $repair ? $expected : $stamp,
                    allowEmpty: true,
                    allowDeleted: true
                );
                $title = $manifest['title'];
                $subject = $manifest['subjectId'] ?? null;
                if (
                    $title === ''
                    || mb_strlen($title) > 180
                    || $subject !== null && (!is_string($subject) || !ArchiveFiles::validOwner($subject))
                ) {
                    throw new ApiError(
                        422,
                        'DRAW_ARCHIVE_METADATA',
                        'Некорректное название или предмет тетради.'
                    );
                }
                if (
                    $repair
                    && $stamp === $expected
                    && ($title !== $previousVersion['title'] || $subject !== $previousVersion['subject_id'] || !empty($manifest['deleted']) !== !empty($previousVersion['deleted_at']))
                ) {
                    throw new ApiError(
                        422,
                        'DRAW_REPAIR_VERSION',
                        'Метаданные оригинала не совпадают с версией StudPulse.'
                    );
                }
                $reference = Archives::stage($user, $file, $previousVersion['archive_key'] ?? null, $verifiedHash);
            }
            // Файл уже проверен и размещён под уникальным ключом. При откате
            // ArchiveCleanup удалит только файлы, не имеющие ссылок в БД.
            $commitResult = DB::transaction(
                function () use ($auth, $user, $id, $stamp, $purged, $repair, $previousStamp, $previousVersion,
                    $reference, $manifest, $subject, $title, $replay): array {
                    Idempotency::requireActive($user, exclusive: true);
                    $current = Archives::lookup($user, $id, ' FOR UPDATE');
                    if ($current !== $previousVersion) {
                        throw new ApiError(409, 'DRAW_VERSION', 'Тетрадь изменилась во время проверки архива.');
                    }
                    if ($replay) {
                        return ['stamp' => $stamp, 'revision' => (int) $current['revision']] + ($repair ? ['repaired' => true] : []);
                    }
                    $revision = (int) ($previousVersion['revision'] ?? 0) + (int) ($previousStamp !== $stamp);
                    if ($purged) {
                        if (!$previousVersion || !$previousVersion['deleted_at']) {
                            throw new ApiError(409, 'DRAW_VERSION', 'Сначала переместите тетрадь в корзину.');
                        }
                        DB::run(
                            'UPDATE draw_notebooks SET stamp=?,revision=?,archive_cleared_at=UTC_TIMESTAMP(6),
                        updated_at=UTC_TIMESTAMP(6),file_key=NULL,file_sha256=NULL,file_bytes=NULL WHERE user_id=? AND id=?',
                            [$stamp, $revision, $user, $id]
                        );
                        if ($previousVersion['archive_key']) {
                            ArchiveCleanup::scheduleReplaced($user, $previousVersion['archive_key']);
                        }
                    } else {
                        if (
                            $subject !== null
                            && $subject !== ($previousVersion['subject_id'] ?? null)
                            && !DB::one(
                                "SELECT 1 FROM draw_catalog WHERE user_id=? AND kind='subject' AND id=?",
                                [$user, $subject]
                            )
                        ) {
                            Access::subject($auth, $subject);
                        }
                        DB::run(
                            'INSERT INTO draw_notebooks(user_id,id,stamp,title,subject_id,revision,deleted_at,
                            file_key,file_sha256,file_bytes)
                        VALUES(?,?,?,?,?,?,IF(?,UTC_TIMESTAMP(6),NULL),UNHEX(?),UNHEX(?),?) AS incoming
                        ON DUPLICATE KEY UPDATE stamp=incoming.stamp,title=incoming.title,subject_id=incoming.subject_id,
                            file_key=incoming.file_key,file_sha256=incoming.file_sha256,file_bytes=incoming.file_bytes,
                            revision=incoming.revision,deleted_at=IF(incoming.deleted_at IS NULL,NULL,COALESCE(draw_notebooks.deleted_at,incoming.deleted_at)),
                            updated_at=UTC_TIMESTAMP(6)',
                            [
                                $user,
                                $id,
                                $stamp,
                                $title,
                                $subject,
                                $revision,
                                (int) !empty($manifest['deleted']),
                                $reference['key'],
                                $reference['sha256'],
                                $reference['bytes'],
                            ]
                        );
                    }
                    return ['stamp' => $stamp, 'revision' => $revision] + ($repair ? ['repaired' => true] : []);
                }
            );
        } finally {
            if (is_resource($file)) {
                fclose($file);
            }
        }
        if ($upload !== '') {
            ArchiveUploads::finish($user, $upload, $id, $stamp, $expected);
        }
        ArchiveUploads::discardObsolete($user, $id, $stamp, $previousStamp);
        return $commitResult;
    }
    /**
     * Проверяет принадлежность версии и назначение загрузки до открытия временного файла. PDF
     * привязывается к контрольной сумме сохранённого `.draw`.
     */
    public function beginUpload(Auth $auth, Request $request, string $id): array
    {
        $auth->browserOnly();
        $params = $request->body;
        $user = $auth->user['id'];
        $stamp = Input::id('stamp', params: $params);
        $purpose = $params['purpose'] ?? 'server';
        $expected = $purpose === 'pdf' ? Input::value('expected', 64, params: $params) : Input::id('expected', true, $params);
        $bytes = $params['size'] ?? null;
        if (!is_int($bytes) || $bytes < 1 || !in_array($purpose, ['server', 'pdf'], true)) {
            throw new ApiError(422, 'DRAW_UPLOAD_METADATA', 'Некорректные параметры загрузки Draw.');
        }
        $row = Archives::lookup($user, $id);
        $current = $row['stamp'] ?? '';
        $matches = $purpose === 'pdf' ? $current === $stamp && ($row['sha256'] ?? null) === $expected : $current === $expected || $current === $stamp;
        if (!empty($row['archive_cleared_at']) || !$matches) {
            throw new ApiError(409, 'DRAW_VERSION', 'Тетрадь изменилась на другом устройстве.');
        }
        return ArchiveUploads::begin(
            $user,
            $id,
            $stamp,
            $expected,
            $bytes,
            Input::value('sha256', 64, params: $params),
            $purpose
        ) + [
            'reuseBytes' => ArchiveUploads::REUSE_BYTES,
            'reuseRanges' => $purpose === 'server' && $expected !== '' && $current === $expected && !empty($row['archive_key']),
        ];
    }
    public function uploadChunk(Auth $auth, Request $request, string $id): array
    {
        $auth->browserOnly();
        return ArchiveUploads::append(
            $auth->user['id'],
            $id,
            $request->header('Content-Range'),
            $request->raw,
            $request->header('X-Chunk-SHA256'),
            $request->header('X-Draw-Source-Offset')
        );
    }
    public function savePdf(Auth $auth, Request $request, string $id): array
    {
        $auth->browserOnly();
        if (CloudJobs::account($auth->user['id']) === null) {
            throw new ApiError(403, 'DRAW_GOOGLE', 'Подключите Google Drive для резервного копирования.');
        }
        $stamp = Input::id('stamp', params: $request->body);
        $upload = Input::id('upload', true, $request->body);
        // Завершение загрузки подтверждает приём байтов. Структуру проверяет планировщик.
        return CloudJobs::stagePdf($auth->user['id'], $id, $stamp, $upload);
    }
    /**
     * Выдаёт архив владельцу. Проверочный запрос может получить состояние файла без скачивания всего
     * архива.
     */
    public function download(Auth $auth, string $id): mixed
    {
        $auth->browserOnly();
        $user = $auth->user['id'];
        $stamp = Input::id('stamp', true);
        $verify = ($_GET['verify'] ?? '') === '1';
        $result = DB::transaction(
            static function () use ($user, $id, $stamp, $verify): array {
                $row = Archives::lookup($user, $id, ' FOR SHARE');
                if (!$row || $row['archive_cleared_at'] !== null) {
                    throw new ApiError(404, 'DRAW_ARCHIVE_MISSING', 'Тетрадь недоступна.');
                }
                if ($stamp !== '' && $row['stamp'] !== $stamp) {
                    throw new ApiError(409, 'DRAW_VERSION', 'Версия тетради изменилась.');
                }
                if ($verify) {
                    return [
                        'stamp' => $row['stamp'],
                        'archiveState' => Archives::state($user, $row, true),
                    ];
                }
                return [
                    'file' => Archives::open($user, $row),
                    'identity' => $user . ':' . $id . ':' . $row['stamp'] . ':' . $row['sha256'],
                ];
            }
        );
        if ($verify) {
            return $result;
        }
        if (self::notModified($result['identity'])) {
            fclose($result['file']);
            exit;
        }
        Archives::download($result['file']);
    }
    public function status(Auth $auth): array
    {
        $auth->browserOnly();
        $user = $auth->user['id'];
        $account = CloudJobs::account($user);
        return [
            'connected' => $account !== null,
            'account' => $account === null ? null : CloudJobs::owner($user, $account),
        ];
    }
    public function driveIndex(Auth $auth): array
    {
        $auth->browserOnly();
        return $this->driveFor($auth)->index();
    }
    public function driveContent(Auth $auth): never
    {
        $auth->browserOnly();
        $file = Input::value('file', 160);
        if ($file !== '' && !preg_match('/^[A-Za-z0-9_-]+$/D', $file)) {
            throw new ApiError(400, 'invalid_parameter', 'Некорректный идентификатор файла Google Drive.');
        }
        Archives::download($this->driveFor($auth)->content(Input::id('book'), Input::value('version', 24), $file));
    }
    private function driveFor(Auth $auth): \StudPulse\Draw\Drive
    {
        $user = $auth->user['id'];
        $expected = Input::value('account', 64);
        $account = CloudJobs::account($user);
        if ($expected !== '' && (!$account || !hash_equals(CloudJobs::owner($user, $account), $expected))) {
            throw new ApiError(409, 'DRAW_GOOGLE', 'Подключение Google Drive изменилось. Повторите синхронизацию.');
        }
        return Idempotency::whileAccountActive($user, static fn(): \StudPulse\Draw\Drive => CloudJobs::drive($user, $account));
    }
    public function backupStatus(Auth $auth): array
    {
        $auth->browserOnly();
        return CloudJobs::status($auth->user['id']);
    }
    public function backup(Auth $auth, Request $request): array
    {
        $auth->browserOnly();
        return CloudJobs::queue($auth->user['id'], $request->body);
    }
    public function catalog(Auth $auth): array
    {
        $auth->browserOnly();
        $rows = DB::all('SELECT kind,id,stamp,data FROM draw_catalog WHERE user_id=?', [$auth->user['id']]);
        return [
            'items' => array_map(
                static function (array $row): array {
                    $row['data'] = json_decode($row['data'], true, 32, JSON_THROW_ON_ERROR);
                    return $row;
                },
                $rows
            ),
        ];
    }
    public function saveCatalog(Auth $auth, Request $request, string $id): array
    {
        $auth->browserOnly();
        $params = $request->body;
        if (
            isset($params['profile'])
            && is_string($params['profile'])
            && strlen($params['profile']) <= 2_097_152
        ) {
            try {
                $params['data'] = json_decode($params['profile'], true, 24, JSON_THROW_ON_ERROR);
            } catch (\JsonException) {
                throw new ApiError(422, 'DRAW_CATALOG', 'Образцы почерка повреждены.');
            }
        }
        $stamp = Input::id('stamp', false, $params);
        $expected = Input::id('expected', true, $params);
        $kind = $params['kind'] ?? null;
        $data = $params['data'] ?? null;
        $invalid = static fn() => new ApiError(422, 'DRAW_CATALOG', 'Некорректные данные каталога Draw.');
        if (
            !is_array($data)
            || !is_string($data['title'] ?? null)
            || !trim($data['title'])
            || mb_strlen($data['title']) > 120
        ) {
            throw $invalid();
        }
        if ($kind === 'subject') {
            if (!is_string($data['color'] ?? null) || !preg_match('/^#[0-9a-f]{6}$/iD', $data['color'])) {
                throw $invalid();
            }
            $data = [
                'title' => trim($data['title']),
                'color' => $data['color'],
                'deleted' => ($data['deleted'] ?? false) === true,
                'seeded' => ($data['seeded'] ?? false) === true,
            ];
        } elseif ($kind === 'handwriting' && $id === '00000000-0000-4000-8000-000000000001') {
            $glyphs = $data['glyphs'] ?? null;
            if (!is_array($glyphs) || count($glyphs) > 300) {
                throw $invalid();
            }
            foreach ($glyphs as $char => $glyph) {
                if (mb_strlen((string) $char) !== 1 || !is_array($glyph)) {
                    throw $invalid();
                }
                $variants = $glyph['variants'] ?? [];
                if (!is_array($variants) || !array_is_list($variants) || count($variants) > 6) {
                    throw $invalid();
                }
                foreach ([$glyph, ...$variants] as $sample) {
                    if (
                        !is_array($sample)
                        || !is_float($sample['advance'] ?? null) && !is_int($sample['advance'] ?? null)
                        || $sample['advance'] < .05
                        || $sample['advance'] > 4
                        || !is_array($sample['paths'] ?? null)
                        || !array_is_list($sample['paths'])
                        || count($sample['paths']) > 40
                    ) {
                        throw $invalid();
                    }
                    foreach ($sample['paths'] as $path) {
                        if (!is_array($path) || !array_is_list($path) || count($path) > 1500) {
                            throw $invalid();
                        }
                        foreach ($path as $point) {
                            if (!is_array($point) || !array_is_list($point) || count($point) !== 2) {
                                throw $invalid();
                            }
                            foreach ($point as $value) {
                                if (!is_float($value) && !is_int($value) || $value < -1 || $value > 4) {
                                    throw $invalid();
                                }
                            }
                        }
                    }
                }
            }
            $data = ['title' => trim($data['title']), 'glyphs' => (object) $glyphs];
        } else {
            throw $invalid();
        }
        $user = $auth->user['id'];
        return DB::transaction(
            static function () use ($user, $kind, $id, $expected, $stamp, $data): array {
                Idempotency::requireActive($user, exclusive: true);
                $old = DB::one(
                    'SELECT stamp FROM draw_catalog WHERE user_id=? AND kind=? AND id=? FOR UPDATE',
                    [$user, $kind, $id]
                );
                if (($old['stamp'] ?? '') === $stamp) {
                    return ['stamp' => $stamp];
                }
                if (($old['stamp'] ?? '') !== $expected) {
                    throw new ApiError(409, 'DRAW_CATALOG_VERSION', 'Каталог изменился на другом устройстве.');
                }
                DB::run(
                    'INSERT INTO draw_catalog(user_id,kind,id,stamp,data) VALUES(?,?,?,?,?) AS incoming ON DUPLICATE KEY UPDATE stamp=incoming.stamp,data=incoming.data',
                    [
                        $user,
                        $kind,
                        $id,
                        $stamp,
                        json_encode($data, JSON_THROW_ON_ERROR | JSON_UNESCAPED_UNICODE),
                    ]
                );
                return ['stamp' => $stamp];
            }
        );
    }
}
