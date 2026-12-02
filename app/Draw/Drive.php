<?php
declare(strict_types=1);

namespace StudPulse\Draw;


use StudPulse\Http\ApiError as HttpError;


final class Drive
{
    private const API = 'https://www.googleapis.com/drive/v3/';
    private const UPLOAD = 'https://www.googleapis.com/upload/drive/v3/';
    private const FIELDS = 'id,name,mimeType,version,parents,appProperties,trashed,explicitlyTrashed,sha256Checksum,md5Checksum';
    private const FOLDER = 'application/vnd.google-apps.folder';

    public function __construct(private readonly string $access, private readonly Registry $database, private readonly string $account, private readonly string $parent)
    {
    }

    private function request(string $method, string $path, array $query = [], array $headers = [], mixed $body = null, bool $download = false, bool $upload = false, bool $responseHeaders = false): mixed
    {
        $headers[] = $this->access;
        $url = ($upload ? self::UPLOAD : self::API) . $path;
        if ($query) {
            $url .= '?' . http_build_query($query, '', '&', PHP_QUERY_RFC3986);
        }
        return GoogleHttp::call($method, $url, $headers, $body, $download, $responseHeaders);
    }

    private function list(string $query, bool $withTrash = false, bool $first = false): array
    {
        $files = [];
        $token = null;
        do {
            $params = [
                'q' => $withTrash ? $query : 'trashed = false and (' . $query . ')',
                'spaces' => 'drive',
                'fields' => 'nextPageToken,files(' . self::FIELDS . ')',
                'pageSize' => $first ? 1 : 1000,
                'orderBy' => 'createdTime',
            ];
            if ($token) {
                $params['pageToken'] = $token;
            }
            $data = $this->request('GET', 'files', $params);
            array_push($files, ...($data['files'] ?? []));
            $token = $data['nextPageToken'] ?? null;
            if ($first && $files) return $files;
        } while ($token);
        return $files;
    }

    private static function property(string $key, string $value): string
    {
        return "appProperties has { key='" . $key . "' and value='" . str_replace(["\\", "'"], ["\\\\", "\\'"], $value) . "' }";
    }

    private function find(string $key, bool $withTrash = false): ?array
    {
        $known = $this->database?->driveId($this->account, $key);
        if ($known) {
            try {
                $file = $this->request('GET', 'files/' . rawurlencode($known['file_id']), ['fields' => self::FIELDS]);
                if (($withTrash || !($file['trashed'] ?? false)) && ($file['appProperties']['drawKey'] ?? null) === $key && ($file['appProperties']['spDrawOwner'] ?? null) === $this->account) {
                    if (!$known['confirmed']) {
                        $this->database->saveDriveId($this->account, $key, $file['id'], true);
                    }
                    return $file;
                }
            } catch (HttpError $error) {
                if ($error->status !== 404) {
                    throw $error;
                }
            }
        }
        $file = $this->list(self::property('drawKey', $key) . ' and ' . self::property('spDrawOwner', $this->account), $withTrash, true)[0] ?? null;
        if ($file) {
            $this->database?->saveDriveId($this->account, $key, $file['id'], true);
        }
        return $file;
    }

    private function reserve(string $key): string
    {
        $reserved = $this->database->driveId($this->account, $key);
        if ($reserved && !$reserved['confirmed']) {
            return $reserved['file_id'];
        }
        $id = $this->request('GET', 'files/generateIds', ['count' => 1, 'space' => 'drive'])['ids'][0] ?? null;
        if (!$id) {
            throw new HttpError(502, 'drive_id', 'Google Диск не выделил идентификатор файла.');
        }
        $this->database->saveDriveId($this->account, $key, $id, false);
        return $id;
    }

    private static function archiveMeta(array $file): array
    {
        $props = $file['appProperties'] ?? [];
        return [
            'id' => $props['drawBook'] ?? '',
            'fileId' => $file['id'],
            'version' => (string) ($file['version'] ?? ''),
            'stamp' => $props['drawStamp'] ?? '',
            'deleted' => ($file['trashed'] ?? false) || ($props['drawDeleted'] ?? '') === '1',
            'trashed' => $file['trashed'] ?? false,
            'checksum' => $file['sha256Checksum'] ?? $file['md5Checksum'] ?? null,
        ];
    }

    public function indexSince(string $cursor): array
    {
        try{
            if($cursor!==''){
                $page=$this->request('GET','changes',[
                    'pageToken'=>$cursor,'spaces'=>'drive','pageSize'=>1,
                    'fields'=>'newStartPageToken,nextPageToken,changes(fileId)',
                ]);
                if(empty($page['changes'])&&empty($page['nextPageToken'])&&!empty($page['newStartPageToken'])){
                    return ['unchanged'=>true,'cursor'=>$page['newStartPageToken']];
                }
            }
            // Start before the full index. Changes occurring during enumeration remain visible on the next run.
            $start=$this->request('GET','changes/startPageToken')['startPageToken']??null;
        }catch(HttpError $error){
            if(!in_array($error->status,[404,410],true)&&!str_contains($error->getMessage(),'(410)'))throw $error;
            $start=$this->request('GET','changes/startPageToken')['startPageToken']??null;
        }
        return ['unchanged'=>false,'cursor'=>$start,'items'=>$this->index()];
    }

    public function index(): array
    {
        $root = $this->find('folder:root', true);
        if (!$root) {
            $id = $this->database->locked($this->account, 'drive', fn(): string => $this->folder('folder:root','Draw',$this->parent));
            $root = $this->request('GET','files/'.rawurlencode($id),['fields'=>self::FIELDS]);
        }
        $owned = self::property('spDrawOwner', $this->account);
        $folders = [];
        $external = [];
        if ($root && !$root['trashed']) {
            $walk = function (array $folder, int $depth) use (&$walk, &$folders, &$external): void {
                if (isset($folders[$folder['id']])) return;
                $folders[$folder['id']] = $folder;
                foreach ($this->list("'" . $folder['id'] . "' in parents") as $file) {
                    $key = $file['appProperties']['drawKey'] ?? '';
                    if ($file['mimeType'] === self::FOLDER) {
                        if ($depth < 32 && !str_starts_with($key, 'pages:')) $walk($file, $depth + 1);
                        continue;
                    }
                    if ($key !== '') continue;
                    if (!preg_match('/\.(draw|pdf)$/iD', $file['name'], $match)) continue;
                    $kind = strtolower($match[1]);
                    $props = $file['appProperties'] ?? [];
                    $checksum = $file['sha256Checksum'] ?? $file['md5Checksum'] ?? null;
                    if (isset($props['drawImported']) && ($kind==='pdf' || $checksum===($props['drawSourceChecksum'] ?? null))) continue;
                    $external[] = ['fileId'=>$file['id'], 'version'=>(string)$file['version'],
                        'kind'=>$kind, 'name'=>$file['name'], 'checksum'=>$checksum, 'mappedBook'=>$props['drawImported'] ?? null, 'deleted'=>false];
                }
            };
            $walk($root, 0);
        }
        $receipts = $this->database->receipts($this->account);
        $managed = [];
        foreach ($this->list(self::property('drawKind', 'archive') . ' and ' . $owned, true) as $file) {
            $item = self::archiveMeta($file);
            if (!preg_match('/^[a-f0-9-]{36}$/Di', $item['id'])) continue;
            $folder = $folders[$file['parents'][0] ?? ''] ?? null;
            $folderKey = $folder['appProperties']['drawKey'] ?? '';
            if ($folder && $folderKey === 'book:' . $item['id']) {
                $item['title'] = $folder['name'];
                $subject = $folders[$folder['parents'][0] ?? ''] ?? null;
                $key = $subject['appProperties']['drawKey'] ?? '';
                $item['subjectName'] = $subject && $subject['id'] !== $root['id'] ? $subject['name'] : null;
                $item['subjectFolder'] = $item['subjectName'] === null ? null : $subject['id'];
                $item['subjectId'] = str_starts_with($key, 'subject:') ? substr($key, 8) : null;
            }
            $item['registeredVersion'] = $receipts[$item['id']]['file_version'] ?? null;
            if (!isset($managed[$item['id']]) || ($receipts[$item['id']]['file_id'] ?? null) === $item['fileId']) $managed[$item['id']] = $item;
        }
        foreach ($receipts as $book=>$receipt) {
            if (isset($managed[$book])) continue;
            try { $this->request('GET','files/'.rawurlencode($receipt['file_id']),['fields'=>'id']); }
            catch (HttpError $error) {
                if ($error->status !== 404) throw $error;
                $managed[$book] = ['id'=>$book,'fileId'=>$receipt['file_id'],'version'=>$receipt['file_version'],
                    'missing'=>true,'deleted'=>true,'trashed'=>true];
            }
        }
        return [...array_values($managed), ...$external];
    }

    public function snapshots(string $book): array
    {
        return array_map(static fn (array $file): array => [
            'fileId' => $file['id'],
            'page' => $file['appProperties']['drawPage'] ?? '',
            'day' => $file['appProperties']['drawDay'] ?? '',
        ], $this->list(self::property('drawKind', 'png') . ' and ' . self::property('spDrawOwner', $this->account) . ' and ' . self::property('drawBook', $book)));
    }

    public function content(string $book, string $expected, string $external = '')
    {
        $file = $external !== '' ? $this->external($external) : $this->find('archive:' . $book, true);
        if (!$file) {
            throw new HttpError(404, 'archive_not_found', 'Тетрадь не найдена на Google Диске.');
        }
        if ($expected !== '' && (string) $file['version'] !== $expected) {
            throw new HttpError(409, 'cloud_conflict', 'Версия тетради на Google Диске изменилась.');
        }
        $path = 'files/' . rawurlencode($file['id']);
        $download = $this->request('GET', $path, ['alt' => 'media'], download: true);
        try {
            if ($expected !== '' && (string) $this->request('GET', $path, ['fields' => 'version'])['version'] !== $expected) {
                throw new HttpError(409, 'cloud_conflict', 'Версия тетради на Google Диске изменилась.');
            }
        } catch (\Throwable $error) {
            fclose($download);
            throw $error;
        }
        return $download;
    }

    private function external(string $id): array
    {
        if (!preg_match('/^[A-Za-z0-9_-]{1,160}$/D', $id)) throw new HttpError(404, 'drive_source', 'Файл Draw недоступен.');
        $path = 'files/' . rawurlencode($id);
        $file = $this->request('GET', $path, ['fields'=>self::FIELDS]);
        $root = $this->find('folder:root');
        $parent = $file['parents'][0] ?? null;
        for ($depth = 0; $root && $parent && $depth < 33; $depth++) {
            if ($parent === $root['id'] && !$file['trashed'] && preg_match('/\.(draw|pdf)$/iD', $file['name'])) return $file;
            $ancestor = $this->request('GET', 'files/' . rawurlencode($parent), ['fields'=>'parents,trashed']);
            $parent = $ancestor['trashed'] ? null : ($ancestor['parents'][0] ?? null);
        }
        throw new HttpError(404, 'drive_source', 'Файл недоступен внутри папки Draw.');
    }

    public function acknowledge(string $id, string $book, string $expected): array
    {
        $file = $this->external($id);
        $props = $file['appProperties'] ?? [];
        $checksum = $file['sha256Checksum'] ?? $file['md5Checksum'] ?? null;
        if (($props['drawImported'] ?? '') === $book && $checksum === ($props['drawSourceChecksum'] ?? null)) return ['acknowledged'=>true];
        if ((string)$file['version'] !== $expected) throw new HttpError(409, 'drive_source', 'Исходный файл на Диске изменился.');
        $props['drawImported'] = $book;
        if ($checksum !== null) $props['drawSourceChecksum'] = $checksum;
        $this->request('PATCH', 'files/' . rawurlencode($id), ['fields'=>'id'], ['Content-Type: application/json'],
            json_encode(['appProperties'=>$props], JSON_THROW_ON_ERROR));
        return ['acknowledged'=>true];
    }

    public function backupProfile(string $stamp, string $data): array
    {
        return $this->database->locked($this->account, 'drive', function () use ($stamp,$data): array {
            $key = 'handwriting:profile';
            $existing = $this->find($key);
            if (($existing['appProperties']['drawStamp'] ?? null) === $stamp) return ['stamp'=>$stamp];
            $parent = $this->folder('folder:root', 'Draw', $this->parent);
            $file = tmpfile();
            if (!$file) throw new HttpError(503,'storage','Не удалось подготовить копию почерка.');
            try {
                if (fwrite($file, $data) !== strlen($data)) throw new HttpError(503,'storage','Не удалось подготовить копию почерка.');
                rewind($file);
                $meta = ['name'=>'Мой почерк.json', 'mimeType'=>'application/json',
                    'appProperties'=>['drawKey'=>$key,'spDrawOwner'=>$this->account,'drawStamp'=>$stamp]];
                if (!$existing) $meta['id'] = $this->reserve($key);
                $result = $this->multipart($meta, 'application/json', $file, $existing, $parent);
                $this->database->saveDriveId($this->account, $key, $result['id'], true);
                return ['stamp'=>$stamp];
            } finally {
                fclose($file);
            }
        });
    }

    public function trash(string $book, string $expected): array
    {
        return $this->setTrashed($book, $expected, true);
    }

    public function setTrashed(string $book, string $expected, bool $trashed): array
    {
        if ($expected === '' || !ctype_digit($expected)) {
            throw new HttpError(400, 'version', 'Укажите подтверждённую версию тетради.');
        }
        return $this->database->locked($this->account, 'drive', function () use ($book, $expected, $trashed): array {
            $file = $this->find('archive:' . $book, true);
            if (!$file) {
                if ($trashed) return ['trashed'=>true];
                throw new HttpError(404, 'archive_not_found', 'Тетрадь не найдена в корзине Google Диска.');
            }
            if ((string) $file['version'] !== $expected) {
                if ((bool)$file['trashed'] === $trashed) return self::archiveMeta($file);
                throw new HttpError(409, 'cloud_conflict', 'Тетрадь изменилась на Google Диске. Удалённая версия сохранена.');
            }
            $folder = $this->find('book:' . $book, true);
            if ($folder && in_array($folder['id'], $file['parents'] ?? [], true) && (bool)$folder['trashed'] !== $trashed) {
                $this->request('PATCH', 'files/' . rawurlencode($folder['id']), ['fields'=>'id,trashed'], ['Content-Type: application/json'], json_encode(['trashed'=>$trashed], JSON_THROW_ON_ERROR));
            }
            $path = 'files/' . rawurlencode($file['id']);
            $props = $file['appProperties'];
            $props['drawDeleted'] = '0';
            $update = ['appProperties'=>$props];
            if (!$folder || ($file['explicitlyTrashed'] ?? false) || !in_array($folder['id'], $file['parents'] ?? [], true)) $update['trashed'] = $trashed;
            $result = self::archiveMeta($this->request('PATCH', $path, ['fields'=>self::FIELDS], ['Content-Type: application/json'], json_encode($update, JSON_THROW_ON_ERROR)));
            if ($result['trashed'] !== $trashed) throw new HttpError(409, 'folder_conflict', 'Состояние корзины Google Диска не подтверждено.');
            $this->database->receipt($this->account, $book, $result['fileId'], $result['version'], $result['stamp']);
            return $result;
        });
    }

    private function move(array $existing, ?string $parent): array
    {
        $old = $existing['parents'][0] ?? null;
        return $parent !== null && $parent !== $old
            ? array_filter(['addParents' => $parent, 'removeParents' => $old])
            : [];
    }

    private function folder(string $key, string $name, ?string $parent = null): string
    {
        $existing = $this->find($key);
        if ($existing) {
            $move = $this->move($existing, $parent);
            if ($move || $existing['name'] !== $name) {
                $this->request('PATCH', 'files/' . rawurlencode($existing['id']), $move, ['Content-Type: application/json'], json_encode(['name' => $name], JSON_THROW_ON_ERROR));
            }
            return $existing['id'];
        }
        $meta = ['id' => $this->reserve($key), 'name' => $name, 'mimeType' => self::FOLDER, 'appProperties' => ['drawKey' => $key, 'spDrawOwner' => $this->account]];
        if ($parent !== null) {
            $meta['parents'] = [$parent];
        }
        $data = $this->request('POST', 'files', ['fields' => 'id'], ['Content-Type: application/json'], json_encode($meta, JSON_THROW_ON_ERROR));
        $this->database->saveDriveId($this->account, $key, $data['id'], true);
        return $data['id'];
    }

    private function multipart(array $meta, string $mime, $file, ?array $existing, string $parent, ?string $job = null): array
    {
        if (!$existing) {
            $meta['parents'] = [$parent];
        }
        $params = ['fields' => self::FIELDS] + ($existing ? $this->move($existing, $parent) : []);
        $method = $existing ? 'PATCH' : 'POST';
        $path = $existing ? 'files/' . rawurlencode($existing['id']) : 'files';
        $size = fstat($file)['size'];
        if ($size > 5 * 1024 * 1024) {
            $valid = static fn(string $url): bool => (bool)preg_match('~^https://www\.googleapis\.com/upload/drive/v3/files(?:/[A-Za-z0-9_-]+)?\?[^\s]+$~D', $url);
            $headers = ['Content-Type: ' . $mime, 'Expect:', $this->access];
            $probe = static fn(string $url): array => GoogleHttp::call('PUT', $url, [...$headers,'Content-Length: 0','Content-Range: bytes */'.$size], '', responseHeaders:true);
            $ack = static fn(array $part): int => preg_match('/^bytes=0-(\d+)$/D',$part['headers']['range'] ?? '',$match) ? (int)$match[1]+1 : 0;
            $offset = 0;
            $url = $job ? ($this->database->uploadSession($job) ?? '') : '';
            if ($valid($url)) {
                try {
                    $part = $probe($url);
                    if ($part['status'] !== 308) return $part['data'];
                    $offset = $ack($part);
                } catch (HttpError $error) {
                    if ($error->status !== 404) throw $error;
                    $url = '';
                }
            }
            if (!$valid($url)) {
                $session = $this->request($method, $path, $params + ['uploadType' => 'resumable'], [
                    'Content-Type: application/json; charset=UTF-8',
                    'X-Upload-Content-Type: ' . $mime,
                    'X-Upload-Content-Length: ' . $size,
                ], json_encode($meta, JSON_THROW_ON_ERROR | JSON_UNESCAPED_UNICODE), upload: true, responseHeaders: true);
                $url = $session['headers']['location'] ?? '';
                if (!$valid($url)) throw new HttpError(502, 'upload_session', 'Google Диск не открыл сессию загрузки.');
                if ($job) $this->database->saveUploadSession($job,$url);
            }
            while ($offset < $size) {
                $length = min(4 * 1024 * 1024, $size - $offset);
                if (fseek($file, $offset) !== 0 || strlen($chunk = fread($file, $length) ?: '') !== $length) {
                    throw new HttpError(503, 'storage', 'Не удалось прочитать часть файла Draw.');
                }
                try {
                    $part = GoogleHttp::call('PUT', $url, [...$headers,'Content-Range: bytes ' . $offset . '-' . ($offset+$length-1) . '/' . $size], $chunk, responseHeaders:true);
                } catch (HttpError $error) {
                    if ($error->status !== 502) throw $error;
                    $part = $probe($url);
                }
                if ($part['status'] !== 308) return $part['data'];
                $next = $ack($part);
                if ($next <= $offset || $next >= $size) throw new HttpError(502,'upload_incomplete','Google Диск не подтвердил загрузку части файла.');
                $offset = $next;
            }
            throw new HttpError(502,'upload_incomplete','Google Диск не подтвердил завершение загрузки.');
        }
        $boundary = 'draw_' . bin2hex(random_bytes(20));
        $body = tmpfile();
        if (!$body) {
            throw new HttpError(503, 'storage', 'Временное хранилище недоступно.');
        }
        try {
            fwrite($body, "--" . $boundary . "\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n");
            fwrite($body, json_encode($meta, JSON_THROW_ON_ERROR | JSON_UNESCAPED_UNICODE));
            fwrite($body, "\r\n--" . $boundary . "\r\nContent-Type: " . $mime . "\r\n\r\n");
            $written = stream_copy_to_stream($file, $body);
            if ($written !== fstat($file)['size']) {
                throw new HttpError(503, 'storage', 'Не удалось подготовить данные для Google Диска.');
            }
            fwrite($body, "\r\n--" . $boundary . "--\r\n");
            return $this->request(
                $method,
                $path,
                $params + ['uploadType' => 'multipart'],
                ['Content-Type: multipart/related; boundary=' . $boundary, 'Expect:'],
                $body,
                upload: true
            );
        } finally {
            fclose($body);
        }
    }

    public function upload(array $params, $file): array
    {
        $kind = Input::value('kind', 10, params: $params);
        $types = [
        'archive' => ['Конспект.draw', 'application/zip'],
        'pdf' => ['Конспект.pdf', 'application/pdf'],
        'json' => ['changes.json', 'application/json'],
        'md' => ['История изменений.md', 'text/markdown'],
        'png' => ['', 'image/png'],
        ];
        if (!isset($types[$kind])) {
        throw new HttpError(400, 'kind', 'Некорректный вид файла.');
        }
        [$name, $mime] = $types[$kind];
        $book = Input::id('book', params: $params);
        $stamp = Input::id('stamp', params: $params);
        $subjectId = Input::id('subjectId', true, $params) ?: 'none';
        $subject = Input::value('subject', 480, params: $params) ?: 'Без предмета';
        $title = Input::value('title', 480, params: $params) ?: 'Без названия';
        $deleted = Input::value('deleted', 1, params: $params) === '1';
        $expected = Input::value('expected', 24, params: $params);
        if ($expected !== '' && !ctype_digit($expected)) {
        throw new HttpError(400, 'version', 'Некорректная версия файла.');
        }
        $key = $kind . ':' . $book;
        $props = ['drawBook' => $book, 'drawKind' => $kind, 'spDrawOwner' => $this->account];
        if ($kind === 'png') {
        $day = Input::value('day', 10, params: $params);
        $stampDate = \DateTimeImmutable::createFromFormat('!Y-m-d', $day);
        $page = Input::id('page', params: $params);
        $number = Input::value('number', 16, params: $params);
        if (!$stampDate || $stampDate->format('Y-m-d') !== $day || !ctype_digit($number) || (int) $number < 1) {
            throw new HttpError(400, 'snapshot', 'Некорректная дата или номер страницы.');
        }
        $key .= ':' . $day . ':' . $page;
        $props += ['drawPage' => $page, 'drawDay' => $day];
        $name = 'Страница_' . (int) $number . '.png';
        }
        $props['drawKey'] = $key;
        if ($kind === 'archive') {
        $props += ['drawStamp' => $stamp, 'drawDeleted' => $deleted ? '1' : '0'];
        }
        $job = $params['_job'] ?? null;
        return $this->database->locked($this->account, 'drive', function () use ($kind, $key, $file, $stamp, $book, $subjectId, $subject, $title, $expected, $mime, $name, $props, $job): array {
            $archive = $this->find('archive:' . $book);
            $idempotent = $kind === 'archive' && $archive && ($archive['appProperties']['drawStamp'] ?? '') === $stamp
                && ($archive['appProperties']['drawDeleted'] ?? '0') === $props['drawDeleted'];
            if ($idempotent && (string)$archive['version'] !== $expected) {
                $digest = $archive['sha256Checksum'] ?? $archive['md5Checksum'] ?? null;
                if ($digest !== null && !hash_equals($digest,hash_file(isset($archive['sha256Checksum'])?'sha256':'md5',stream_get_meta_data($file)['uri']))) {
                    throw new HttpError(409,'cloud_conflict','Содержимое тетради на Google Диске изменилось.');
                }
                $result = self::archiveMeta($archive);
                $this->database->receipt($this->account, $book, $result['fileId'], $result['version'], $stamp);
                return $result;
            }
            if ((string) ($archive['version'] ?? '') !== $expected) {
                throw new HttpError(409, 'cloud_conflict', 'Версия тетради на Google Диске изменилась.');
            }
            $root = $this->folder('folder:root', 'Draw', $this->parent);
            $subjectFolder = $this->folder('subject:' . $subjectId, $subject, $root);
            $parent = $this->folder('book:' . $book, $title, $subjectFolder);
            $location = ['title'=>$title,'subjectId'=>$subjectId,'subjectName'=>$subject,'subjectFolder'=>$subjectFolder];
            if ($idempotent && in_array($parent, $archive['parents'] ?? [], true)) return self::archiveMeta($archive) + $location;
            if ($kind === 'png') {
                $pages = $this->folder('pages:' . $book, 'Изменённые страницы', $parent);
                $parent = $this->folder('day:' . $book . ':' . $props['drawDay'], $props['drawDay'], $pages);
            }
            $existing = $kind === 'archive' ? $archive : $this->find($key);
            $metadata = ['name' => $name, 'mimeType' => $mime, 'appProperties' => $props];
            if (!$existing) {
                $metadata['id'] = $this->reserve($key);
            }
            $result = $this->multipart($metadata, $mime, $file, $existing, $parent, $job);
            $this->database->saveDriveId($this->account, $key, $result['id'], true);
            if ($kind === 'archive') {
                $result = self::archiveMeta($result);
                $this->database->receipt($this->account, $book, $result['fileId'], $result['version'], $stamp);
                return $result + $location;
            }
            return ['fileId' => $result['id'], 'version' => (string) $result['version']];
        });
    }
}
