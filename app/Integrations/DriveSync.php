<?php
declare(strict_types=1);
namespace StudPulse\Integrations;
use StudPulse\Database\DB;
use StudPulse\Domain\Input;
use StudPulse\Bars\BarsOfficialAdapter;
use StudPulse\Config;
use StudPulse\Domain\JournalScope;
use StudPulse\Http\{ApiError, Request};
use StudPulse\Security\Auth;
/**
 * Управляет подключением общей папки, очередью синхронизации, восстановлением и разрешением конфликтов.
 */
final class DriveSync
{
    public const DELETE_REVIEW = ['DRIVE_DELETE_UNCONFIRMED', 'DRIVE_DELETE_ACCESS', 'DRIVE_DELETE_MOVED'];
    public const FOLDER = 'application/vnd.google-apps.folder';
    public const FIELDS = 'id,name,description,mimeType,parents,trashed,ownedByMe,version,headRevisionId,modifiedTime,size,sha256Checksum,appProperties,capabilities(canEdit,canAddChildren,canDownload)';
    public static function manager(Auth $auth): array
    {
        $auth->browserOnly();
        if (in_array($auth->membership['role'] ?? '', ['headman', 'deputy'], true)) {
            return $auth->membership;
        }
        try {
            $grant = $auth->journal();
        } catch (ApiError $error) {
            if (!in_array($error->errorCode, ['JOURNAL_ROLE_REQUIRED', 'BARS_LOGIN_REQUIRED'], true)) {
                throw $error;
            }
            $grant = [];
        }
        if (in_array($grant['role'] ?? '', ['headman', 'deputy'], true)) {
            return $grant;
        }
        throw new ApiError(403, 'DRIVE_SYNC_ROLE', 'Нужна подтверждённая роль старосты или заместителя');
    }
    public static function manages(string $user, array $scope): bool
    {
        $row = DB::one(
            "SELECT u.id,u.external_subject,u.provider,u.display_name,u.app_role,u.university_verified_at,u.status,u.created_at,EXISTS(
                SELECT 1 FROM group_memberships m WHERE m.user_id=u.id AND m.group_id=? AND m.term_id=?
                AND m.role IN ('headman','deputy') AND m.valid_from<=UTC_TIMESTAMP(6) AND m.valid_to>UTC_TIMESTAMP(6)
            ) AS manages_group FROM users u WHERE u.id=? AND u.status='active'",
            [$scope['group_id'], $scope['term_id'], $user]
        );
        if (!$row || $row['manages_group']) {
            return $row !== null;
        }
        unset($row['manages_group']);
        if (Config::get('BARS_PROVIDER_MODE') !== 'official' || $row['provider'] !== 'bars') {
            return false;
        }
        $auth = new Auth(new Request(), false);
        $auth->user = $row;
        try {
            $grant = (new BarsOfficialAdapter($auth, microtime(true) + 10))->verifiedJournal();
            if (!$grant || !in_array($grant['role'] ?? '', ['headman', 'deputy'], true)) {
                return false;
            }
            $group = JournalScope::resolve($grant);
            return $group['group_id'] === $scope['group_id'] && $group['term_id'] === $scope['term_id'];
        } catch (ApiError $error) {
            if ($error->status >= 500 || $error->errorCode === 'BARS_LOGIN_REQUIRED') {
                throw $error;
            }
            return false;
        }
    }
    public static function groupRoot(array $scope): ?array
    {
        return DB::one(
            'SELECT * FROM drive_sync_roots WHERE group_id=? AND term_id=? AND active=1 ORDER BY id LIMIT 1',
            [$scope['group_id'], $scope['term_id']]
        );
    }
    private static function rootAccount(array $root): ?array
    {
        $account = self::account($root['user_id']);
        return ($account['google_subject'] ?? null) === $root['account_key'] ? $account : null;
    }
    public static function account(string $user): ?array
    {
        return DB::one(
            'SELECT google_subject,scopes FROM google_connections WHERE user_id=? AND revoked_at IS NULL AND google_subject IS NOT NULL',
            [$user]
        );
    }
    public static function hasScope(?array $account): bool
    {
        return $account && in_array(GoogleDrive::SYNC_SCOPE, json_decode($account['scopes'], true) ?: [], true);
    }
    public static function id(mixed $id): string
    {
        if (!is_string($id) || !preg_match('/^[A-Za-z0-9_-]{1,160}$/D', $id)) {
            throw new ApiError(422, 'DRIVE_FOLDER_ID', 'Некорректный идентификатор Google Drive');
        }
        return $id;
    }
    public static function request(string $auth, string $method, string $path, array $query = [], ?array $body = null): array
    {
        return DriveHttp::request(
            $method,
            DriveHttp::API . $path . ($query ? '?' . http_build_query($query, '', '&', PHP_QUERY_RFC3986) : ''),
            $body === null ? [$auth] : [$auth, 'Content-Type: application/json'],
            $body === null ? null : json_encode($body, JSON_THROW_ON_ERROR)
        );
    }
    public function folders(Auth $auth): array
    {
        $scope = self::manager($auth);
        $root = self::groupRoot($scope);
        if ($root) {
            return [
                'items' => DriveLibraryTree::path($root, $root['folder_id']) ? [['id' => $root['folder_id'], 'name' => $root['folder_name']]] : [],
                'nextPageToken' => null,
            ];
        }
        $user = $auth->user['id'];
        $account = self::account($user);
        if (!self::hasScope($account)) {
            throw new ApiError(403, 'DRIVE_SYNC_SCOPE', 'Разрешите доступ для синхронизации папки');
        }
        $parent = self::id($_GET['parent'] ?? 'root');
        $token = Input::text($_GET, 'pageToken', 2000, false);
        $guard = ['user_id' => $user, 'account_key' => $account['google_subject']];
        $bearer = (new GoogleDrive())->bearerFor($user, $account['google_subject']);
        $metadata = static fn(string $id): ?array => self::request($bearer, 'GET', 'files/' . self::id($id), ['fields' => self::FIELDS])['json'] ?? null;
        if ($parent !== 'root' && !DriveLibraryTree::remoteAllowed($guard, $metadata($parent) ?? [], $metadata)) {
            throw new ApiError(404, 'DRIVE_FOLDER_MISSING', 'Папка недоступна в библиотеке.');
        }
        do {
            $reply = self::request(
                $bearer,
                'GET',
                'files',
                [
                    'q' => "'$parent' in parents and mimeType='" . self::FOLDER . "' and trashed=false and 'me' in owners",
                    'spaces' => 'drive',
                    'pageSize' => 100,
                    'fields' => 'nextPageToken,files(id,name,mimeType,appProperties)',
                    'orderBy' => 'name_natural',
                    ...$token === '' ? [] : ['pageToken' => $token],
                ]
            );
            $items = array_values(
                array_filter(
                    $reply['json']['files'] ?? [],
                    static fn(array $item): bool => !DriveLibraryTree::isDraw($guard, $item)
                )
            );
            $next = $reply['json']['nextPageToken'] ?? null;
            if ($next === $token) {
                throw new ApiError(502, 'DRIVE_METADATA', 'Google Drive не подтвердил следующую страницу.');
            }
            $token = $next ?? '';
        } while (!$items && $token !== '');
        return ['items' => $items, 'nextPageToken' => $next];
    }
    /**
     * Проверяет право управления группой и доступ к выбранной папке. Служебные папки Draw исключаются до
     * регистрации общего корня.
     */
    public function connect(Auth $auth, Request $request): array
    {
        $scope = self::manager($auth);
        $user = $auth->user['id'];
        $folder = self::id($request->body['folderId'] ?? null);
        if ($root = self::groupRoot($scope)) {
            if ($root['folder_id'] !== $folder) {
                throw new ApiError(409, 'DRIVE_GROUP_FOLDER', 'У группы уже подключена другая папка');
            }
            return ['id' => $root['id'], 'updated' => true];
        }
        $account = self::account($user);
        if (!self::hasScope($account)) {
            throw new ApiError(403, 'DRIVE_SYNC_SCOPE', 'Разрешите доступ для синхронизации папки');
        }
        $bearer = (new GoogleDrive())->bearerFor($user, $account['google_subject']);
        $meta = self::request($bearer, 'GET', 'files/' . $folder, ['fields' => self::FIELDS])['json'];
        $myDrive = self::request($bearer, 'GET', 'files/root', ['fields' => 'id'])['json']['id'] ?? null;
        if (
            !$myDrive
            || ($meta['id'] ?? null) !== $folder
            || $folder === $myDrive
            || ($meta['mimeType'] ?? '') !== self::FOLDER
            || !empty($meta['trashed'])
            || empty($meta['ownedByMe'])
            || empty($meta['capabilities']['canAddChildren'])
        ) {
            throw new ApiError(
                422,
                'DRIVE_FOLDER_ACCESS',
                'Выберите отдельную папку на своём Google Drive с правом записи'
            );
        }
        if (
            !DriveLibraryTree::remoteAllowed(
                ['user_id' => $user, 'account_key' => $account['google_subject']],
                $meta,
                static fn(string $id): ?array => self::request($bearer, 'GET', 'files/' . self::id($id), ['fields' => self::FIELDS])['json'] ?? null
            )
        ) {
            throw new ApiError(
                422,
                'DRIVE_DRAW_RESERVED',
                'Папку Draw и её вложенные папки нельзя подключить к библиотеке.'
            );
        }
        if (($request->body['confirmGroupImport'] ?? false) !== true) {
            throw new ApiError(
                422,
                'DRIVE_CONFIRM_IMPORT',
                'Подтвердите публикацию содержимого выбранной папки в учебной группе'
            );
        }
        $rootId = DB::transaction(
            static function () use ($user, $scope, $account, $folder, $meta): string {
                DB::one('SELECT id FROM academic_groups WHERE id=? FOR UPDATE', [$scope['group_id']]);
                if (self::groupRoot($scope)) {
                    throw new ApiError(409, 'DRIVE_GROUP_FOLDER', 'У группы уже подключена папка');
                }
                $row = DB::one(
                    'SELECT * FROM drive_sync_roots WHERE account_key=? AND folder_id=? FOR UPDATE',
                    [$account['google_subject'], $folder]
                );
                if (
                    $row
                    && ($row['user_id'] !== $user || $row['group_id'] !== $scope['group_id'] || $row['term_id'] !== $scope['term_id'])
                ) {
                    throw new ApiError(
                        409,
                        'DRIVE_FOLDER_IN_USE',
                        'Выберите другую папку для этой учебной группы и семестра'
                    );
                }
                $id = $row['id'] ?? DB::id();
                if ($row) {
                    DB::run(
                        'UPDATE drive_sync_roots SET active=1,folder_name=? WHERE id=?',
                        [mb_substr($meta['name'], 0, 255), $id]
                    );
                } else {
                    DB::run(
                        'INSERT INTO drive_sync_roots(id,user_id,group_id,term_id,account_key,folder_id,folder_name) VALUES(?,?,?,?,?,?,?)',
                        [
                            $id,
                            $user,
                            $scope['group_id'],
                            $scope['term_id'],
                            $account['google_subject'],
                            $folder,
                            mb_substr($meta['name'], 0, 255),
                        ]
                    );
                }
                return $id;
            }
        );
        return self::enqueue($rootId, $user, 'both', 'connection');
    }
    private static function root(Auth $auth): ?array
    {
        return self::groupRoot(self::manager($auth));
    }
    public function status(Auth $auth): array
    {
        try {
            $scope = self::manager($auth);
            // Для статуса не нужны курсор Drive и остальные служебные поля папки.
            $root = DB::one(
                'SELECT r.id,r.user_id,r.folder_name,r.folder_id,r.last_success_at,r.account_key,
                        c.google_subject,c.scopes
                 FROM drive_sync_roots r
                 LEFT JOIN google_connections c ON c.user_id=r.user_id AND c.revoked_at IS NULL
                 WHERE r.group_id=? AND r.term_id=? AND r.active=1 ORDER BY r.id LIMIT 1',
                [$scope['group_id'], $scope['term_id']]
            );
        } catch (ApiError $error) {
            if ($error->errorCode === 'DRIVE_SYNC_ROLE') {
                return ['available' => false];
            }
            throw $error;
        }
        $account = $root
            ? ($root['google_subject'] === $root['account_key'] ? $root : null)
            : self::account($auth->user['id']);
        $result = [
            'available' => true,
            'scopeGranted' => self::hasScope($account),
            'canAuthorize' => !$root || $root['user_id'] === $auth->user['id'],
            'folder' => null,
            'runs' => [],
            'issues' => [],
        ];
        if (!$root) {
            return $result;
        }
        $result['folder'] = [
            'name' => $root['folder_name'],
            'id' => $root['folder_id'],
            'lastSuccessAt' => $root['last_success_at'],
        ];
        $result['runs'] = DB::all(
            "SELECT id,direction,initiator,status,stage,progress,error_code,created_at,started_at,finished_at FROM drive_sync_runs
            WHERE root_id=? AND JSON_EXTRACT(progress,'$.logRemoved') IS NULL ORDER BY created_at DESC LIMIT 12",
            [$root['id']]
        );
        foreach ($result['runs'] as &$run) {
            $run = self::publicRun($run);
        }
        unset($run);
        $result['issues'] = DB::all(
            "SELECT id,name,state,error_code,material_id,local_file_id,base_file_id,remote_id,resolution FROM drive_sync_entries
            WHERE root_id=? AND state IN ('conflict','remote_missing','local_missing','blocked') ORDER BY state,name LIMIT 100",
            [$root['id']]
        );
        return $result;
    }
    public function events(Auth $auth, string $id): array
    {
        $root = self::root($auth);
        $run = $root ? DB::one(
            "SELECT id,direction,initiator,status,stage,progress,error_code,created_at,started_at,finished_at
            FROM drive_sync_runs WHERE id=? AND root_id=? AND JSON_EXTRACT(progress,'$.logRemoved') IS NULL",
            [$id, $root['id']]
        ) : null;
        if (!$run) {
            throw new ApiError(404, 'DRIVE_SYNC_RUN', 'Запуск синхронизации не найден');
        }
        return [
            'run' => self::publicRun($run),
            'items' => DB::all(
                "SELECT h.direction,h.event,h.name,h.created_at,
            COALESCE(h.error_code,CASE WHEN h.event='blocked' AND e.state='blocked' THEN e.error_code END) AS error_code
            FROM drive_sync_events h LEFT JOIN drive_sync_entries e ON e.id=h.entry_id
            WHERE h.run_id=? AND COALESCE(e.error_code,'')<>'DRIVE_DRAW_RESERVED' AND LOWER(TRIM(COALESCE(h.name,'')))<>'draw' ORDER BY h.id DESC LIMIT 100",
                [$id]
            ),
        ];
    }
    public function start(Auth $auth, Request $request): array
    {
        $root = self::root($auth) ?? throw new ApiError(409, 'DRIVE_SYNC_FOLDER', 'Подключите папку библиотеки');
        if (!self::hasScope(self::rootAccount($root))) {
            throw new ApiError(
                403,
                'DRIVE_SYNC_SCOPE',
                'Владелец подключения должен подтвердить доступ Google Drive'
            );
        }
        $direction = $request->body['direction'] ?? 'both';
        if (!in_array($direction, ['both', 'pull', 'push', 'check'], true)) {
            throw new ApiError(422, 'DRIVE_SYNC_DIRECTION', 'Выберите направление синхронизации');
        }
        return self::enqueue($root['id'], $auth->user['id'], $direction, 'manual');
    }
    public function deleteLog(Auth $auth, string $id): array
    {
        $root = self::root($auth) ?? throw new ApiError(404, 'DRIVE_SYNC_RUN', 'Запуск синхронизации не найден');
        return DB::transaction(
            static function () use ($id, $root): array {
                $run = DB::one(
                    'SELECT status FROM drive_sync_runs WHERE id=? AND root_id=? FOR UPDATE',
                    [$id, $root['id']]
                );
                if (!$run) {
                    throw new ApiError(404, 'DRIVE_SYNC_RUN', 'Запуск синхронизации не найден');
                }
                if (!in_array($run['status'], ['done', 'failed', 'cancelled'], true)) {
                    throw new ApiError(
                        409,
                        'DRIVE_SYNC_ACTIVE',
                        'Сначала остановите или дождитесь завершения синхронизации'
                    );
                }
                DB::run(
                    "UPDATE drive_sync_runs SET progress=JSON_OBJECT('logRemoved',1) WHERE id=?",
                    [$id]
                );
                DB::run('DELETE FROM drive_sync_events WHERE run_id=?', [$id]);
                return ['deleted' => true];
            }
        );
    }
    public function stop(Auth $auth, string $id): array
    {
        $root = self::root($auth) ?? throw new ApiError(404, 'DRIVE_SYNC_RUN', 'Запуск синхронизации не найден');
        $changed = DB::run(
            "UPDATE drive_sync_runs SET status='cancelled',error_code=NULL,finished_at=UTC_TIMESTAMP(6)
            WHERE id=? AND root_id=? AND status IN ('pending','running','retry','paused')",
            [$id, $root['id']]
        )->rowCount();
        if (!$changed && !DB::one('SELECT id FROM drive_sync_runs WHERE id=? AND root_id=?', [$id, $root['id']])) {
            throw new ApiError(404, 'DRIVE_SYNC_RUN', 'Запуск синхронизации не найден');
        }
        return ['cancelled' => (bool) $changed];
    }
    public function resolve(Auth $auth, Request $request, string $id): array
    {
        $choice = $request->body['choice'] ?? null;
        if (!is_string($choice)) {
            throw new ApiError(422, 'DRIVE_SYNC_RESOLUTION', 'Выберите действие для файла.');
        }
        return $this->queueResolution($auth, [$id], $choice, ($request->body['confirmed'] ?? false) === true);
    }
    public function resolveBatch(Auth $auth, Request $request): array
    {
        $ids = $request->body['ids'] ?? null;
        if (!is_array($ids) || !array_is_list($ids) || !$ids || count($ids) > 100) {
            throw new ApiError(422, 'DRIVE_SYNC_SELECTION', 'Выберите от 1 до 100 файлов.');
        }
        foreach ($ids as $id) {
            if (!is_string($id) || !preg_match('/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/iD', $id)) {
                throw new ApiError(422, 'DRIVE_SYNC_SELECTION', 'Список выбранных файлов некорректен.');
            }
        }
        $choice = $request->body['choice'] ?? 'delete_both';
        if (!in_array($choice, ['delete_both', 'detach_delete'], true)) {
            throw new ApiError(422, 'DRIVE_SYNC_RESOLUTION', 'Выберите действие.');
        }
        return $this->queueResolution(
            $auth,
            array_values(array_unique(array_map('strtolower', $ids))),
            $choice,
            ($request->body['confirmed'] ?? false) === true
        );
    }
    /**
     * Регистрирует выбранное пользователем разрешение конфликта. Явное подтверждение требуется для
     * операций, которые могут удалить удалённую копию.
     */
    private function queueResolution(Auth $auth, array $ids, string $choice, bool $confirmed): array
    {
        $root = self::root($auth) ?? throw new ApiError(409, 'DRIVE_SYNC_FOLDER', 'Подключите папку библиотеки');
        if ($choice === 'detach_delete') {
            return self::detachDeletion($root, $ids, $confirmed);
        }
        if (!self::hasScope(self::rootAccount($root))) {
            throw new ApiError(
                403,
                'DRIVE_SYNC_SCOPE',
                'Владелец подключения должен подтвердить доступ Google Drive'
            );
        }
        if ($choice === 'delete_both' && !$confirmed) {
            throw new ApiError(
                422,
                'DRIVE_SYNC_CONFIRM',
                'Подтвердите удаление файлов из StudPulse и Google Drive'
            );
        }
        $result = self::enqueue(
            $root['id'],
            $auth->user['id'],
            'both',
            'manual',
            prepare: static function () use ($root, $ids, $choice): void {
                $placeholders = implode(',', array_fill(0, count($ids), '?'));
                $args = [$root['id'], ...$ids];
                $entries = DB::all(
                    "SELECT state,resolution,upload_file_id FROM drive_sync_entries
            WHERE root_id=? AND id IN ($placeholders) ORDER BY id FOR UPDATE",
                    $args
                );
                $allowed = [
                    'conflict' => ['local', 'remote', 'delete_both'],
                    'remote_missing' => ['restore_both', 'delete_both'],
                    'local_missing' => ['restore_both', 'delete_both'],
                    'blocked' => ['retry'],
                ];
                if (count($entries) !== count($ids)) {
                    throw new ApiError(
                        409,
                        'DRIVE_SYNC_SELECTION',
                        'Часть выбранных файлов больше недоступна. Обновите список.'
                    );
                }
                foreach ($entries as $entry) {
                    if (
                        !in_array($choice, $allowed[$entry['state']] ?? [], true)
                        || $entry['resolution'] !== null && $entry['resolution'] !== $choice
                        || $entry['upload_file_id'] !== null
                    ) {
                        throw new ApiError(
                            409,
                            'DRIVE_SYNC_RESOLUTION',
                            'Состояние выбранных файлов изменилось. Обновите список.'
                        );
                    }
                }
                DB::run(
                    "UPDATE drive_sync_entries SET resolution=? WHERE root_id=? AND id IN ($placeholders)",
                    [$choice, ...$args]
                );
            }
        );
        return $result + ['queued' => count($ids)];
    }
    private static function enqueue(
        string $root,
        string $user,
        string $direction,
        string $initiator,
        ?\Closure $prepare = null,
        ?string $since = null,
    ): array {
        return DB::transaction(
            static function () use ($root, $user, $direction, $initiator, $prepare, $since): array {
                if (!DB::one('SELECT id FROM drive_sync_roots WHERE id=? AND active=1 FOR UPDATE', [$root])) {
                    throw new ApiError(409, 'DRIVE_SYNC_FOLDER', 'Папка библиотеки отключена');
                }
                if (
                    $since !== null
                    && DB::one(
                        "SELECT id FROM drive_sync_runs WHERE root_id=? AND initiator='schedule' AND created_at>=?",
                        [$root, $since]
                    )
                ) {
                    return [];
                }
                $active = DB::one(
                    "SELECT id,status FROM drive_sync_runs WHERE root_id=? AND status IN ('pending','running','retry','paused') ORDER BY created_at LIMIT 1",
                    [$root]
                );
                if ($active) {
                    if ($prepare) {
                        throw new ApiError(409, 'DRIVE_SYNC_BUSY', 'Дождитесь завершения текущей синхронизации');
                    }
                    return [...$active, 'existing' => true];
                }
                if ($prepare) {
                    $prepare();
                }
                $id = DB::id();
                DB::run(
                    "INSERT INTO drive_sync_runs(id,root_id,direction,initiator,status,progress,checkpoint)
                VALUES(?,?,?,?,'pending',JSON_OBJECT('requestedBy',?),JSON_OBJECT())",
                    [
                        $id,
                        $root,
                        $direction,
                        $initiator,
                        $user,
                    ]
                );
                return ['id' => $id, 'status' => 'pending'];
            }
        );
    }
    /**
     * Отбирает работу для очередного прохода. Обработка одной папки сериализуется, чтобы состояние
     * сканирования и записи файлов не расходились.
     */
    public static function tick(): ?array
    {
        DriveSyncWorker::requireRuntime();
        self::enqueueDaily();
        $repairs = DB::all(
            "SELECT DISTINCT r.id,r.user_id FROM drive_sync_repairs q JOIN drive_sync_roots r ON r.id=q.root_id AND r.active=1
            JOIN terms t ON t.id=r.term_id AND t.archived_at IS NULL AND UTC_DATE() BETWEEN t.begins_at AND t.ends_at
            JOIN google_connections c ON c.user_id=r.user_id AND c.google_subject=r.account_key AND c.revoked_at IS NULL
            WHERE q.next_at<=UTC_TIMESTAMP(6) AND JSON_CONTAINS(c.scopes,JSON_QUOTE(?))
            AND r.id=(SELECT MIN(peer.id) FROM drive_sync_roots peer WHERE peer.group_id=r.group_id AND peer.term_id=r.term_id AND peer.active=1)
            AND NOT EXISTS(SELECT 1 FROM drive_sync_runs run WHERE run.root_id=r.id AND run.status IN ('pending','running','retry','paused'))
            AND NOT EXISTS(SELECT 1 FROM drive_sync_runs run WHERE run.root_id=r.id AND run.initiator='repair'
                AND run.status='failed' AND run.finished_at>DATE_SUB(UTC_TIMESTAMP(6),INTERVAL 30 MINUTE))
            ORDER BY r.id LIMIT 20",
            [GoogleDrive::SYNC_SCOPE]
        );
        foreach ($repairs as $root) {
            try {
                self::enqueue($root['id'], $root['user_id'], 'repair', 'repair');
            } catch (ApiError $error) {
                if ($error->errorCode !== 'DRIVE_SYNC_FOLDER') {
                    throw $error;
                }
            }
        }
        $publications = DB::all(
            "SELECT r.id,r.user_id FROM drive_sync_roots r
            JOIN terms t ON t.id=r.term_id AND t.archived_at IS NULL AND UTC_DATE() BETWEEN t.begins_at AND t.ends_at
            JOIN google_connections c ON c.user_id=r.user_id AND c.google_subject=r.account_key AND c.revoked_at IS NULL
            WHERE r.active=1 AND JSON_CONTAINS(c.scopes,JSON_QUOTE(?))
            AND r.id=(SELECT MIN(peer.id) FROM drive_sync_roots peer WHERE peer.group_id=r.group_id AND peer.term_id=r.term_id AND peer.active=1)
            AND (EXISTS(SELECT 1 FROM drive_sync_entries e WHERE e.root_id=r.id AND e.resolution IS NOT NULL)
                OR EXISTS(SELECT 1 FROM materials m JOIN material_files f ON f.material_id=m.id AND f.file_status='available'
                WHERE m.drive_root_id=r.id AND m.deleted_at IS NULL AND NOT EXISTS(
                    SELECT 1 FROM drive_sync_versions v WHERE v.root_id=r.id AND v.file_id=f.id)
                AND NOT EXISTS(SELECT 1 FROM drive_sync_repairs q WHERE q.root_id=r.id AND q.file_id=f.id)))
            AND NOT EXISTS(SELECT 1 FROM drive_sync_runs run WHERE run.root_id=r.id
                AND (run.status IN ('pending','running','retry','paused') OR (run.initiator='upload' AND (run.error_code IS NOT NULL OR COALESCE(run.progress->>'$.delete_failed',0)>0)
                    AND run.created_at>DATE_SUB(UTC_TIMESTAMP(6),INTERVAL 30 MINUTE))))
            ORDER BY r.id LIMIT 20",
            [GoogleDrive::SYNC_SCOPE]
        );
        foreach ($publications as $root) {
            try {
                self::enqueue($root['id'], $root['user_id'], 'push', 'upload');
            } catch (ApiError $error) {
                if ($error->errorCode !== 'DRIVE_SYNC_FOLDER') {
                    throw $error;
                }
            }
        }
        $runs = DB::all(
            "SELECT id,root_id FROM drive_sync_runs WHERE status IN ('pending','running','retry','paused')
            AND (status<>'retry' OR COALESCE(JSON_UNQUOTE(JSON_EXTRACT(progress,'$.retryAt')),'')<=DATE_FORMAT(UTC_TIMESTAMP(),'%Y-%m-%d %H:%i:%s'))
            ORDER BY (status='pending') DESC,created_at,id LIMIT 20"
        );
        foreach ($runs as $run) {
            $result = self::process($run['root_id'], $run['id']);
            if ($result !== null) {
                return $result;
            }
        }
        $pending = DB::one(
            "SELECT r.id,r.user_id FROM drive_sync_roots r
            JOIN users u ON u.id=r.user_id AND u.status='active'
            JOIN terms t ON t.id=r.term_id AND t.archived_at IS NULL AND UTC_DATE() BETWEEN t.begins_at AND t.ends_at
            JOIN academic_groups g ON g.id=r.group_id AND g.archived_at IS NULL
            JOIN google_connections c ON c.user_id=r.user_id AND c.google_subject=r.account_key AND c.revoked_at IS NULL
            WHERE r.active=1 AND JSON_CONTAINS(c.scopes,JSON_QUOTE(?))
            AND r.id=(SELECT MIN(peer.id) FROM drive_sync_roots peer WHERE peer.group_id=r.group_id AND peer.term_id=r.term_id AND peer.active=1)
            AND EXISTS(SELECT 1 FROM drive_sync_entries e WHERE e.root_id=r.id AND " . DriveSyncWorker::UNLINKED_PENDING . ")
            AND NOT EXISTS(SELECT 1 FROM drive_sync_runs j WHERE j.root_id=r.id AND
                (j.status IN ('pending','running','retry','paused') OR
                 (j.initiator='recover' AND j.status='failed' AND j.finished_at>UTC_TIMESTAMP(6)-INTERVAL 30 MINUTE)))
            ORDER BY r.id LIMIT 1",
            [GoogleDrive::SYNC_SCOPE]
        );
        if ($pending) {
            try {
                $run = self::enqueue($pending['id'], $pending['user_id'], 'recover', 'recover');
            } catch (ApiError $error) {
                if ($error->errorCode !== 'DRIVE_SYNC_FOLDER') throw $error;
                return null;
            }
            return !empty($run['existing']) ? null : self::process($pending['id'], $run['id']);
        }
        return null;
    }
    public static function enqueueDaily(?\DateTimeImmutable $time = null): void
    {
        $due = self::dailySlot($time);
        $since = $due->setTime(0, 0)->setTimezone(new \DateTimeZone('UTC'))->format('Y-m-d H:i:s');
        $deadline = $due->setTimezone(new \DateTimeZone('UTC'))->format('Y-m-d H:i:s');
        $roots = DB::all(
            "SELECT r.id,r.user_id FROM drive_sync_roots r
                JOIN google_connections c ON c.user_id=r.user_id AND c.google_subject=r.account_key AND c.revoked_at IS NULL
                JOIN academic_groups g ON g.id=r.group_id AND g.archived_at IS NULL
                JOIN terms t ON t.id=r.term_id AND t.archived_at IS NULL AND UTC_DATE() BETWEEN t.begins_at AND t.ends_at
                WHERE r.active=1 AND JSON_CONTAINS(c.scopes,JSON_QUOTE(?)) AND r.next_at<=?
                AND r.id=(SELECT MIN(peer.id) FROM drive_sync_roots peer WHERE peer.group_id=r.group_id AND peer.term_id=r.term_id AND peer.active=1)
                AND NOT EXISTS(SELECT 1 FROM drive_sync_runs x WHERE x.root_id=r.id
                    AND ((x.initiator='schedule' AND x.created_at>=?) OR x.status IN ('pending','running','retry','paused')))
                ORDER BY r.id LIMIT 50",
            [GoogleDrive::SYNC_SCOPE, $deadline, $since]
        );
        foreach ($roots as $root) {
            try {
                self::enqueue($root['id'], $root['user_id'], 'both', 'schedule', since: $since);
            } catch (ApiError $error) {
                if ($error->errorCode !== 'DRIVE_SYNC_FOLDER') {
                    throw $error;
                }
            }
        }
    }
    public static function dailySlot(?\DateTimeImmutable $time = null): \DateTimeImmutable
    {
        $moscow = new \DateTimeZone('Europe/Moscow');
        $now = $time ? $time->setTimezone($moscow) : new \DateTimeImmutable('now', $moscow);
        $due = $now->setTime(22, 0);
        return $now < $due ? $due->modify('-1 day') : $due;
    }
    /**
     * Запрашивает восстановление локальных байтов для файла, который можно сопоставить с удалённой копией.
     */
    public static function queueRepair(array $file, array $material): bool
    {
        if ($material['visibility'] !== 'group' || $file['file_status'] !== 'available') {
            return false;
        }
        $root = self::groupRoot($material);
        if (!$root) {
            return false;
        }
        DB::run(
            'INSERT IGNORE INTO drive_sync_repairs(root_id,file_id) VALUES(?,?)',
            [$root['id'], $file['id']]
        );
        return true;
    }
    /**
     * Выполняет выбранное задание и переводит его в итоговое или повторяемое состояние в зависимости от
     * ошибки.
     */
    private static function process(string $root, string $id): ?array
    {
        $lock = 'drive-sync:' . $root;
        if (!(int) DB::one('SELECT GET_LOCK(?,0) AS acquired', [$lock])['acquired']) {
            return null;
        }
        try {
            // Пока ждали блокировку, другой процесс мог отложить повторную попытку.
            $run = DB::one(
                "SELECT r.progress,f.user_id FROM drive_sync_runs r JOIN drive_sync_roots f ON f.id=r.root_id
                WHERE r.id=? AND r.root_id=? AND r.status IN ('pending','running','retry','paused')
                AND (r.status<>'retry' OR COALESCE(r.progress->>'$.retryAt','')<=DATE_FORMAT(UTC_TIMESTAMP(),'%Y-%m-%d %H:%i:%s'))",
                [$id, $root]
            );
            if (!$run) {
                return null;
            }
            DB::run(
                "UPDATE drive_sync_runs SET status='running',started_at=COALESCE(started_at,UTC_TIMESTAMP(6)),error_code=NULL,progress=JSON_REMOVE(progress,'$.diagnostic')
                WHERE id=? AND status<>'cancelled'",
                [$id]
            );
            $deadline = microtime(true) + 14;
            $worker = new DriveSyncWorker(
                static function () use ($id, $deadline): void {
                    if ((DB::one('SELECT status FROM drive_sync_runs WHERE id=?', [$id])['status'] ?? '') !== 'running') {
                        throw new ApiError(503, 'DRIVE_CANCELLED', 'Синхронизация остановлена');
                    }
                    if (microtime(true) >= $deadline) {
                        throw new ApiError(503, 'DRIVE_YIELD', 'Следующий проход продолжит синхронизацию');
                    }
                }
            );
            try {
                $actor = json_decode($run['progress'], true, 16, JSON_THROW_ON_ERROR)['requestedBy'] ?? $run['user_id'];
                $worker->run($id, $actor);
            } catch (\Throwable $error) {
                $code = $error instanceof ApiError ? $error->errorCode : null;
                if ($code === 'DRIVE_YIELD') {
                    DB::run(
                        "UPDATE drive_sync_runs SET status='paused' WHERE id=? AND status='running'",
                        [$id]
                    );
                } elseif (in_array($code, ['DRIVE_NETWORK', 'DRIVE_QUOTA', 'PROVIDER_QUOTA', 'PROVIDER_UNAVAILABLE', 'PROVIDER_CIRCUIT_OPEN'], true)) {
                    self::retry($id);
                } elseif ($code !== 'DRIVE_CANCELLED') {
                    self::fail($id, $worker->diagnosticStep(), $error);
                }
            }
            $updated = DB::one('SELECT id,status,stage,progress,error_code FROM drive_sync_runs WHERE id=?', [$id]);
            return $updated ? self::publicRun($updated) : null;
        } finally {
            DB::run('SELECT RELEASE_LOCK(?)', [$lock]);
        }
    }
    private static function retry(string $id): void
    {
        DB::run(
            "UPDATE drive_sync_runs SET status='retry',
            progress=JSON_SET(progress,'$.retryAt',DATE_FORMAT(TIMESTAMPADD(MINUTE, 5, UTC_TIMESTAMP()),'%Y-%m-%d %H:%i:%s'))
            WHERE id=? AND status='running'",
            [$id]
        );
    }
    private static function fail(string $id, string $step, \Throwable $error): void
    {
        $detail = ['step' => $step];
        if ($error instanceof ApiError) {
            $code = $error->errorCode;
            $detail['message'] = $error->getMessage();
            foreach (['upstreamStatus', 'curlCode'] as $key) {
                if (is_int($error->details[$key] ?? null)) {
                    $detail[$key] = $error->details[$key];
                }
            }
        } elseif ($error instanceof \PDOException) {
            $number = (int) ($error->errorInfo[1] ?? 0);
            [$code, $detail['message']] = match ($number) {
                1054, 1146 => [
                    'DRIVE_DB_SCHEMA',
                    'Структура MySQL не соответствует версии StudPulse. Проверьте установку database/schema.sql.',
                ],
                1044, 1045, 1142, 1143 => ['DRIVE_DB_ACCESS', 'У пользователя MySQL нет необходимых прав.'],
                1205, 1213 => [
                    'DRIVE_DB_BUSY',
                    'Другая операция заняла записи в MySQL. Повторите синхронизацию.',
                ],
                default => [
                    'DRIVE_DB_ERROR',
                    'MySQL не выполнил операцию. Код MySQL указан в подробностях.',
                ],
            };
            $detail['mysqlCode'] = $number;
        } elseif ($error instanceof \JsonException) {
            $code = 'DRIVE_INVALID_STATE';
            $detail['message'] = 'Не удалось прочитать сохранённое состояние. Повторите запуск.';
        } else {
            $code = 'DRIVE_INTERNAL';
            $detail['message'] = 'Планировщик завершил шаг с внутренней ошибкой. Для диагностики найдите ID запуска в журнале сервера.';
        }
        $record = [
            'runId' => $id,
            'code' => $code,
            'step' => $step,
            'exception' => get_class($error),
            'file' => basename($error->getFile()),
            'line' => $error->getLine(),
        ];
        if (isset($detail['mysqlCode'])) {
            $record['mysqlCode'] = $detail['mysqlCode'];
        }
        error_log('StudPulse Drive sync: ' . json_encode($record, JSON_INVALID_UTF8_SUBSTITUTE));
        DB::run(
            "UPDATE drive_sync_runs SET status='failed',error_code=?,finished_at=UTC_TIMESTAMP(6),
            progress=JSON_SET(IF(JSON_TYPE(progress)='OBJECT',progress,JSON_OBJECT()),'$.diagnostic',CAST(? AS JSON))
            WHERE id=? AND status='running'",
            [
                $code,
                json_encode($detail, JSON_INVALID_UTF8_SUBSTITUTE | JSON_THROW_ON_ERROR),
                $id,
            ]
        );
    }
    private static function detachDeletion(array $root, array $ids, bool $confirmed): array
    {
        if (!$confirmed) {
            throw new ApiError(422, 'DRIVE_SYNC_CONFIRM', 'Подтвердите удаление локальной копии и отвязку файла.');
        }
        $materials = DB::transaction(
            static function () use ($root, $ids): array {
                if (
                    !DB::one(
                        'SELECT id FROM drive_sync_roots WHERE id=? AND active=1 FOR UPDATE',
                        [$root['id']]
                    )
                ) {
                    throw new ApiError(409, 'DRIVE_SYNC_FOLDER', 'Папка библиотеки отключена.');
                }
                if (
                    DB::one(
                        "SELECT id FROM drive_sync_runs WHERE root_id=? AND status IN ('pending','running','retry','paused') LIMIT 1",
                        [$root['id']]
                    )
                ) {
                    throw new ApiError(409, 'DRIVE_SYNC_BUSY', 'Дождитесь завершения текущей синхронизации.');
                }
                $placeholders = implode(',', array_fill(0, count($ids), '?'));
                $entries = DB::all(
                    "SELECT id,root_id,local_file_id,material_id,state,error_code,resolution FROM drive_sync_entries
            WHERE root_id=? AND id IN ($placeholders) ORDER BY id FOR UPDATE",
                    [$root['id'], ...$ids]
                );
                if (count($entries) !== count($ids)) {
                    throw new ApiError(409, 'DRIVE_SYNC_SELECTION', 'Обновите список файлов.');
                }
                $materials = [];
                foreach ($entries as $entry) {
                    if ($entry['state'] === 'archived' && $entry['error_code'] === 'DRIVE_DETACHED_DELETE') {
                        continue;
                    }
                    if (
                        $entry['state'] === 'archived'
                        || !in_array($entry['resolution'], [null, 'delete_both'], true)
                    ) {
                        throw new ApiError(409, 'DRIVE_CHANGED', 'Состояние файла изменилось. Обновите список.');
                    }
                    DriveSyncWorker::finishDeletion($entry, $root, null, true);
                    if ($entry['material_id']) {
                        $materials[] = $entry['material_id'];
                    }
                }
                return array_unique($materials);
            }
        );
        foreach ($materials as $material) {
            \StudPulse\Http\MaterialsController::releaseDeletedFiles($material);
        }
        return ['deleted' => count($ids)];
    }
    public static function outcome(array $progress): string
    {
        $count = static fn(array $keys): int => array_sum(array_map(static fn(string $key): int => (int) ($progress[$key] ?? 0), $keys));
        if (
            !$count(
                [
                    'blocked',
                    'copy_failed',
                    'conflict',
                    'remote_missing',
                    'local_missing',
                    'resolution_unavailable',
                    'repair_failed',
                    'delete_failed',
                ]
            )
        ) {
            return 'success';
        }
        return $count(
            [
                'imported_new',
                'imported_update',
                'sent_new',
                'sent_update',
                'restored_local',
                'restored_remote',
                'deleted_both',
                'copied_to_members',
                'repaired',
                'backed_up',
            ]
        ) ? 'partial' : 'errors';
    }
    private static function publicRun(array $run): array
    {
        $progress = json_decode($run['progress'], true, 16);
        $run['progress'] = is_array($progress) ? $progress : [];
        $run['error'] = $run['progress']['diagnostic'] ?? null;
        if ($run['status'] === 'done') {
            $run['outcome'] = self::outcome($run['progress']);
        }
        unset($run['progress']['requestedBy'], $run['progress']['diagnostic']);
        return $run;
    }
}
