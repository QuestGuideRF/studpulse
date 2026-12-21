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
    private static function directory(bool $create = false): ? string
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
            'SELECT ' . self::META . ' FROM market_files WHERE listing_id=? AND current_file=1 ORDER BY created_at,id',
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
    /**
     * Проверяет принадлежность и содержимое временных загрузок перед привязкой вложений к объявлению или
     * заказу. Незакоммиченные файлы убираются после завершения запроса.
     */
    public static function store(
        string $user,
        string $kind,
        ? string $listing = null,
        ? string $order = null,
        ? string $event = null,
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
        if (count($uploads) > 12 || (isset($body['uploadCount']) && (int) $body['uploadCount'] > 12)) Market::invalid('До 12 файлов за раз.');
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
            if ($size === false || $size > 52428800 || $size < 1) {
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
        if ($rows) {
            $owner = $rows[0][1];
            $next = array_sum(array_column($rows, 8));
            DB::run('INSERT IGNORE INTO market_members(user_id) VALUES(?)', [$owner]);
            DB::one('SELECT user_id FROM market_members WHERE user_id=? FOR UPDATE', [$owner]);
            $used = DB::one('SELECT COALESCE(SUM(size_bytes),0) bytes FROM market_files WHERE owner_user_id=? FOR UPDATE', [$owner]);
            if ((int) $used['bytes'] + $next > 536870912) {
                throw new ApiError(413, 'MARKET_FILE_QUOTA', 'Лимит хранилища СтудМаркета составляет 512 МБ.');
            }
        }
        foreach ($rows as &$row) {
            if ($row[5] === 'source' && str_starts_with($row[7], 'image/')) $row[5] = 'sample';
        }
        unset($row);
        if ($rows && $rows[0][2] && count(self::listingFiles($rows[0][2])) + count($rows) > 12) Market::invalid('До 12 файлов в объявлении.');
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
        self::scan($path);
        if (isset(self::IMAGE_TYPES[$ext])) {
            $image = @getimagesize($path);
            if ($image && $image[2] === self::IMAGE_TYPES[$ext] && $image[0] * $image[1] <= 12000000
                && filesize($path) <= 12582912 && self::imageValid($path, $ext)) {
                return $image['mime'];
            }
        } elseif (!$sample) {
            $head = file_get_contents($path, false, null, 0, 4096);
            if ($head === false) {
                throw new ApiError(503, 'MARKET_STORAGE', 'Не удалось прочитать вложение.');
            }
            $type = (new \finfo(FILEINFO_MIME_TYPE))->file($path);
            if ($ext === 'pdf' && $type === 'application/pdf' && preg_match('/^%PDF-\d\.\d/', $head) && self::pdfValid($path)) {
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
                isset($office[$ext])
                && in_array(substr($head, 0, 4), ["PK\x03\x04", "PK\x05\x06"], true)
            ) {
                $zip = new \ZipArchive();
                if ($zip->open($path, \ZipArchive::RDONLY | \ZipArchive::CHECKCONS) === true) {
                    try {
                        if (self::officeValid($zip, $office[$ext][0])) {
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
    private static function imageValid(string $path, string $ext): bool
    {
        $decoder = match ($ext) {'jpg', 'jpeg' => 'imagecreatefromjpeg', 'png' => 'imagecreatefrompng', 'webp' => 'imagecreatefromwebp'};
        if (!function_exists($decoder)) throw new ApiError(503, 'MARKET_STORAGE', 'Проверка изображений недоступна.');
        return @$decoder($path) instanceof \GdImage;
    }
    private static function pdfValid(string $path): bool
    {
        $stream = fopen($path, 'rb');
        if (!$stream) return false;
        $tail = '';
        try {
            while (!feof($stream)) {
                $chunk = fread($stream, 65536);
                if ($chunk === false) return false;
                $raw = $tail . $chunk;
                $decoded = preg_replace_callback('/#([a-f0-9]{2})/i', static fn(array $m): string => chr(hexdec($m[1])), $raw);
                if (preg_match('~/(?:JS|JavaScript|Launch|EmbeddedFile|EmbeddedFiles|OpenAction|AA|RichMedia|XFA|SubmitForm|ImportData|Encrypt)\b~i', $decoded)) {
                    return false;
                }
                $tail = substr($raw, -256);
            }
            return preg_match('/%%EOF[\x00\x09\x0a\x0c\x0d\x20]*$/D', $tail) === 1;
        } finally {
            fclose($stream);
        }
    }
    private static function officeValid(\ZipArchive $zip, string $main): bool
    {
        if ($zip->numFiles > 2048 || $zip->locateName($main) === false || $zip->locateName('[Content_Types].xml') === false) return false;
        $total = 0;
        $seen = [];
        for ($i = 0; $i < $zip->numFiles; ++$i) {
            $entry = $zip->statIndex($i);
            if (!$entry) return false;
            $name = strtolower($entry['name']);
            if (isset($seen[$name]) || preg_match('~^/|[\\\\:\x00-\x1f]|(?:^|/)\.\.(?:/|$)|(?:^|/)(?:embeddings|activex|externallinks)/|\.(?:bin|exe|dll|zip|vbs|js|ps1|html|svg)$~i', $name)
                || ($entry['encryption_method'] ?? 0) !== 0 || $entry['size'] > max(1048576, $entry['comp_size'] * 200)) return false;
            $seen[$name] = true;
            $total += $entry['size'];
            if ($total > 134217728) return false;
            if (str_ends_with($name, '.rels') || $name === '[content_types].xml') {
                if ($entry['size'] > 1048576) return false;
                $xml = $zip->getFromIndex($i);
                if (!is_string($xml) || str_contains($xml, "\0") || preg_match('/<!DOCTYPE|<!ENTITY|macroEnabled|oleObject/i', $xml)) return false;
                $document = new \DOMDocument();
                if (!@$document->loadXML($xml, LIBXML_NONET)) return false;
                foreach ($document->getElementsByTagNameNS('*', 'Relationship') as $relationship) {
                    if (strcasecmp($relationship->getAttribute('TargetMode'), 'External') !== 0) continue;
                    if (!str_ends_with($relationship->getAttribute('Type'), '/hyperlink')
                        || !preg_match('~^https?://~i', $relationship->getAttribute('Target'))) return false;
                }
            }
        }
        return true;
    }
    private static function scan(string $path): void
    {
        $raw = Config::get('MARKET_CLAMD_PORT');
        if ($raw === '') return;
        if (!ctype_digit($raw) || (int) $raw < 1 || (int) $raw > 65535) throw new \RuntimeException('Invalid clamd port');
        $socket = @stream_socket_client('tcp://127.0.0.1:' . $raw, $errno, $error, 1);
        $file = fopen($path, 'rb');
        try {
            if (!$file || !$socket) throw new ApiError(503, 'MARKET_SCAN', 'Антивирусная проверка недоступна.');
            stream_set_timeout($socket, 2);
            $write = static function (string $data) use ($socket): void {
                if (fwrite($socket, $data) !== strlen($data)) throw new ApiError(503, 'MARKET_SCAN', 'Антивирусная проверка недоступна.');
            };
            $write("zINSTREAM\0");
            $stop = microtime(true) + 8;
            while (!feof($file)) {
                $chunk = fread($file, 65536);
                if ($chunk === false || microtime(true) > $stop) throw new ApiError(503, 'MARKET_SCAN', 'Антивирусная проверка недоступна.');
                if ($chunk !== '') $write(pack('N', strlen($chunk)) . $chunk);
            }
            $write(pack('N', 0));
            $reply = stream_get_line($socket, 512, "\0");
            if ($reply !== 'stream: OK') {
                if (is_string($reply) && str_ends_with($reply, ' FOUND')) Market::invalid('Антивирус отклонил вложение.');
                throw new ApiError(503, 'MARKET_SCAN', 'Антивирусная проверка недоступна.');
            }
        } finally {
            if ($file) fclose($file);
            if ($socket) fclose($socket);
        }
    }
    /**
     * Владелец объявления и участники заказа получают разные права на исходные материалы. Открытый
     * просмотр в браузере разрешён только для поддерживаемых изображений.
     */
    public static function download(string $user, string $id, bool $preview): never
    {
        $file = DB::one('SELECT * FROM market_files WHERE id=?', [$id]) ?? Market::unavailable();
        if ($file['order_id']) {
            $order = MarketOrders::record($user, $file['order_id']);
            MarketOrders::requireChat($order);
            if (!DB::one('SELECT id FROM market_order_events WHERE order_id=? AND id=? AND (recipient IS NULL OR recipient=? OR ?=1)',
                [$order['id'], $file['event_id'], $user, (int) !MarketOrders::participant($order, $user)])) Market::unavailable();
        } elseif ($file['owner_user_id'] !== $user) {
            $allowed = false;
            if ($file['current_file']) {
                if (MarketAdmin::level($user) > 0) $allowed = true;
                elseif ($file['kind'] === 'sample') {
                    try { Market::available(Market::listing($file['listing_id'])); $allowed = true; }
                    catch (ApiError) {}
                }
            }
            if (!$allowed) {
                $admin = MarketAdmin::level($user) >= 2;
                $allowed = DB::one("SELECT o.id FROM market_order_source_files f JOIN market_orders o ON o.id=f.order_id WHERE f.file_id=?
                    AND (customer_user_id=? OR (performer_user_id=? AND (kind='task' OR accepted_at IS NOT NULL OR (status='archived' AND EXISTS(
                    SELECT 1 FROM market_readers r WHERE r.order_id=o.id AND r.user_id=o.performer_user_id))))
                    OR (?=1 AND (status='disputed' OR support=1))) LIMIT 1", [$id, $user, $user, (int) $admin]);
            }
            if (!$allowed) Market::unavailable();
        }
        $directory = self::directory();
        if ($directory === null || is_link($path = $directory . '/' . $file['id'])) {
            Market::unavailable();
        }
        $stream = is_file($path) ? @fopen($path, 'rb'): false;
        if (!$stream) {
            Market::unavailable();
        }
        if (!self::verifiedStream($stream, $path, $file)) {
            fclose($stream);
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
    private static function verifiedStream(mixed $stream, string $path, array $file): bool
    {
        $before = fstat($stream);
        if (!$before || $before['size'] !== (int) $file['size_bytes']) return false;
        $cached = function_exists('apcu_enabled') && apcu_enabled() && (int) $before['ino'] !== 0;
        $key = 'sp:market:file:' . hash('sha256', implode('|', [$path, $file['checksum_sha256'],
            $before['dev'], $before['ino'], $before['mtime'], $before['ctime'], $before['size']]));
        if ($cached && apcu_fetch($key) === true) return true;
        $hash = hash_init('sha256');
        $bytes = hash_update_stream($hash, $stream);
        $after = fstat($stream);
        if ($bytes !== $before['size'] || !hash_equals($file['checksum_sha256'], hash_final($hash))
            || !$after || $after['size'] !== $before['size'] || $after['mtime'] !== $before['mtime']
            || $after['ctime'] !== $before['ctime'] || !rewind($stream)) return false;
        if ($cached) apcu_store($key, true, 45);
        return true;
    }
    private static function storedIds(array $ids): array
    {
        if (!$ids) return [];
        $marks = implode(',', array_fill(0, count($ids), '?'));
        static $archive = null;
        $archive ??= (bool) DB::one("SELECT 1 FROM information_schema.tables WHERE table_schema=DATABASE() AND table_name='legacy_market_files'");
        $sql ="SELECT id FROM market_files WHERE id IN ($marks)";
        if ($archive) $sql .=" UNION ALL SELECT id FROM legacy_market_files WHERE id IN ($marks)";
        return array_column(DB::all($sql, $archive ? [...$ids, ...$ids] : $ids), 'id', 'id');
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
