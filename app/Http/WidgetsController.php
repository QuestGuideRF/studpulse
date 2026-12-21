<?php
declare(strict_types=1);
namespace StudPulse\Http;
use StudPulse\Bars\{BarsOfficialAdapter, ProviderFactory};
use StudPulse\Config;
use StudPulse\Database\DB;
use StudPulse\Domain\{GroupRating, GroupRatingReport, Notices, Preferences, Widgets};
use StudPulse\Integrations\{MpeiMailConnections, ScheduleSubgroups};
use StudPulse\Security\{Auth, Crypto};
/**
 * Обслуживает настройки виджетов и их публичные ответы по выданным ключам доступа.
 */
final class WidgetsController
{
    private const TOKEN_NAME = 'StudPulse Widgets';
    private const TOKEN_SCOPE = 'widgets:read';
    private const DATA_INTERVALS = ['schedule' => 1800, 'rating' => 3600, 'mail' => 300, 'notifications' => 300];
    public function list(Auth $auth): array
    {
        $auth->browserOnly();
        $rows = DB::all(
            'SELECT id,name,config,revision,updated_at FROM scriptable_widgets WHERE user_id=? AND disabled_at IS NULL ORDER BY updated_at DESC,id',
            [$auth->user['id']]
        );
        foreach ($rows as &$row) {
            $row['config'] = Widgets::validate(json_decode($row['config'], true, 32, JSON_THROW_ON_ERROR));
            $row['revision'] = (int) $row['revision'];
        }
        return [
            'items' => $rows,
            'design' => Widgets::design(),
            'access' => $rows ? $this->access($auth) : null,
        ];
    }
    public function show(Auth $auth, string $id): array
    {
        $auth->browserOnly();
        return $this->owned($auth, $id);
    }
    public function create(Auth $auth, Request $request): array
    {
        $auth->browserOnly();
        $config = Widgets::validate($request->body['config'] ?? []);
        if ($config['background'] !== null) {
            throw new ApiError(422, 'WIDGET_BACKGROUND', 'Загрузите фотографию после создания виджета.');
        }
        $user = $auth->user['id'];
        return $this->accessChange(
            $user,
            function () use ($user, $config): array {
                $first = !$this->activeWidget($user);
                $id = DB::id();
                DB::run(
                    'INSERT INTO scriptable_widgets(id,user_id,name,config) VALUES(?,?,?,CAST(? AS JSON))',
                    [
                        $id,
                        $user,
                        $config['name'],
                        json_encode($config, JSON_UNESCAPED_UNICODE | JSON_THROW_ON_ERROR),
                    ]
                );
                $created = ['id' => $id, 'name' => $config['name'], 'config' => $config, 'revision' => 1];
                if ($first && !$this->currentToken($user)) {
                    $created['accessKey'] = $this->newAccessKey($user);
                }
                return $created;
            }
        );
    }
    public function update(Auth $auth, Request $request, string $id): array
    {
        $auth->browserOnly();
        $row = $this->owned($auth, $id);
        $revision = $request->body['revision'] ?? null;
        if (!is_int($revision) || $revision < 1) {
            throw new ApiError(422, 'REVISION_REQUIRED', 'Укажите версию конфигурации.');
        }
        $config = Widgets::validate($request->body['config'] ?? [], $row['config']);
        if ($config['background'] !== null) {
            foreach (['version', 'mime', 'bytes', 'sha256'] as $key) {
                if ($config['background'][$key] !== ($row['config']['background'][$key] ?? null)) {
                    throw new ApiError(422, 'WIDGET_BACKGROUND', 'Загрузите фотографию через настройки фона.');
                }
            }
        }
        $updated = DB::run(
            'UPDATE scriptable_widgets SET name=?,config=CAST(? AS JSON),revision=revision+1,updated_at=UTC_TIMESTAMP(6) WHERE id=? AND user_id=? AND disabled_at IS NULL AND revision=?',
            [
                $config['name'],
                json_encode($config, JSON_UNESCAPED_UNICODE | JSON_THROW_ON_ERROR),
                $id,
                $auth->user['id'],
                $revision,
            ]
        )->rowCount();
        if (!$updated) {
            throw new ApiError(
                409,
                'WIDGET_VERSION_CONFLICT',
                'Виджет изменён на другом устройстве. Обновите список.'
            );
        }
        if ($row['config']['background'] !== null && $config['background'] === null) {
            Widgets::removeImage($auth->user['id'], $id, $row['config']['background']);
        }
        return [
            'id' => $id,
            'name' => $config['name'],
            'config' => $config,
            'revision' => $revision + 1,
        ];
    }
    public function duplicate(Auth $auth, Request $request, string $id): array
    {
        $auth->browserOnly();
        $user = $auth->user['id'];
        return $this->accessChange(
            $user,
            function () use ($auth, $request, $id): array {
                $source = $this->owned($auth, $id);
                $config = $source['config'];
                $name = $request->body['name'] ?? $config['name'] . ' — копия';
                if (!is_string($name)) {
                    throw new ApiError(422, 'WIDGET_NAME', 'Проверьте название копии.');
                }
                $config = Widgets::validate(array_replace($config, ['name' => $name]));
                $newId = DB::id();
                DB::transaction(
                    function () use ($auth, $config, $newId, $id): void {
                        DB::run(
                            'INSERT INTO scriptable_widgets(id,user_id,name,config) VALUES(?,?,?,CAST(? AS JSON))',
                            [
                                $newId,
                                $auth->user['id'],
                                $config['name'],
                                json_encode($config, JSON_UNESCAPED_UNICODE | JSON_THROW_ON_ERROR),
                            ]
                        );
                        $old = Widgets::imagePath($auth->user['id'], $id, $config['background']['version'] ?? null);
                        $new = Widgets::imagePath($auth->user['id'], $newId, $config['background']['version'] ?? null);
                        if ($config['background'] !== null && is_file($old)) {
                            $dir = dirname($new);
                            if (!is_dir($dir)) {
                                mkdir($dir, 0700, true);
                            }
                            if (!copy($old, $new)) {
                                throw new \RuntimeException('Widget image copy failed');
                            }
                            @chmod($new, 0600);
                        }
                    }
                );
                return ['id' => $newId, 'name' => $config['name'], 'config' => $config, 'revision' => 1];
            }
        );
    }
    public function delete(Auth $auth, string $id): array
    {
        $auth->browserOnly();
        $user = $auth->user['id'];
        return $this->accessChange(
            $user,
            function () use ($auth, $user, $id): array {
                $row = $this->owned($auth, $id);
                DB::run(
                    "UPDATE scriptable_widgets SET disabled_at=UTC_TIMESTAMP(6),revision=revision+1,updated_at=UTC_TIMESTAMP(6),
                name='Удалённый виджет',config=JSON_OBJECT() WHERE id=? AND user_id=? AND disabled_at IS NULL",
                    [$id, $user]
                );
                Widgets::removeImage($user, $id, $row['config']['background']);
                $remaining = (int) DB::one(
                    'SELECT COUNT(*) AS total FROM scriptable_widgets WHERE user_id=? AND disabled_at IS NULL',
                    [$user]
                )['total'];
                return [
                    'deleted' => true,
                    'remaining' => $remaining,
                    'accessKeyRevoked' => !$remaining && $this->revokeToken($user),
                ];
            }
        );
    }
    public function access(Auth $auth): array
    {
        $auth->browserOnly();
        $token = $this->currentToken($auth->user['id']);
        return ['enabled' => $token !== null, 'version' => $token['token_prefix'] ?? null];
    }
    public function issueAccess(Auth $auth, Request $request): array
    {
        $auth->browserOnly();
        $user = $auth->user['id'];
        return $this->accessChange(
            $user,
            function () use ($user, $request): array {
                if (!$this->activeWidget($user)) {
                    throw new ApiError(409, 'WIDGET_REQUIRED', 'Сначала создайте виджет.');
                }
                $rotate = ($request->body['rotate'] ?? false) === true;
                $reveal = !$rotate && ($request->body['reveal'] ?? false) === true;
                $current = $this->currentToken($user, $reveal);
                if ($current && !$rotate) {
                    $token = $reveal ? $this->revealAccessKey($current, $request->body['previousToken'] ?? null) : null;
                    return [
                        'created' => false,
                        'token' => $token,
                        'version' => $current['token_prefix'],
                        'requiresRotation' => $token === null,
                    ];
                }
                if ($current) {
                    $this->revokeToken($user);
                }
                return ['created' => true, ...$this->newAccessKey($user), 'requiresRotation' => false];
            }
        );
    }
    public function revokeAccess(Auth $auth): array
    {
        $auth->browserOnly();
        $user = $auth->user['id'];
        return $this->accessChange($user, fn() => ['revoked' => $this->revokeToken($user)]);
    }
    private function accessChange(string $user, \Closure $change): array
    {
        return DB::transaction(
            static function () use ($user, $change): array {
                DB::one('SELECT id FROM users WHERE id=? FOR UPDATE', [$user]);
                return $change();
            }
        );
    }
    private function activeWidget(string $user): bool
    {
        return DB::one(
            'SELECT id FROM scriptable_widgets WHERE user_id=? AND disabled_at IS NULL LIMIT 1 FOR UPDATE',
            [$user]
        ) !== null;
    }
    private function newAccessKey(string $user): array
    {
        $raw = 'sp_' . Crypto::token();
        $version = substr($raw, 0, 12);
        DB::run(
            'INSERT INTO api_tokens(id,user_id,name,token_prefix,token_hash,scopes,widget_key_ciphertext) VALUES(?,?,?,?,?,?,?)',
            [
                DB::id(),
                $user,
                self::TOKEN_NAME,
                $version,
                Crypto::hash($raw),
                json_encode([self::TOKEN_SCOPE], JSON_THROW_ON_ERROR),
                Crypto::encrypt($raw),
            ]
        );
        return ['token' => $raw, 'version' => $version];
    }
    private function revealAccessKey(array $current, mixed $previous): ?string
    {
        if ($current['widget_key_ciphertext'] !== null) {
            try {
                $raw = Crypto::decrypt($current['widget_key_ciphertext']);
                if (hash_equals($current['token_hash'], Crypto::hash($raw))) {
                    return $raw;
                }
            } catch (\RuntimeException | \SodiumException) {
                // A legacy copy can still restore the key after a server encryption key change.
            }
        }
        if (!is_string($previous) || !preg_match('/^sp_[A-Za-z0-9_-]{43}$/D', $previous)
            || !hash_equals($current['token_hash'], Crypto::hash($previous))) {
            return null;
        }
        DB::run('UPDATE api_tokens SET widget_key_ciphertext=? WHERE id=? AND revoked_at IS NULL', [
            Crypto::encrypt($previous), $current['id'],
        ]);
        return $previous;
    }
    private function revokeToken(string $user): bool
    {
        return DB::run(
            "UPDATE api_tokens SET revoked_at=UTC_TIMESTAMP(6),widget_key_ciphertext=NULL WHERE user_id=? AND name=? AND revoked_at IS NULL
            AND JSON_LENGTH(scopes)=1 AND JSON_CONTAINS(scopes,JSON_QUOTE(?))",
            [$user, self::TOKEN_NAME, self::TOKEN_SCOPE]
        )->rowCount() > 0;
    }
    public function uploadBackground(Auth $auth, Request $request, string $id): array
    {
        $auth->browserOnly();
        return $this->accessChange($auth->user['id'], fn() => $this->storeBackground($auth, $id));
    }
    private function storeBackground(Auth $auth, string $id): array
    {
        $row = $this->owned($auth, $id);
        $files = Request::uploadedFiles();
        $file = $files[0] ?? null;
        $tmp = $file['tmp_name'] ?? null;
        if (
            !is_array($file)
            || ($file['error'] ?? null) !== UPLOAD_ERR_OK
            || !is_string($tmp)
            || !is_uploaded_file($tmp)
        ) {
            throw new ApiError(422, 'WIDGET_IMAGE_UPLOAD', 'Выберите фотографию.');
        }
        $size = filesize($tmp);
        $mime = (new \finfo(FILEINFO_MIME_TYPE))->file($tmp);
        $dimensions = @getimagesize($tmp);
        if (
            !$size
            || !in_array($mime, ['image/jpeg', 'image/png', 'image/webp'], true)
            || !$dimensions
            || $dimensions[0] > 4096
            || $dimensions[1] > 4096
            || $dimensions[0] * $dimensions[1] > 16_000_000
        ) {
            throw new ApiError(
                422,
                'WIDGET_IMAGE_FORMAT',
                'Используйте JPEG, PNG или WebP. Конструктор подготовит изображение для виджета.'
            );
        }
        $hash = Request::uploadHash($tmp);
        if (!$hash) {
            throw new ApiError(503, 'WIDGET_STORAGE', 'Не удалось прочитать фотографию.');
        }
        $version = DB::id();
        $dir = dirname(Widgets::imagePath($auth->user['id'], $id));
        if (!is_dir($dir) && !mkdir($dir, 0700, true) && !is_dir($dir)) {
            throw new ApiError(503, 'WIDGET_STORAGE', 'Файловое хранилище недоступно.');
        }
        $path = Widgets::imagePath($auth->user['id'], $id, $version);
        $temporary = $path . '.' . bin2hex(random_bytes(6)) . '.tmp';
        if (!move_uploaded_file($tmp, $temporary)) {
            throw new ApiError(503, 'WIDGET_STORAGE', 'Не удалось сохранить фотографию.');
        }
        @chmod($temporary, 0600);
        if (!@rename($temporary, $path)) {
            @unlink($temporary);
            throw new ApiError(503, 'WIDGET_STORAGE', 'Не удалось сохранить фотографию.');
        }
        $old = $row['config']['background'] ?? null;
        $background = [
            'version' => $version,
            'mime' => $mime,
            'bytes' => $size,
            'sha256' => $hash,
            'focusX' => (float) ($old['focusX'] ?? 0.5),
            'focusY' => (float) ($old['focusY'] ?? 0.5),
            'overlay' => (float) ($old['overlay'] ?? 0.28),
            'overlayMode' => $old['overlayMode'] ?? 'dark',
        ];
        $config = Widgets::validate(array_replace($row['config'], ['background' => $background]));
        $revision = (int) $row['revision'];
        $saved = DB::run(
            'UPDATE scriptable_widgets SET config=CAST(? AS JSON),revision=revision+1,updated_at=UTC_TIMESTAMP(6) WHERE id=? AND user_id=? AND revision=? AND disabled_at IS NULL',
            [
                json_encode($config, JSON_UNESCAPED_UNICODE | JSON_THROW_ON_ERROR),
                $id,
                $auth->user['id'],
                $revision,
            ]
        )->rowCount();
        if (!$saved) {
            Widgets::removeImage($auth->user['id'], $id, $background);
            throw new ApiError(
                409,
                'WIDGET_VERSION_CONFLICT',
                'Виджет изменён на другом устройстве. Обновите список.'
            );
        }
        if ($old !== null) {
            Widgets::removeImage($auth->user['id'], $id, $old);
        }
        return ['background' => $background, 'config' => $config, 'revision' => $revision + 1];
    }
    public function background(Auth $auth, string $id): never
    {
        if ($auth->apiToken) {
            $this->assertWidgetToken($auth);
        } else {
            $auth->browserOnly();
        }
        $row = $this->owned($auth, $id);
        $background = $row['config']['background'] ?? null;
        if (!$background) {
            throw new ApiError(404, 'WIDGET_IMAGE_MISSING', 'У виджета нет фоновой фотографии.');
        }
        $path = Widgets::imagePath($auth->user['id'], $id, $background['version']);
        if (
            !is_file($path)
            || filesize($path) !== $background['bytes']
            || !hash_equals($background['sha256'], hash_file('sha256', $path) ?: '')
        ) {
            throw new ApiError(404, 'WIDGET_IMAGE_MISSING', 'Фоновая фотография недоступна.');
        }
        $etag = '"' . $background['version'] . '"';
        header('ETag: ' . $etag);
        header('Cache-Control: private, max-age=31536000, immutable');
        header('Content-Type: ' . $background['mime']);
        header('X-Content-Type-Options: nosniff');
        if ((new Request())->header('If-None-Match') === $etag) {
            http_response_code(304);
            exit;
        }
        header('Content-Length: ' . (string) $background['bytes']);
        readfile($path);
        exit;
    }
    public function data(Auth $auth, Request $request, string $id): array
    {
        $this->assertWidgetToken($auth);
        $widget = $this->owned($auth, $id);
        [$revision, $view] = $this->clientConfig($widget, $request);
        $config = $widget['config'];
        $legacy = $request->header('X-Widget-Renderer') !== (string) Widgets::RENDERER;
        $same = (int) $request->header('X-Widget-Revision') === $revision;
        $dataRevision = hash(
            'sha256',
            json_encode(
                [
                    Widgets::RENDERER,
                    $legacy,
                    $config['blocks'],
                    array_intersect_key($config['fields'], array_flip($config['blocks'])),
                ],
                JSON_THROW_ON_ERROR
            )
        );
        $now = time();
        $intervals = [];
        foreach ($config['blocks'] as $block) {
            $section = match ($block) {
                'group_rating' => 'rating',
                'mail', 'notifications' => $block,
                default => 'schedule',
            };
            $intervals[$section] = self::DATA_INTERVALS[$section];
        }
        $sameData = hash_equals($dataRevision, $request->header('X-Widget-Data-Revision'));
        $sectionHeader = $request->header('X-Widget-Data-Checked');
        $partial = !$legacy && $sectionHeader !== '';
        $checked = $partial && $sameData && strlen($sectionHeader) <= 256
            ? json_decode($sectionHeader, true)
            : [];
        $fetchedAt = $request->header('X-Widget-Data-Fetched-At');
        $checkedAt = $sameData && ctype_digit($fetchedAt) && (int) $fetchedAt <= $now ? (int) $fetchedAt : 0;
        $refreshAt = $checkedAt + min($intervals);
        $data = null;
        $dataChecked = [];
        if ($partial) {
            $due = [];
            $refreshAt = PHP_INT_MAX;
            foreach ($intervals as $section => $interval) {
                $at = $checked[$section] ?? 0;
                if (!is_int($at) || $at < 1 || $at > $now) {
                    $at = 0;
                }
                if ($now - $at >= $interval) {
                    $due[] = $section;
                }
                $dataChecked[$section] = $at;
            }
            if ($due) {
                $data = $this->dataFor($auth, $config, sections: $due);
            }
            foreach ($intervals as $section => $interval) {
                if ($data !== null && array_key_exists($section, $data)) {
                    $dataChecked[$section] = $now;
                }
                $refreshAt = min($refreshAt, max($now + min(60, $interval), $dataChecked[$section] + $interval));
            }
            $data = $data ?: null;
            $checkedAt = min($dataChecked);
        } elseif ($now >= $refreshAt) {
            try {
                $data = $this->dataFor($auth, $config, legacy: $legacy);
                $checkedAt = $now;
            } catch (ApiError) {
                // Older Scriptable clients expect a complete snapshot.
            }
            $refreshAt = $now + min($intervals);
        }
        return [
            'id' => $id,
            'configRevision' => $revision,
            'config' => $same ? null : $view,
            'backgroundVersion' => $config['background']['version'] ?? null,
            'backgroundUrl' => $config['background'] ? '/api/v1/widgets/' . $id . '/background?v=' . $config['background']['version'] : null,
            'timezone' => 'Europe/Moscow',
            'dataRevision' => $dataRevision,
            'dataCheckedAt' => $checkedAt,
            'dataFetched' => $data !== null,
            'data' => $data,
            'refreshAt' => $refreshAt,
            ...($partial ? ['dataChecked' => $dataChecked] : []),
        ];
    }
    public function config(Auth $auth, Request $request, string $id): array
    {
        $this->assertWidgetToken($auth);
        [$revision, $config] = $this->clientConfig($this->owned($auth, $id), $request);
        $version = $config['background']['version'] ?? null;
        return [
            'id' => $id,
            'configRevision' => $revision,
            'config' => (int) $request->header('X-Widget-Revision') === $revision ? null : $config,
            'backgroundVersion' => $version,
            'backgroundUrl' => $version ? '/api/v1/widgets/' . $id . '/background?v=' . $version : null,
        ];
    }
    private function clientConfig(array $widget, Request $request): array
    {
        $modern = $request->header('X-Widget-Renderer') === (string) Widgets::RENDERER;
        return [
            1_000_000_000 + 10 * $widget['revision'] + ($modern ? 2 : 1),
            $modern ? $widget['config'] : Widgets::legacyConfig($widget['config']),
        ];
    }
    public function preview(Auth $auth, Request $request): array
    {
        $auth->browserOnly();
        $config = Widgets::validate($request->body['config'] ?? []);
        return ['data' => $this->dataFor($auth, $config, true), 'timezone' => 'Europe/Moscow'];
    }
    private function dataFor(Auth $auth, array $config, bool $preview = false, bool $legacy = false, ?array $sections = null): array
    {
        $blocks = $config['blocks'];
        $groups = $config['fields'];
        $preferences = null;
        $data = [
            'schedule' => [],
            'rating' => null,
            'mail' => null,
            'mailUpdatedAt' => null,
            'notifications' => [],
        ];
        $scheduleBlocks = array_intersect($blocks, ['schedule_today', 'schedule_tomorrow', 'next_class', 'current_class']);
        if ($scheduleBlocks && ($sections === null || in_array('schedule', $sections, true))) {
            $enabled = [];
            foreach ($scheduleBlocks as $block) {
                foreach ($groups[$block] as $field => $active) {
                    if ($active) {
                        $enabled[$field] = true;
                    }
                }
            }
            try {
                $data['schedule'] = $this->schedule($auth, $enabled, $legacy && !empty($enabled['classType']), $preferences, $preview);
            } catch (ApiError $error) {
                if (!$preview && $sections === null) {
                    throw $error;
                }
                $data['unavailable'][] = 'schedule';
            }
        }
        if (in_array('group_rating', $blocks, true) && ($sections === null || in_array('rating', $sections, true))) {
            $rating = $this->ownRating($auth->user['id']);
            if ($rating !== null) {
                if (!$groups['group_rating']['average']) {
                    unset($rating['average']);
                }
                if (!$groups['group_rating']['absences']) {
                    unset($rating['absences']);
                }
                if (!$groups['group_rating']['date'] && !$groups['group_rating']['time']) {
                    unset($rating['updatedAt']);
                }
            }
            $data['rating'] = $rating;
        }
        if (in_array('mail', $blocks, true) && ($sections === null || in_array('mail', $sections, true))) {
            [$data['mail'], $data['mailUpdatedAt']] = $this->mailSnapshot($auth->user['id']);
        }
        if (in_array('notifications', $blocks, true) && ($sections === null || in_array('notifications', $sections, true))) {
            $preferences ??= $this->preferences($auth);
            $data['notifications'] = $this->recentNotifications($auth, $groups['notifications']['body'], $preferences);
        }
        if ($sections === null) {
            return $data;
        }
        if (in_array('mail', $sections, true)) {
            $sections[] = 'mailUpdatedAt';
        }
        if (!empty($data['unavailable'])) {
            $sections = array_diff($sections, $data['unavailable']);
        }
        return array_intersect_key($data, array_fill_keys($sections, true));
    }
    private function schedule(Auth $auth, array $fields, bool $lessonColors, ?array &$preferences, bool $allowStale): array
    {
        $zone = new \DateTimeZone('Europe/Moscow');
        $utc = new \DateTimeZone('UTC');
        $today = new \DateTimeImmutable('today', $zone);
        $from = $today->setTimezone($utc)->format('Y-m-d H:i:s');
        $to = $today->modify('+36 days')->setTimezone($utc)->format('Y-m-d H:i:s');
        $provider = ProviderFactory::make($auth);
        if ($provider instanceof BarsOfficialAdapter) {
            $result = $provider->getMySchedule($from, $to, true);
            $preferences ??= $this->preferences($auth);
            $result = ScheduleSubgroups::filter($result, $preferences['subgroups'] ?? []);
        } else {
            $result = $provider->getMySchedule($from, $to);
        }
        if (!$allowStale && (!empty($result->details['stale']) || $result->observedTime() === null)) {
            throw new ApiError(503, 'WIDGET_SCHEDULE_STALE', 'Свежие данные расписания пока недоступны.');
        }
        if ($lessonColors) {
            $preferences ??= $this->preferences($auth);
        }
        $colors = is_array($preferences['lessonColors'] ?? null) ? $preferences['lessonColors'] : [];
        $schedule = [];
        foreach ($result->items as $item) {
            if (
                !is_array($item)
                || ($item['status'] ?? '') === 'cancelled'
                || empty($item['start_at'])
                || empty($item['end_at'])
            ) {
                continue;
            }
            $start = new \DateTimeImmutable((string) $item['start_at'], $utc);
            $end = new \DateTimeImmutable((string) $item['end_at'], $utc);
            $lesson = [
                'title' => mb_substr((string) ($item['subject_title'] ?? $item['title'] ?? 'Занятие'), 0, 180),
                'start' => $start->format('c'),
                'end' => $end->format('c'),
                'day' => $start->setTimezone($zone)->format('Y-m-d'),
            ];
            if (!empty($fields['room'])) {
                $lesson['room'] = (string) ($item['room_title'] ?? $item['room_name'] ?? $item['room'] ?? $item['official_room_code'] ?? '');
            }
            if (!empty($fields['classType'])) {
                $lesson['type'] = (string) ($item['class_type'] ?? '');
            }
            if (!empty($fields['teacher'])) {
                $lesson['teacher'] = (string) ($item['teacher_name'] ?? '');
            }
            if ($lessonColors) {
                $lesson['color'] = $this->lessonColor($lesson['type'] ?? '', $colors);
            }
            $schedule[] = $lesson;
        }
        usort(
            $schedule,
            static fn(array $left, array $right): int => strcmp($left['start'], $right['start'])
        );
        return $schedule;
    }
    private function lessonColor(string $type, array $colors): string
    {
        $type = mb_strtolower(trim($type));
        $key = match (true) {
            preg_match('/^(?:лаб|лб\.?)/u', $type) === 1 => 'laboratory',
            preg_match('/^(?:практ|семинар|пр\.?)/u', $type) === 1 => 'practice',
            preg_match('/^(?:лек|лк\.?)/u', $type) === 1 => 'lecture',
            str_starts_with($type, 'конс') => 'consultation',
            str_contains($type, 'зач') || str_contains($type, 'экзам') || str_contains($type, 'аттеста') => 'assessment',
            default => 'other',
        };
        $defaults = [
            'lecture' => '#6479e6',
            'practice' => '#2d9d77',
            'laboratory' => '#b06ad3',
            'consultation' => '#cc8730',
            'assessment' => '#d35d76',
            'other' => '#658497',
        ];
        return $colors[$key] ?? $defaults[$key];
    }
    private function ownRating(string $user): ?array
    {
        $scope = GroupRating::scope($user);
        if (!$scope) {
            return null;
        }
        $card = GroupRating::card($scope, $user, GroupRatingReport::get($scope), []);
        if (!$card) {
            return null;
        }
        return [
            'place' => $card['position'] ?? null,
            'average' => $card['average'] ?? null,
            'absences' => $card['attendance']['total'] ?? null,
            'updatedAt' => $card['observedAt'] ?? null,
        ];
    }
    private function mailSnapshot(string $user): array
    {
        $idle = max(1, min(30, (int) Config::get('SESSION_IDLE_DAYS', '7')));
        $connections = DB::all(
            "SELECT c.session_id,c.ciphertext FROM mpei_mail_connections c JOIN user_sessions s ON s.id=c.session_id
            WHERE s.user_id=? AND s.revoked_at IS NULL AND s.expires_at>UTC_TIMESTAMP(6)
                AND s.last_seen_at>DATE_SUB(UTC_TIMESTAMP(6),INTERVAL $idle DAY) AND c.expires_at>UTC_TIMESTAMP(6)
            ORDER BY s.last_seen_at DESC LIMIT 10",
            [$user]
        );
        $mailboxes = [];
        foreach ($connections as $connection) {
            try {
                [$login] = MpeiMailConnections::credentials($connection);
                $mailboxes[MpeiMailConnections::mailboxKey($login)] = true;
            } catch (\RuntimeException | \JsonException | \SodiumException) {
                continue;
            }
        }
        if ($mailboxes) {
            $marks = implode(',', array_fill(0, count($mailboxes), '?'));
            $states = array_column(DB::all(
                "SELECT mailbox_key,unread_total,checked_at FROM mpei_mail_folders
                WHERE user_id=? AND folder='inbox' AND mailbox_key IN ($marks) AND unread_total IS NOT NULL",
                [$user, ...array_keys($mailboxes)]
            ), null, 'mailbox_key');
            foreach ($mailboxes as $key => $_) {
                if ($state = $states[$key] ?? null) {
                    return [
                        (int) $state['unread_total'],
                        isset($state['checked_at']) ? gmdate('c', strtotime($state['checked_at'] . ' UTC')) : null,
                    ];
                }
            }
        }
        return [null, null];
    }
    private function preferences(Auth $auth): array
    {
        $stored = DB::one('SELECT preferences FROM user_preferences WHERE user_id=?', [$auth->user['id']]);
        return json_decode($stored['preferences'] ?? '[]', true, 32, JSON_THROW_ON_ERROR) ?? [];
    }
    private function recentNotifications(Auth $auth, bool $withBody, array $preferences): array
    {
        $categories = Preferences::notificationSettings(is_array($preferences['notifications'] ?? null) ? $preferences['notifications'] : []);
        $bodyColumn = $withBody ? 'n.body,' : '';
        $rows = DB::all(
            "SELECT n.id,n.type,n.title,$bodyColumn n.created_at,n.related_type,n.related_id FROM notifications n
            WHERE n.recipient_user_id=? AND n.deleted_at IS NULL
                AND (n.expires_at IS NULL OR n.expires_at>UTC_TIMESTAMP(6)) AND n.type NOT IN ('mpei_mail','journal')
                AND " . Notices::materialVisible('n', 'n.recipient_user_id') . "
                AND " . Notices::controlVisible('n') . "
            ORDER BY n.created_at DESC,n.id DESC LIMIT 30",
            [$auth->user['id']]
        );
        $items = [];
        foreach ($rows as $row) {
            $preference = Notices::PREFERENCES[$row['type']] ?? (str_starts_with($row['type'], 'bars_') ? 'barsOther' : null);
            if ($preference !== null && empty($categories[$preference])) {
                continue;
            }
            $target = match ($row['related_type']) {
                'material' => $row['related_id'] ? '/materials/' . $row['related_id'] : '/library',
                'homework' => $row['related_id'] ? '/homework/' . $row['related_id'] : '/homework',
                default => Notices::destination($row)[0] ?? $this->notificationLink($row['type']),
            };
            $item = [
                'id' => $row['id'],
                'type' => $row['type'],
                'title' => $row['title'],
                'createdAt' => gmdate('c', strtotime($row['created_at'] . ' UTC')),
                'url' => $target,
            ];
            if ($withBody) {
                $item['body'] = $row['body'];
            }
            $items[] = $item;
            if (count($items) >= 8) {
                break;
            }
        }
        return $items;
    }
    private function notificationLink(string $type): string
    {
        return match ($type) {
            'bars_grade', 'bars_grade_change', 'bars_retake', 'bars_assessment' => '/grades',
            'bars_absence' => '/attendance',
            'schedule_change' => '/schedule',
            'mpei_mail' => '/mail',
            default => '/notifications',
        };
    }
    private function currentToken(string $user, bool $reveal = false): ?array
    {
        $columns = $reveal ? 'id,token_prefix,token_hash,widget_key_ciphertext' : 'id,token_prefix';
        return DB::one(
            "SELECT $columns FROM api_tokens WHERE user_id=? AND name=? AND revoked_at IS NULL AND expires_at IS NULL AND JSON_LENGTH(scopes)=1 AND JSON_CONTAINS(scopes,JSON_QUOTE(?)) ORDER BY created_at DESC LIMIT 1",
            [$user, self::TOKEN_NAME, self::TOKEN_SCOPE]
        );
    }
    private function assertWidgetToken(Auth $auth): void
    {
        if (
            !$auth->apiToken
            || $auth->apiToken['name'] !== self::TOKEN_NAME
            || json_decode($auth->apiToken['scopes'], true) !== [self::TOKEN_SCOPE]
        ) {
            throw new ApiError(403, 'WIDGET_TOKEN_REQUIRED', 'Для виджета нужен ключ доступа StudPulse Widgets.');
        }
    }
    private function owned(Auth $auth, string $id): array
    {
        $row = DB::one(
            'SELECT id,name,config,revision,disabled_at FROM scriptable_widgets WHERE id=? AND user_id=?',
            [$id, $auth->user['id']]
        );
        if (!$row) {
            throw new ApiError(404, 'WIDGET_NOT_FOUND', 'Виджет недоступен.');
        }
        if ($row['disabled_at'] !== null) {
            throw new ApiError(410, 'WIDGET_REVOKED', 'Виджет удалён.');
        }
        $row['config'] = Widgets::validate(json_decode($row['config'], true, 32, JSON_THROW_ON_ERROR));
        $row['revision'] = (int) $row['revision'];
        return $row;
    }
}
