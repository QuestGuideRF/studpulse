<?php
declare(strict_types=1);
namespace StudPulse\Domain;
use StudPulse\Config;
use StudPulse\Database\DB;
use StudPulse\Http\{ApiError, Request};
use StudPulse\Storage\UploadPart;
/**
 * Хранит вложения СтудМаркета за веб-корнем и ограничивает выдачу файлов по принадлежности объявлению или
 * заказу.
 */
final class MarketStorage
{
    private const IMAGE_TYPES = [
        'jpg' => IMAGETYPE_JPEG,
        'jpeg' => IMAGETYPE_JPEG,
        'png' => IMAGETYPE_PNG,
        'webp' => IMAGETYPE_WEBP,
    ];
    private const META = 'id,kind,original_name,mime_type,size_bytes,event_id';
    private static array $created = [];
    private static array $staged = [];
    public static function uploadDirectory(): string
    {
        return self::directory(true);
    }
    public static function filename(string $name): string
    {
        $name = mb_substr(basename(str_replace('\\', '/', $name)), 0, 240);
        return preg_replace('/[\x00-\x1F\x7F]/u', '_', $name) ?? '';
    }
    private static function directory(bool $create = false): ?string
    {
        $storage = Config::storage();
        $directory = $storage . '/market';
        if (is_link($directory)) {
            throw new ApiError(503, 'MARKET_STORAGE', 'Хранилище вложений недоступно.');
        }
        if ($create && !is_dir($directory) && !@mkdir($directory, 0700, true) && !is_dir($directory)) {
            throw new ApiError(503, 'MARKET_STORAGE', 'Не удалось открыть хранилище вложений.');
        }
        return is_dir($directory) ? $directory : null;
    }
    public static function listingFiles(string $id): array
    {
        return DB::all(
            'SELECT ' . self::META . ' FROM market_files WHERE listing_id=? ORDER BY created_at,id',
            [$id]
        );
    }
    public static function snapshotFiles(array $ids): array
    {
        if (!$ids) {
            return [];
        }
        $list = implode(',', array_fill(0, count($ids), '?'));
        return DB::all(
            'SELECT ' . self::META . " FROM market_files WHERE id IN ($list) ORDER BY created_at,id",
            $ids
        );
    }
    public static function orderFiles(array $order, string $user): array
    {
        $showSources = $order['accepted_at'] !== null || $order['customer_user_id'] === $user;
        if (!$showSources) {
            return [];
        }
        $snapshot = json_decode($order['source_files'], true, 8, JSON_THROW_ON_ERROR);
        return [
            ...self::snapshotFiles($snapshot),
            ...DB::all(
                'SELECT ' . self::META . ' FROM market_files WHERE order_id=? ORDER BY created_at,id',
                [$order['id']]
            ),
        ];
    }
    /**
     * Проверяет принадлежность и содержимое временных загрузок перед привязкой вложений к объявлению или
     * заказу. Незакоммиченные файлы убираются после завершения запроса.
     */
    public static function store(
        string $user,
        string $kind,
        ?string $listing = null,
        ?string $order = null,
        ?string $event = null,
        array $body = [],
    ): array {
        $bodyLimit = ini_parse_quantity((string) ini_get('post_max_size'));
        if ($bodyLimit > 0 && (int) ($_SERVER['CONTENT_LENGTH'] ?? 0) > $bodyLimit) {
            throw new ApiError(413, 'MARKET_FILE_SIZE', 'Запрос превышает лимит загрузки сервера.');
        }
        if (isset($_FILES['file'], $_FILES['files'])) {
            Market::invalid('Выберите один способ загрузки вложений.');
        }
        $uploads = Request::uploadedFiles();
        if (array_key_exists('uploadBatch', $body)) {
            if ($uploads) {
                Market::invalid('Выберите один способ загрузки вложений.');
            }
            $directory = self::uploadDirectory();
            $result = [];
            foreach (
                MarketUploads::ready($directory, $user, $body['uploadBatch'], $body['uploadCount'] ?? null) as [
                    $id,
                    $tmp,
                    $name,
                    $size,
                    $hash,
                ]
            ) {
                $mime = self::mime($tmp, strtolower(pathinfo($name, PATHINFO_EXTENSION)), $kind === 'sample');
                $path = $directory . '/' . $id;
                if (!@link($tmp, $path)) {
                    if (DB::one('SELECT id FROM market_files WHERE id=?', [$id])) {
                        Market::changed('Эти вложения уже отправлены.');
                    }
                    if (is_file($path)) {
                        throw new ApiError(
                            503,
                            'MARKET_UPLOAD_BUSY',
                            'Вложение обрабатывается. Повторяем подтверждение.'
                        );
                    }
                    throw new ApiError(507, 'MARKET_STORAGE', 'Не удалось сохранить вложение.');
                }
                self::track($id, $path);
                self::$staged[$id] = $tmp;
                if (!@chmod($path, 0600)) {
                    throw new ApiError(503, 'MARKET_STORAGE', 'Не удалось защитить вложение.');
                }
                $result[] = [$id, $user, $listing, $order, $event, $kind, $name, $mime, $size, $hash];
            }
            return self::record($result);
        }
        if (!$uploads) {
            return [];
        }
        $files = [];
        $total = 0;
        foreach ($uploads as $file) {
            $tmp = $file['tmp_name'] ?? null;
            if (in_array($file['error'] ?? null, [UPLOAD_ERR_INI_SIZE, UPLOAD_ERR_FORM_SIZE], true)) {
                throw new ApiError(413, 'MARKET_FILE_SIZE', 'Файл превышает лимит загрузки сервера.');
            }
            if (
                ($file['error'] ?? null) !== UPLOAD_ERR_OK
                || !is_string($tmp)
                || !is_uploaded_file($tmp)
                || !is_string($file['name'] ?? null)
            ) {
                Market::invalid('Один из файлов не удалось загрузить.');
            }
            $size = filesize($tmp);
            if ($size === false || $size < 1) {
                Market::invalid('Вложение пустое.');
            }
            $total += $size;
            $name = self::filename($file['name']);
            $type = self::mime($tmp, strtolower(pathinfo($name, PATHINFO_EXTENSION)), $kind === 'sample');
            $hash = Request::uploadHash($tmp);
            if (!$hash) {
                throw new ApiError(503, 'MARKET_STORAGE', 'Не удалось проверить вложение.');
            }
            $files[] = [
                $tmp,
                $name,
                $type,
                $size,
                $hash,
            ];
        }
        $directory = self::directory(true);
        if (!UploadPart::hasSpace($directory, $total, 134217728)) {
            throw new ApiError(507, 'MARKET_STORAGE', 'Недостаточно места для вложений.');
        }
        $result = [];
        foreach (
            $files as [
                $tmp,
                $name,
                $mime,
                $size,
                $hash,
            ]
        ) {
            $id = DB::id();
            $path = $directory . '/' . $id;
            if (file_exists($path) || !move_uploaded_file($tmp, $path)) {
                throw new ApiError(503, 'MARKET_STORAGE', 'Не удалось сохранить вложение.');
            }
            self::track($id, $path);
            if (
                !@chmod($path, 0600)
                || !MaterialStorage::matches($path, ['size_bytes' => $size, 'checksum_sha256' => $hash])
            ) {
                throw new ApiError(503, 'MARKET_STORAGE', 'Контрольная сумма сохранённого вложения не совпала.');
            }
            $result[] = [$id, $user, $listing, $order, $event, $kind, $name, $mime, $size, $hash];
        }
        return self::record($result);
    }
    private static function track(string $id, string $path): void
    {
        if (!self::$created) {
            register_shutdown_function(self::cleanUncommitted(...));
        }
        self::$created[$id] = $path;
    }
    private static function record(array $rows): array
    {
        DB::insertRows(
            'INSERT INTO market_files(id,owner_user_id,listing_id,order_id,event_id,kind,original_name,mime_type,size_bytes,checksum_sha256)',
            $rows
        );
        $result = [];
        foreach ($rows as [$id, , , , $event, $kind, $name, $mime, $size]) {
            $result[] = [
                'id' => $id, 'kind' => $kind, 'original_name' => $name,
                'mime_type' => $mime, 'size_bytes' => $size, 'event_id' => $event,
            ];
        }
        return $result;
    }
    /**
     * Определяет допустимый тип по расширению и содержимому. Для офисных документов дополнительно
     * проверяет ZIP-структуру и исключает встроенный VBA.
     */
    private static function mime(string $path, string $ext, bool $sample): string
    {
        if (isset(self::IMAGE_TYPES[$ext])) {
            $image = @getimagesize($path);
            if ($image && $image[2] === self::IMAGE_TYPES[$ext] && $image[0] * $image[1] <= 32000000) {
                return $image['mime'];
            }
        } elseif (!$sample) {
            $head = file_get_contents($path, false, null, 0, 4096);
            if ($head === false) {
                throw new ApiError(503, 'MARKET_STORAGE', 'Не удалось прочитать вложение.');
            }
            $type = (new \finfo(FILEINFO_MIME_TYPE))->file($path);
            if ($ext === 'pdf' && $type === 'application/pdf' && preg_match('/^%PDF-\d\.\d/', $head)) {
                return $type;
            }
            if ($ext === 'dwg' && preg_match('/^AC10(?:09|12|14|15|18|21|24|27|32)/D', $head)) {
                return 'application/octet-stream';
            }
            if (
                $ext === 'dxf'
                && (str_starts_with($head, "AutoCAD Binary DXF\r\n\x1a\0") || preg_match('/^\s*0\s+SECTION\s+2\s+(?:HEADER|ENTITIES|TABLES|BLOCKS)\b/is', $head))
            ) {
                return 'application/octet-stream';
            }
            if (in_array($ext, ['step', 'stp'], true) && str_starts_with(ltrim($head), 'ISO-10303-21;')) {
                return 'application/octet-stream';
            }
            $office = [
                'docx' => [
                    'word/document.xml',
                    'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
                ],
                'xlsx' => [
                    'xl/workbook.xml',
                    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
                ],
                'pptx' => [
                    'ppt/presentation.xml',
                    'application/vnd.openxmlformats-officedocument.presentationml.presentation',
                ],
            ];
            if (
                ($ext === 'zip' || isset($office[$ext]))
                && in_array(substr($head, 0, 4), ["PK\x03\x04", "PK\x05\x06"], true)
            ) {
                $zip = new \ZipArchive();
                if ($zip->open($path, \ZipArchive::RDONLY | \ZipArchive::CHECKCONS) === true) {
                    try {
                        if ($ext === 'zip') {
                            return 'application/zip';
                        }
                        if (
                            $zip->locateName('[Content_Types].xml') !== false
                            && $zip->locateName($office[$ext][0]) !== false
                            && $zip->locateName('vbaProject.bin', \ZipArchive::FL_NODIR | \ZipArchive::FL_NOCASE) === false
                        ) {
                            return $office[$ext][1];
                        }
                    } finally {
                        $zip->close();
                    }
                }
            }
        }
        Market::invalid($sample ? 'Примеры работ принимаются в JPG, PNG или WebP.' : 'Расширение или содержимое файла не поддерживается.');
    }
    /**
     * Владелец объявления и участники заказа получают разные права на исходные материалы. Открытый
     * просмотр в браузере разрешён только для поддерживаемых изображений.
     */
    public static function download(string $user, string $id, bool $preview): never
    {
        $file = DB::one(
            "SELECT f.* FROM market_files f WHERE f.id=? AND (
            (f.order_id IS NOT NULL AND EXISTS (SELECT 1 FROM market_orders o WHERE o.id=f.order_id
              AND (o.customer_user_id=? OR (o.performer_user_id=? AND o.accepted_at IS NOT NULL)))) OR
            (f.listing_id IS NOT NULL AND EXISTS (SELECT 1 FROM market_listings l JOIN users u ON u.id=l.owner_user_id
              WHERE l.id=f.listing_id AND (l.owner_user_id=? OR (f.kind='sample' AND l.state='open' AND u.status='active') OR
              (f.kind='source' AND EXISTS (SELECT 1 FROM market_orders o WHERE o.listing_id=l.id AND o.accepted_at IS NOT NULL
                 AND o.performer_user_id=? AND JSON_CONTAINS(o.source_files,JSON_QUOTE(f.id))))))))",
            [
                $id,
                $user,
                $user,
                $user,
                $user,
            ]
        );
        if (!$file) {
            Market::unavailable();
        }
        $directory = self::directory();
        if ($directory === null || !MaterialStorage::matches($path = $directory . '/' . $file['id'], $file)) {
            Market::unavailable();
        }
        $stream = @fopen($path, 'rb');
        if (!$stream) {
            Market::unavailable();
        }
        $inline = $preview && in_array($file['mime_type'], ['image/jpeg', 'image/png', 'image/webp'], true);
        header('Cache-Control: private, no-store');
        header('X-Content-Type-Options: nosniff');
        header('Content-Type: ' . ($inline ? $file['mime_type'] : 'application/octet-stream'));
        header('Content-Length: ' . $file['size_bytes']);
        header(
            'Content-Disposition: ' . ($inline ? 'inline' : 'attachment') . "; filename=attachment; filename*=UTF-8''"
                . rawurlencode($file['original_name'])
        );
        fpassthru($stream);
        fclose($stream);
        exit;
    }
    private static function storedIds(array $ids): array
    {
        $marks = implode(',', array_fill(0, count($ids), '?'));
        return array_column(DB::all("SELECT id FROM market_files WHERE id IN ($marks)", $ids), 'id', 'id');
    }
    private static function cleanUncommitted(): void
    {
        try {
            if (DB::connection()->inTransaction()) {
                DB::connection()->rollBack();
            }
            $stored = self::storedIds(array_keys(self::$created));
            foreach (self::$created as $id => $path) {
                if (!isset($stored[$id])) {
                    @unlink($path);
                } elseif (isset(self::$staged[$id])) {
                    $part = self::$staged[$id];
                    @unlink($part);
                    @unlink(substr($part, 0, -5) . '.json');
                }
            }
        } catch (\Throwable) {
            error_log('StudPulse: deferred market upload cleanup');
        }
    }
    public static function collect(float $deadline, bool &$complete): int
    {
        $complete = true;
        $directory = self::directory();
        if ($directory === null) {
            return 0;
        }
        $cursorPath = $directory . '/.cleanup-cursor';
        if (is_link($cursorPath)) {
            throw new \RuntimeException('Market cleanup cursor is invalid');
        }
        $cursor = is_file($cursorPath) ? file_get_contents($cursorPath, false, null, 0, 36) : '';
        if ($cursor === false) {
            throw new \RuntimeException('Market cleanup cursor unavailable');
        }
        $entries = scandir($directory);
        if ($entries === false) {
            throw new \RuntimeException('Market storage unavailable');
        }
        $last = $cursor;
        $uploadsComplete = true;
        $count = $cursor === ''
            ? MarketUploads::collect($directory, min($deadline, microtime(true) + 0.15), $uploadsComplete)
            : 0;
        $complete = $uploadsComplete;
        $cutoff = time() - 86400;
        $total = count($entries);
        for ($offset = 0; $offset < $total; $offset += 250) {
            if (microtime(true) >= $deadline || $count >= 100) {
                $complete = false;
                break;
            }
            $ids = [];
            foreach (array_slice($entries, $offset, 250) as $id) {
                if (strcmp($id, $cursor) > 0 && preg_match('/^[a-f0-9-]{36}$/D', $id)) {
                    $ids[] = $id;
                }
            }
            if (!$ids) {
                continue;
            }
            $stored = self::storedIds($ids);
            foreach ($ids as $id) {
                if (microtime(true) >= $deadline || $count >= 100) {
                    $complete = false;
                    break 2;
                }
                $last = $id;
                $path = $directory . '/' . $id;
                if (isset($stored[$id]) || is_link($path) || !is_file($path) || filemtime($path) > $cutoff) {
                    continue;
                }
                if (!@unlink($path) && is_file($path)) {
                    throw new \RuntimeException('Could not remove orphaned Market upload');
                }
                ++$count;
            }
        }
        $next = $complete ? '' : $last;
        if ($next !== $cursor && file_put_contents($cursorPath, $next, LOCK_EX) === false) {
            throw new \RuntimeException('Market cleanup cursor unavailable');
        }
        return $count;
    }
}
