<?php
declare(strict_types=1);
namespace StudPulse\Integrations;
use StudPulse\Config;
use StudPulse\Database\DB;
use StudPulse\Domain\{LibraryTracks, MaterialStorage, Notices};
use StudPulse\Http\ApiError;
use StudPulse\Security\{Auth, Crypto};
use StudPulse\Http\Request;
use StudPulse\Storage\{CurlUpload, UploadPart};
/**
 * Выполняет импорт, экспорт и сверку файлов общей библиотеки Google Drive с продолжением по сохранённому
 * шагу.
 */
final class DriveSyncWorker
{
    private const NATIVE = [
        'application/vnd.google-apps.document' => ['docx', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'],
        'application/vnd.google-apps.presentation' => ['pptx', 'application/vnd.openxmlformats-officedocument.presentationml.presentation'],
        'application/vnd.google-apps.spreadsheet' => ['xlsx', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'],
    ];
    private const CATEGORIES = ['materials' => 'Материалы', 'lectures' => 'Лекции', 'examples' => 'Примеры / ДЗ'];
    private array $root;
    private array $run;
    private array $progress;
    private string $bearer;
    private string $actor;
    private array $folderMetadata = [];
    // Подсказка только для перехода к индивидуальной проверке. Отсутствие связи не кешируем.
    private array $linkedRemovals = [];
    private const LINK_BATCH = 24;
    private const RECOVERY_BATCH = 6;
    public const UNLINKED_PENDING = "e.state='pending' AND e.material_id IS NULL AND e.local_file_id IS NULL
        AND e.base_file_id IS NULL AND e.remote_version IS NULL AND e.sha256 IS NULL AND e.synced_at IS NULL
        AND e.upload_file_id IS NULL AND e.upload_session IS NULL AND e.replaces_id IS NULL
        AND e.resolution IS NULL AND e.error_code IS NULL";
    private int $linkLimit = self::LINK_BATCH;
    private bool $drawPath = false;
    private string $step = 'prepare';
    public function __construct(private readonly \Closure $guard, private readonly ?\Closure $transport = null)
    {
    }
    public function diagnosticStep(): string
    {
        return $this->step;
    }
    public static function requireRuntime(): void
    {
        foreach (['curl', 'sodium', 'mbstring'] as $extension) {
            if (!extension_loaded($extension)) {
                throw new ApiError(
                    503,
                    'DRIVE_PHP_EXTENSION',
                    "В PHP планировщика отсутствует расширение $extension. Проверьте PHP_CLI_PATH и конфигурацию PHP CLI."
                );
            }
        }
    }
    /**
     * Продолжает задание с сохранённого шага. После операций фиксирует прогресс и проверяет, действуют ли
     * полномочия и разрешено ли продолжение прохода.
     */
    public function run(string $id, string $actor): void
    {
        $root = DB::one(
            'SELECT r.*,j.direction,j.initiator,j.stage,j.progress,j.checkpoint
             FROM drive_sync_runs j JOIN drive_sync_roots r ON r.id=j.root_id WHERE j.id=?',
            [$id]
        ) ?? throw new ApiError(409, 'DRIVE_ACCESS_CHANGED', 'Запуск или папка удалены');
        $this->run = ['id' => $id, 'direction' => $root['direction'], 'initiator' => $root['initiator']];
        $stage = $root['stage'];
        $progress = json_decode($root['progress'], true, 16, JSON_THROW_ON_ERROR);
        $state = json_decode($root['checkpoint'], true, 32, JSON_THROW_ON_ERROR);
        unset($root['direction'], $root['initiator'], $root['stage'], $root['progress'], $root['checkpoint']);
        $this->root = $root;
        $this->folderMetadata = $this->linkedRemovals = [];
        $this->linkLimit = self::LINK_BATCH;
        $this->drawPath = false;
        if (!is_array($progress) || !is_array($state)) {
            throw new ApiError(
                409,
                'DRIVE_CHECKPOINT',
                'Состояние запуска повреждено. Запустите синхронизацию заново.'
            );
        }
        $this->progress = $progress;
        ($this->guard)();
        $this->actor = $actor;
        $this->step = 'actor';
        if (!DriveSync::manages($this->actor, $this->root)) {
            throw new ApiError(
                403,
                'DRIVE_ACCESS_CHANGED',
                'У инициатора больше нет подтверждённых прав на библиотеку этой группы.'
            );
        }
        $this->step = 'owner';
        if ($this->actor !== $this->root['user_id'] && !DriveSync::manages($this->root['user_id'], $this->root)) {
            throw new ApiError(
                403,
                'DRIVE_ACCESS_CHANGED',
                'У владельца папки больше нет подтверждённых прав на библиотеку этой группы.'
            );
        }
        $this->step = 'connection';
        $this->verifyAccess();
        ($this->guard)();
        $this->step = 'oauth';
        $this->bearer = $this->transport ? '' : (new GoogleDrive())->bearerFor($this->root['user_id'], $this->root['account_key']);
        while ($stage !== 'done') {
            $this->step = $stage === 'start' ? 'folder' : $stage;
            ($this->guard)();
            [$stage, $state] = match ($stage) {
                'start' => $this->begin(),
                'plan' => $this->plan(),
                'seed_subjects' => $this->seedSubjects($state),
                'scan' => $this->scan($state),
                'changes' => $this->changes($state),
                'repair' => $this->repair($state),
                'recover_pending' => $this->recoverPending($state),
                'linked' => $this->linked($state),
                'export' => $this->export($state),
                'backup' => $this->backup($state),
                'copies' => $this->copies($state),
                default => throw new ApiError(
                    409,
                    'DRIVE_CHECKPOINT',
                    'Этап сохранённого запуска неизвестен. Запустите синхронизацию заново.'
                ),
            };
            $this->save($stage, $state);
        }
        $this->step = 'finalize';
        DB::transaction(
            function () use ($id, $state): void {
                if ((DB::one('SELECT status FROM drive_sync_runs WHERE id=? FOR UPDATE', [$id])['status'] ?? '') !== 'running') {
                    return;
                }
                if (!$this->checking() && !in_array($this->run['direction'], ['repair', 'recover'], true)) {
                    DB::run(
                        'UPDATE drive_sync_roots SET page_token=COALESCE(?,page_token),last_success_at=IF(?,UTC_TIMESTAMP(6),last_success_at) WHERE id=?',
                        [
                            $state['token'] ?? null,
                            (int) (DriveSync::outcome($this->progress) === 'success'),
                            $this->root['id'],
                        ]
                    );
                }
                DB::run(
                    "UPDATE drive_sync_runs SET status='done',finished_at=UTC_TIMESTAMP(6),error_code=NULL WHERE id=?",
                    [$id]
                );
            }
        );
    }
    private function verifyAccess(): void
    {
        $account = DB::one(
            "SELECT r.id,c.google_subject,c.scopes FROM drive_sync_roots r JOIN users u ON u.id=r.user_id AND u.status='active'
            LEFT JOIN google_connections c ON c.user_id=r.user_id AND c.revoked_at IS NULL
            JOIN academic_groups g ON g.id=r.group_id AND g.archived_at IS NULL
            JOIN terms t ON t.id=r.term_id AND t.archived_at IS NULL AND UTC_DATE() BETWEEN t.begins_at AND t.ends_at
            WHERE r.id=? AND r.active=1 AND r.id=(SELECT MIN(peer.id) FROM drive_sync_roots peer
                WHERE peer.group_id=r.group_id AND peer.term_id=r.term_id AND peer.active=1)",
            [$this->root['id']]
        );
        if (!$account) {
            throw new ApiError(403, 'DRIVE_ACCESS_CHANGED', 'Общая папка или учебный семестр больше не активны.');
        }
        if (($account['google_subject'] ?? '') !== $this->root['account_key']) {
            throw new ApiError(
                409,
                'GOOGLE_REAUTH_REQUIRED',
                'Владелец должен подтвердить доступ с Google-аккаунта, на котором подключена общая папка.'
            );
        }
        if (!DriveSync::hasScope($account)) {
            throw new ApiError(403, 'DRIVE_PERMISSION', 'Нужно разрешение для двусторонней синхронизации');
        }
    }
    private function save(string $stage, array $state): void
    {
        DB::run(
            "UPDATE drive_sync_runs SET stage=?,checkpoint=?,progress=? WHERE id=? AND status='running'",
            [
                $stage,
                json_encode($state, JSON_THROW_ON_ERROR),
                json_encode($this->progress, JSON_THROW_ON_ERROR),
                $this->run['id'],
            ]
        );
    }
    private function checking(): bool
    {
        return $this->run['direction'] === 'check';
    }
    private function pushes(): bool
    {
        return in_array($this->run['direction'], ['both', 'push', 'check'], true);
    }
    private function request(string $path, array $query = [], string $method = 'GET', ?array $body = null): array
    {
        ($this->guard)();
        $this->verifyAccess();
        return $this->transport ? ($this->transport)($method, DriveHttp::API . $path . '?' . http_build_query($query), $body, null) : DriveSync::request($this->bearer, $method, $path, $query, $body);
    }
    private function download(string $url, mixed $sink): array
    {
        ($this->guard)();
        $this->verifyAccess();
        return $this->transport ? ($this->transport)('GET', $url, null, $sink) : DriveHttp::request('GET', $url, [$this->bearer], null, $sink);
    }
    private function begin(): array
    {
        $reply = $this->metadata($this->root['folder_id']);
        $folder = $reply['json'];
        if (in_array($reply['status'], [404, 410], true) || !empty($folder['trashed'])) {
            throw new ApiError(
                409,
                'DRIVE_FOLDER_MISSING',
                'Google Drive не видит общую папку. Проверьте, доступна ли она владельцу и находится ли вне корзины.',
                ['upstreamStatus' => $reply['status']]
            );
        }
        if (($folder['mimeType'] ?? '') !== DriveSync::FOLDER || empty($folder['ownedByMe'])) {
            throw new ApiError(
                409,
                'DRIVE_FOLDER_ACCESS',
                'Google не подтвердил папку или право владельца на неё.',
                ['upstreamStatus' => $reply['status']]
            );
        }
        $reserved = false;
        if (
            !DriveLibraryTree::remoteAllowed(
                $this->root,
                $folder,
                fn(string $id) => $this->metadata($id)['json'] ?? null,
                static function () use (&$reserved): void {
                    $reserved = true;
                }
            )
        ) {
            if (!$reserved) {
                throw new ApiError(502, 'DRIVE_METADATA', 'Не удалось проверить родительскую папку.');
            }
            if (!$this->checking()) {
                DB::run(
                    'UPDATE drive_sync_roots SET folder_name=? WHERE id=?',
                    [mb_substr($folder['name'], 0, 255), $this->root['id']]
                );
                DriveLibraryTree::detachDraw($this->root, $folder['id']);
            }
            throw new ApiError(409, 'DRIVE_DRAW_RESERVED', 'Папка Draw предназначена только для блокнотов.');
        }
        if ($this->run['direction'] === 'recover') {
            return ['recover_pending', []];
        }
        if (!$this->checking()) {
            DriveLibraryTree::detachDraw($this->root);
            DB::run(
                'UPDATE drive_sync_roots SET folder_name=? WHERE id=?',
                [mb_substr($folder['name'], 0, 255), $this->root['id']]
            );
        }
        return [$this->checking() || $this->run['initiator'] === 'upload' ? 'plan' : 'repair', []];
    }
    private function plan(bool $seed = true): array
    {
        if (
            $seed
            && $this->run['initiator'] !== 'upload'
            && $this->pushes()
            && !$this->checking()
            && empty($this->root['subjects_seeded'])
        ) {
            $titles = LibraryTracks::subjectTitles($this->root['group_id'], $this->root['term_id'], $scheduleLoaded);
            if ($titles) {
                return [
                    'seed_subjects',
                    ['titles' => $titles, 'index' => 0, 'scheduleLoaded' => $scheduleLoaded],
                ];
            }
        }
        if ($this->run['direction'] === 'push') {
            return ['linked', []];
        }
        if ($this->root['tree_ready'] && $this->root['page_token']) {
            return ['changes', ['page' => $this->root['page_token']]];
        }
        $this->step = 'cursor';
        return $this->fullScan();
    }
    private function fullScan(): array
    {
        $token = $this->request('changes/startPageToken')['json']['startPageToken'] ?? null;
        if (!$token) {
            throw new ApiError(502, 'DRIVE_RESPONSE', 'Google Drive не выдал курсор изменений');
        }
        return [
            'scan',
            [
                'queue' => [['folder' => $this->root['folder_id']]],
                'page' => null,
                'index' => 0,
                'resume' => $token,
                'reindex' => true,
                'scanId' => DB::id(),
            ],
        ];
    }
    /**
     * Обходит дерево общей папки страницами. Состояние содержит очередь папок, токен страницы и текущую
     * позицию для безопасного продолжения.
     */
    private function scan(array $state): array
    {
        if (!$state['queue']) {
            if (isset($state['scanId']) && !$this->checking()) {
                DB::transaction(
                    function () use ($state): void {
                        DB::run(
                            'DELETE FROM drive_sync_folders WHERE root_id=? AND NOT(scan_id <=> ?)',
                            [$this->root['id'], $state['scanId']]
                        );
                        DB::run(
                            'UPDATE drive_sync_roots SET tree_ready=1,page_token=? WHERE id=?',
                            [$state['resume'], $this->root['id']]
                        );
                    }
                );
            }
            return [
                'changes',
                [
                    'page' => $state['resume'],
                    'index' => $state['resumeIndex'] ?? 0,
                    'reindex' => $state['reindex'] ?? false,
                ],
            ];
        }
        $queuedFolder = $state['queue'][0];
        $folder = DriveSync::id($queuedFolder['folder']);
        if (!isset($state['batch'])) {
            $node = $this->metadata($folder)['json'] ?? [];
            $reserved = false;
            if (
                !DriveLibraryTree::remoteAllowed(
                    $this->root,
                    $node,
                    fn(string $id) => $this->metadata($id)['json'] ?? null,
                    static function () use (&$reserved): void {
                        $reserved = true;
                    }
                )
            ) {
                if (!$reserved) {
                    throw new ApiError(502, 'DRIVE_METADATA', 'Не удалось проверить родительскую папку.');
                }
                if (!$this->checking()) {
                    DriveLibraryTree::detachDraw($this->root, $folder);
                }
                array_shift($state['queue']);
                $state['page'] = null;
                $state['index'] = 0;
                return ['scan', $state];
            }
            $reply = $this->request(
                'files',
                [
                    'q' => "'$folder' in parents and trashed=false",
                    'spaces' => 'drive',
                    'pageSize' => 40,
                    'fields' => 'nextPageToken,files(' . DriveSync::FIELDS . ')',
                    ...$state['page'] ? ['pageToken' => $state['page']] : [],
                ]
            );
            if ($reply['status'] !== 200) {
                throw new ApiError(502, 'DRIVE_RESPONSE', 'Не удалось прочитать папку');
            }
            $state['batch'] = $reply['json']['files'] ?? [];
            $state['next'] = $reply['json']['nextPageToken'] ?? null;
            // Пустая страница не требует промежуточной записи и повторного входа в scan().
            if ($state['batch']) {
                return ['scan', $state];
            }
        }
        $file = $state['batch'][$state['index']] ?? null;
        if (!$file) {
            if (!$state['next']) {
                array_shift($state['queue']);
            }
            $state['page'] = $state['next'];
            $state['index'] = 0;
            unset($state['batch'], $state['next']);
            return ['scan', $state];
        }
        $live = isset($file['parents'], $file['mimeType']) ? $file : $this->metadata($file['id'])['json'];
        if ($live && empty($live['trashed']) && in_array($folder, $live['parents'] ?? [], true)) {
            if ($live['mimeType'] === DriveSync::FOLDER) {
                if (!$this->checking()) {
                    DriveLibraryTree::remember($this->root, $live, $state['scanId'] ?? null);
                }
                if (!DriveLibraryTree::isDraw($this->root, $live)) {
                    $state['queue'][] = ['folder' => $live['id']];
                } elseif (!$this->checking()) {
                    DriveLibraryTree::detachDraw($this->root, $live['id']);
                }
            } else {
                $this->observe($live, notifyImport: isset($state['resumeIndex']));
            }
        }
        $state['index']++;
        return ['scan', $state];
    }
    /**
     * Сверяет изменения, полученные после последнего курсора Google Drive. При недействительном курсоре
     * возвращается к полному сканированию.
     */
    private function changes(array $state): array
    {
        if (!isset($state['batch'])) {
            $reply = $this->request(
                'changes',
                [
                    'pageToken' => $state['page'],
                    'pageSize' => 40,
                    'spaces' => 'drive',
                    'includeRemoved' => 'true',
                    'fields' => 'nextPageToken,newStartPageToken,changes(fileId,removed,file(id,name,mimeType,parents,trashed))',
                ]
            );
            if (in_array($reply['status'], [404, 410], true)) {
                return $this->fullScan();
            }
            if ($reply['status'] !== 200) {
                throw new ApiError(502, 'DRIVE_RESPONSE', 'Не удалось прочитать список изменений Drive.');
            }
            $page = $reply['json'] ?? [];
            $state['batch'] = $page['changes'] ?? [];
            $state['next'] = $page['nextPageToken'] ?? null;
            $state['token'] = $page['newStartPageToken'] ?? null;
            // Непустой пакет сохраняем до обработки первого изменения.
            if ($state['batch']) {
                return ['changes', $state];
            }
        }
        $index = $state['index'] ?? 0;
        $change = $state['batch'][$index] ?? null;
        if (!$change) {
            if ($state['next']) {
                return ['changes', ['page' => $state['next'], 'reindex' => $state['reindex'] ?? false]];
            }
            if (!$state['token']) {
                throw new ApiError(502, 'DRIVE_RESPONSE', 'Google Drive не вернул новый курсор');
            }
            return ['linked', ['token' => $state['token'], 'reindex' => $state['reindex'] ?? false]];
        }
        // Несвязанные удаления не меняют Drive или библиотеку. Проверяем непрерывную
        // группу одним чтением. Перед первым связанным объектом оставляем точку возобновления.
        $id = DriveSync::id($change['fileId']);
        if (!empty($change['removed']) && !isset($this->linkedRemovals[$id])) {
            $removed = [];
            for ($i = $index; $i < $index + 40 && !empty($state['batch'][$i]['removed']); ++$i) {
                $remote = $i === $index ? $id : DriveSync::id($state['batch'][$i]['fileId']);
                if ($remote === $this->root['folder_id']) break;
                $removed[] = $remote;
            }
            if (count($removed) > 1) {
                $ids = array_values(array_unique($removed));
                $marks = implode(',', array_fill(0, count($ids), '?'));
                $parameters = [$this->root['id'], ...$ids];
                $this->linkedRemovals = array_column(DB::all(
                    "SELECT remote_id FROM drive_sync_entries WHERE root_id=? AND remote_id IN ($marks)
                     UNION ALL SELECT remote_id FROM drive_sync_folders WHERE root_id=? AND remote_id IN ($marks)",
                    [...$parameters, ...$parameters]
                ), 'remote_id', 'remote_id');
                foreach ($removed as $remote) {
                    if (isset($this->linkedRemovals[$remote])) break;
                    unset($this->folderMetadata[$remote]);
                    ++$index;
                }
                if ($index !== ($state['index'] ?? 0)) {
                    $state['index'] = $index;
                    return ['changes', $state];
                }
            }
        }
        $state['index'] = $index + 1;
        if ($id === $this->root['folder_id']) {
            if (!empty($change['removed']) || !empty($change['file']['trashed'])) {
                throw new ApiError(409, 'DRIVE_FOLDER_MISSING', 'Общая папка больше недоступна в Google Drive.');
            }
            if (!$this->checking() && isset($change['file']['name'])) {
                DB::run(
                    'UPDATE drive_sync_roots SET folder_name=? WHERE id=?',
                    [mb_substr($change['file']['name'], 0, 255), $this->root['id']]
                );
            }
            return ['changes', $state];
        }
        $entry = $this->entry($id);
        $changeMetadata = $change['file'] ?? [];
        unset($this->folderMetadata[$id]);
        $knownFolder = DB::one(
            'SELECT restricted FROM drive_sync_folders WHERE root_id=? AND remote_id=?',
            [$this->root['id'], $id]
        );
        if ($knownFolder) {
            $state['reindex'] = true;
        }
        $live = empty($change['removed']) && ($entry || $knownFolder || $this->path($changeMetadata)) ? $this->metadata($id)['json'] : null;
        if (($live['mimeType'] ?? null) === DriveSync::FOLDER) {
            if (DriveLibraryTree::isDraw($this->root, $live)) {
                if (!$this->checking() && $this->path($live, true)) {
                    DriveLibraryTree::remember($this->root, $live, null);
                    DriveLibraryTree::detachDraw($this->root, $id);
                }
                return ['changes', $state];
            }
            $path = $this->path($live);
            if ($this->drawPath) {
                if (!$this->checking()) {
                    DriveLibraryTree::remember($this->root, $live, null);
                    DriveLibraryTree::detachDraw($this->root, $id);
                }
                return ['changes', $state];
            }
            if ($path !== null && empty($live['trashed'])) {
                if (!$this->checking()) {
                    DriveLibraryTree::remember($this->root, $live, null);
                }
                return [
                    'scan',
                    [
                        'queue' => [['folder' => $id]],
                        'page' => null,
                        'index' => 0,
                        'resume' => $state['page'],
                        'resumeIndex' => $state['index'],
                        'reindex' => $state['reindex'] ?? false,
                    ],
                ];
            }
            if (!$this->checking() && $knownFolder) {
                $this->forgetFolder($id);
            }
        } elseif ($live) {
            $this->observe($live, notifyImport: true);
        } elseif (
            $entry
            && !in_array(
                $entry['error_code'],
                [
                    'DRIVE_DRAW_RESERVED',
                    'DRIVE_DELETED_BOTH',
                    'DRIVE_DETACHED_DELETE',
                    ...DriveSync::DELETE_REVIEW,
                ],
                true
            )
            && $entry['resolution'] !== 'delete_both'
        ) {
            $this->issue($entry, 'remote_missing', 'pull');
        }
        if (!$this->checking() && !$live && $knownFolder) {
            $this->forgetFolder($id);
        }
        return ['changes', $state];
    }
    private function forgetFolder(string $id): void
    {
        unset($this->folderMetadata[$id]);
        DB::run(
            'DELETE FROM drive_sync_folders WHERE root_id=? AND remote_id=?',
            [$this->root['id'], $id]
        );
    }
    private function metadata(string $id): array
    {
        return $this->request(
            'files/' . DriveSync::id($id),
            ['fields' => DriveSync::FIELDS, 'supportsAllDrives' => 'true']
        );
    }
    private function repair(array $state): array
    {
        $queued = $this->run['direction'] === 'repair';
        $row = DB::one(
            $queued ? 'SELECT file_id AS id FROM drive_sync_repairs WHERE root_id=? AND file_id>? AND next_at<=UTC_TIMESTAMP(6) ORDER BY file_id LIMIT 1' : "SELECT f.id FROM materials m JOIN material_files f ON f.material_id=m.id
                WHERE m.group_id=? AND m.term_id=? AND m.visibility='group' AND m.deleted_at IS NULL AND f.file_status='available'
                AND f.id>? ORDER BY f.id LIMIT 1",
            [
                ...$queued ? [$this->root['id']] : [$this->root['group_id'], $this->root['term_id']],
                $state['cursor'] ?? '',
            ]
        );
        if (!$row) {
            return [$queued ? 'done' : 'plan', []];
        }
        $state['cursor'] = $row['id'];
        $local = $this->local($row['id']);
        if (
            !$local
            || $local['draw_excluded']
            || $local['deleted_at']
            || $local['file_status'] !== 'available'
            || $local['group_id'] !== $this->root['group_id']
            || $local['term_id'] !== $this->root['term_id']
            || $local['visibility'] !== 'group'
        ) {
            $this->clearRepair($row['id']);
            return ['repair', $state];
        }
        $this->event('checked', 'pull', null);
        if (
            MaterialStorage::available($local)
            && MaterialStorage::matches(MaterialStorage::path($local), $local)
        ) {
            $this->clearRepair($local['id']);
            return ['repair', $state];
        }
        try {
            $this->restoreBytes($local);
            $this->clearRepair($local['id']);
            $this->event('repaired', 'pull', $local['original_name']);
        } catch (ApiError $error) {
            if (
                in_array(
                    $error->errorCode,
                    ['DRIVE_YIELD', 'DRIVE_CANCELLED', 'DRIVE_NETWORK', 'DRIVE_QUOTA'],
                    true
                )
            ) {
                throw $error;
            }
            DB::run(
                'INSERT INTO drive_sync_repairs(root_id,file_id,next_at) VALUES(?,?,DATE_ADD(UTC_TIMESTAMP(6),INTERVAL 6 HOUR))
                AS pending ON DUPLICATE KEY UPDATE next_at=pending.next_at',
                [$this->root['id'], $local['id']]
            );
            $this->event('repair_failed', 'pull', $local['original_name'], null, $error->errorCode);
            if (in_array($error->errorCode, ['DRIVE_ACCESS_CHANGED', 'GOOGLE_REAUTH_REQUIRED'], true)) {
                throw $error;
            }
            if (
                $queued
                && in_array($error->errorCode, ['DRIVE_REPAIR_VERSION', 'DRIVE_REPAIR_UNAVAILABLE'], true)
            ) {
                $link = DB::one(
                    "SELECT remote_id,remote_version FROM drive_sync_entries WHERE root_id=? AND local_file_id=? AND state='synced' LIMIT 1",
                    [$this->root['id'], $local['id']]
                );
                if (
                    $link
                    && ($live = $this->metadata($link['remote_id'])['json'])
                    && $link['remote_version'] !== ($live['version'] ?? null)
                ) {
                    $this->observe($live);
                }
            }
        }
        return ['repair', $state];
    }
    private function clearRepair(string $id): void
    {
        DB::run(
            'DELETE FROM drive_sync_repairs WHERE root_id=? AND file_id=?',
            [$this->root['id'], $id]
        );
    }
    private function restoreBytes(array $local): void
    {
        $link = DB::one(
            'SELECT COALESCE(v.remote_id,e.remote_id) AS remote_id,v.revision_id
            FROM material_files f LEFT JOIN drive_sync_versions v ON v.root_id=? AND v.file_id=f.id
            LEFT JOIN drive_sync_entries e ON e.root_id=? AND e.material_id=f.material_id
                AND (e.local_file_id=f.id OR e.base_file_id=f.id OR (v.file_id IS NOT NULL AND e.sha256=f.checksum_sha256))
            WHERE f.id=? ORDER BY (e.base_file_id=f.id) DESC,(e.local_file_id=f.id) DESC LIMIT 1',
            [$this->root['id'], $this->root['id'], $local['id']]
        );
        $id = $link['remote_id'] ?? null;
        if (!$id) {
            throw new ApiError(
                404,
                'DRIVE_REPAIR_SOURCE',
                'Копия этой версии не связана с общей папкой Google Drive.'
            );
        }
        $remote = $this->metadata($id)['json'];
        $path = $remote ? $this->path($remote) : null;
        if (!$path || !empty($remote['trashed']) || $this->restrictedPath($path)) {
            throw new ApiError(
                404,
                'DRIVE_REPAIR_UNAVAILABLE',
                'Связанный файл отсутствует или находится вне подключённой папки.'
            );
        }
        $revision = $link['revision_id'] ?? null;
        $native = self::NATIVE[$remote['mimeType']] ?? null;
        if (($remote['capabilities']['canDownload'] ?? true) === false) {
            throw new ApiError(422, 'DRIVE_DOWNLOAD_BLOCKED', 'Google запретил скачивание.');
        }
        if ($this->sameBytes($remote, $local)) {
            $revision = null;
        }
        $url = DriveHttp::API . 'files/' . DriveSync::id($id);
        if ($revision && $revision !== ($remote['headRevisionId'] ?? null)) {
            $url .= '/revisions/' . DriveSync::id($revision) . '?alt=media';
        } elseif ($native) {
            $url .= '/export?mimeType=' . rawurlencode($native[1]);
        } else {
            if (isset($remote['sha256Checksum']) && !$this->sameBytes($remote, $local)) {
                throw new ApiError(409, 'DRIVE_REPAIR_VERSION', 'В Drive другая версия файла.');
            }
            $url .= '?alt=media';
        }
        $dir = Config::storage() . '/files';
        if (!is_dir($dir) && !@mkdir($dir, 0700, true) && !is_dir($dir)) {
            throw new ApiError(503, 'STORAGE', 'Хранилище недоступно');
        }
        $tmp = tempnam($dir, 'repair-');
        if ($tmp === false) {
            throw new ApiError(503, 'STORAGE', 'Не удалось создать временный файл');
        }
        try {
            $sink = @fopen($tmp, 'wb');
            if (!$sink) {
                throw new ApiError(503, 'STORAGE', 'Не удалось открыть временный файл');
            }
            try {
                $reply = $this->download($url, $sink);
            } finally {
                fclose($sink);
            }
            if ($reply['status'] !== 200) {
                throw new ApiError(404, 'DRIVE_REPAIR_UNAVAILABLE', 'Google не выдал содержимое версии.');
            }
            if (!MaterialStorage::matches($tmp, $local)) {
                throw new ApiError(
                    409,
                    'DRIVE_REPAIR_VERSION',
                    'Скачанная копия отличается от сохранённой версии.'
                );
            }
            $latest = $this->metadata($id)['json'];
            $this->folderMetadata = [];
            $latestPath = $latest ? $this->path($latest) : null;
            if (!$latestPath || !empty($latest['trashed']) || $this->restrictedPath($latestPath)) {
                throw new ApiError(
                    404,
                    'DRIVE_REPAIR_UNAVAILABLE',
                    'Связанный файл больше не доступен в общей папке.'
                );
            }
            $this->verifyAccess();
            DB::transaction(
                function () use ($local, $tmp): void {
                    if (
                        (DB::one(
                            'SELECT status FROM drive_sync_runs WHERE id=? FOR UPDATE',
                            [$this->run['id']]
                        )['status'] ?? '') !== 'running'
                    ) {
                        throw new ApiError(503, 'DRIVE_CANCELLED', 'Синхронизация остановлена');
                    }
                    $material = DB::one(
                        'SELECT deleted_at FROM materials WHERE id=? FOR UPDATE',
                        [$local['material_id']]
                    );
                    $file = DB::one('SELECT * FROM material_files WHERE id=? FOR UPDATE', [$local['id']]);
                    if (
                        !$material
                        || $material['deleted_at']
                        || !$file
                        || $file['file_status'] !== 'available'
                        || $file['storage_key'] !== $local['storage_key']
                        || $file['checksum_sha256'] !== $local['checksum_sha256']
                        || (int) $file['size_bytes'] !== (int) $local['size_bytes']
                    ) {
                        throw new ApiError(409, 'DRIVE_CHANGED', 'Файл изменился на сайте.');
                    }
                    chmod($tmp, 0600);
                    if (!@rename($tmp, MaterialStorage::path($file))) {
                        throw new ApiError(503, 'STORAGE', 'Не удалось восстановить файл в хранилище');
                    }
                }
            );
        } finally {
            if (is_file($tmp)) {
                unlink($tmp);
            }
        }
    }
    /**
     * Восстанавливает путь от удалённого элемента к подключённому корню. Служебная ветвь Draw, цикл и
     * повреждённая цепочка родителей прерывают сопоставление.
     */
    private function path(array $file, bool $allowTrashed = false): ?array
    {
        $this->drawPath = false;
        $parent = $file['parents'][0] ?? null;
        $names = $ids = [];
        while ($parent && $parent !== $this->root['folder_id']) {
            if (in_array($parent, $ids, true)) {
                return null;
            }
            $node = $this->folderMetadata[$parent] ??= $this->metadata($parent)['json'];
            if (DriveLibraryTree::isDraw($this->root, $node)) {
                $this->drawPath = true;
                return null;
            }
            if (($node['mimeType'] ?? '') !== DriveSync::FOLDER || !$allowTrashed && !empty($node['trashed'])) {
                return null;
            }
            $ids[] = $parent;
            $names[] = $node['name'];
            $parent = $node['parents'][0] ?? null;
        }
        return $parent ? ['names' => array_reverse($names), 'ids' => $ids] : null;
    }
    private function entry(string $remote): ?array
    {
        return DB::one(
            'SELECT * FROM drive_sync_entries WHERE root_id=? AND remote_id=?',
            [$this->root['id'], $remote]
        );
    }
    private function event(
        string $event,
        string $direction,
        ?string $name,
        ?string $entry = null,
        ?string $error = null,
    ): void {
        DB::run(
            "INSERT INTO drive_sync_events(run_id,entry_id,direction,event,name,error_code)
            SELECT id,?,?,?,?,? FROM drive_sync_runs WHERE id=? AND status='running'",
            [
                $entry,
                $direction,
                $event,
                $name,
                $error,
                $this->run['id'],
            ]
        );
        $this->progress[$event] = ($this->progress[$event] ?? 0) + 1;
    }
    private function issue(array $entry, string $state, string $direction, ?string $error = null): void
    {
        if (!$this->checking()) {
            DB::run(
                'UPDATE drive_sync_entries SET state=?,error_code=? WHERE id=?',
                [$state, $error, $entry['id']]
            );
        }
        $this->event($state, $direction, $entry['name'], $entry['id'], $error);
    }
    private function fileName(array $file): string
    {
        $name = trim(preg_replace('~[\x00-\x1F\x7F/\\\\]~u', '_', (string) ($file['name'] ?? '')) ?? '');
        $name = mb_substr($name === '' ? 'Файл' : $name, 0, 230);
        $native = self::NATIVE[$file['mimeType'] ?? ''] ?? null;
        return $native ? $name . '.' . $native[0] : $name;
    }
    /**
     * Сопоставляет увиденный удалённый файл с локальной записью и базовой версией. Выбирает импорт, сверку
     * или состояние конфликта по фактическому состоянию обеих копий.
     */
    private function observe(array $file, bool $notifyImport = false): void
    {
        $entry = $this->entry($file['id']);
        if (DriveLibraryTree::isDraw($this->root, $file)) {
            if ($entry && !$this->checking()) {
                DriveLibraryTree::detachDraw($this->root, $file['id']);
            }
            return;
        }
        if (
            in_array(
                $entry['error_code'] ?? null,
                [
                    'DRIVE_DELETED_BOTH',
                    'DRIVE_DETACHED_DELETE',
                    'DRIVE_DRAW_RESERVED',
                    ...DriveSync::DELETE_REVIEW,
                ],
                true
            )
            || ($entry['resolution'] ?? null) === 'delete_both'
        ) {
            return;
        }
        $path = $this->path($file);
        if ($this->drawPath) {
            if ($entry && !$this->checking()) {
                DriveLibraryTree::detachDraw($this->root, $file['id']);
            }
            return;
        }
        if (!$path || !empty($file['trashed'])) {
            if ($entry) {
                $this->issue($entry, 'remote_missing', 'pull');
            }
            return;
        }
        if ($this->restrictedPath($path)) {
            if ($entry) {
                $this->issue($entry, 'blocked', 'pull', 'DRIVE_SUBGROUP_FOLDER');
            }
            return;
        }
        if (
            $entry
            && $entry['material_id']
            && !$this->checking()
            && $entry['state'] !== 'archived'
            && $entry['error_code'] !== 'DRIVE_ARCHIVED_EDIT'
            && ($entry['parent_id'] !== $file['parents'][0] || !DB::one(
                'SELECT 1 FROM materials WHERE id=? AND drive_root_id=? AND drive_parent_id=?',
                [$entry['material_id'], $this->root['id'], $file['parents'][0]]
            ))
        ) {
            DB::run(
                'UPDATE drive_sync_entries SET parent_id=? WHERE id=?',
                [$file['parents'][0], $entry['id']]
            );
            DB::run(
                'UPDATE materials SET drive_root_id=?,drive_parent_id=? WHERE id=?',
                [$this->root['id'], $file['parents'][0], $entry['material_id']]
            );
        }
        if (
            $entry
            && ($entry['state'] === 'archived' || $entry['error_code'] === 'DRIVE_ARCHIVED_EDIT')
            && !$entry['resolution']
        ) {
            if ($this->matchesBaseline($file, $entry)) {
                if (
                    !$this->checking()
                    && ($entry['state'] !== 'archived' || $entry['remote_version'] !== ($file['version'] ?? null))
                ) {
                    DB::run(
                        "UPDATE drive_sync_entries SET state='archived',remote_version=?,remote_modified_at=?,error_code=NULL WHERE id=? AND resolution IS NULL",
                        [$file['version'] ?? null, $file['modifiedTime'] ?? null, $entry['id']]
                    );
                }
            } elseif ($entry['remote_version'] !== ($file['version'] ?? null)) {
                $this->issue($entry, 'conflict', 'pull', 'DRIVE_ARCHIVED_EDIT');
            }
            return;
        }
        if ($entry && $entry['upload_file_id']) {
            return;
        }
        $name = $this->fileName($file);
        if ($entry && $entry['material_id'] && $entry['remote_version'] !== ($file['version'] ?? null)) {
            $current = $this->local($entry['local_file_id']);
            if ($current && !$this->publishable($current)) {
                $this->issue($entry, 'blocked', 'pull', 'DRIVE_SUBGROUP_FOLDER');
                return;
            }
        }
        $this->event('checked', 'pull', null);
        if (empty($entry['material_id']) && isset($file['appProperties']['studpulse'])) {
            $adopted = $this->adoptCopy($file, $name);
            if (!$adopted) {
                if ($entry) {
                    $this->issue($entry, 'blocked', 'pull', 'DRIVE_COPY_UNVERIFIED');
                } else {
                    $this->event('duplicate', 'pull', $name);
                }
                return;
            }
            $entry = $adopted;
        }
        if (
            $entry
            && ($entry['resolution'] || $entry['state'] === 'synced' && $entry['remote_version'] !== null && $entry['remote_version'] === ($file['version'] ?? null))
        ) {
            if (!$this->checking() && $entry['base_file_id'] && !$entry['resolution']) {
                DB::run(
                    'UPDATE drive_sync_versions SET remote_id=?,revision_id=COALESCE(?,revision_id)
                    WHERE root_id=? AND file_id=? AND remote_id IS NULL',
                    [
                        $file['id'],
                        $file['headRevisionId'] ?? null,
                        $this->root['id'],
                        $entry['base_file_id'],
                    ]
                );
            }
            $this->event('duplicate', 'pull', $name, $entry['id']);
            return;
        }
        if ($entry && $entry['material_id']) {
            $local = $this->local($entry['local_file_id']);
            if (!$local || $local['deleted_at'] || $local['file_status'] === 'deleted') {
                $this->issue($entry, 'local_missing', 'pull');
                return;
            }
            if ($this->reconcileIdentical($entry, $file, $local)) {
                return;
            }
            if ($entry['remote_version'] !== null && $entry['sha256'] !== $local['checksum_sha256']) {
                if (!$this->matchesBaseline($file, $entry)) {
                    $this->issue($entry, 'conflict', 'pull');
                }
                return;
            }
        }
        if (($entry['state'] ?? null) === 'alias' && !$this->checking()) {
            DB::run(
                "UPDATE drive_sync_entries SET state='pending',remote_version=NULL WHERE id=?",
                [$entry['id']]
            );
            $entry = $this->entry($file['id']);
        }
        if ($this->checking()) {
            $this->event($entry ? 'updated_remote' : 'new_remote', 'pull', $name, $entry['id'] ?? null);
            return;
        }
        $this->event(
            $entry && $entry['material_id'] ? 'updated_remote' : 'new_remote',
            'pull',
            $name,
            $entry['id'] ?? null
        );
        $this->pull($file, $path, $entry, notifyImport: $notifyImport);
    }
    private function adoptCopy(array $file, string $name): ?array
    {
        $copy = DB::one(
            'SELECT c.material_file_id,c.sha256 FROM google_drive_copies c WHERE c.drive_id=? AND c.recipient_user_id=? AND c.account_key=?',
            [$file['id'], $this->root['user_id'], $this->root['account_key']]
        );
        $local = $this->local($copy['material_file_id'] ?? null);
        if (!$local || !$this->publishable($local) || !$this->sameBytes($file, $local)) {
            return null;
        }
        if ($this->checking()) {
            return null;
        }
        $entry = $this->register($file, $name, $local);
        $this->synced($entry['id'], $file, $local, 'push');
        return $this->entry($file['id']);
    }
    private function register(array $file, string $name, ?array $local = null): array
    {
        DB::run(
            'INSERT IGNORE INTO drive_sync_entries(id,root_id,remote_id,parent_id,material_id,local_file_id,name,mime_type) VALUES(?,?,?,?,?,?,?,?)',
            [
                DB::id(),
                $this->root['id'],
                $file['id'],
                $file['parents'][0] ?? null,
                $local['material_id'] ?? null,
                $local['id'] ?? null,
                $name,
                $file['mimeType'] ?? null,
            ]
        );
        return $this->entry($file['id']) ?? throw new ApiError(409, 'DRIVE_SYNC_LINK', 'Связь файла уже используется');
    }
    private function matchesBaseline(array $remote, array $entry): bool
    {
        if ($this->sameBytes($remote, ['checksum_sha256' => $entry['sha256'], 'size_bytes' => $entry['size_bytes']])) {
            return true;
        }
        if (
            isset($remote['sha256Checksum'])
            || empty($remote['headRevisionId'])
            || empty($entry['base_file_id'])
        ) {
            return false;
        }
        $version = DB::one(
            'SELECT revision_id FROM drive_sync_versions WHERE root_id=? AND file_id=? AND remote_id=?',
            [$this->root['id'], $entry['base_file_id'], $remote['id']]
        );
        return ($version['revision_id'] ?? null) === $remote['headRevisionId'];
    }
    private function reconcileIdentical(array $entry, array $remote, array $local): bool
    {
        if (
            !$this->publishable($local)
            || $local['deleted_at']
            || $local['file_status'] !== 'available'
            || !$this->sameBytes($remote, $local)
            || !MaterialStorage::available($local)
        ) {
            return false;
        }
        if (
            !$this->checking()
            && ($entry['state'] !== 'synced' || $entry['remote_version'] !== ($remote['version'] ?? null) || $this->dirty($entry, $local))
        ) {
            DB::transaction(
                function () use ($entry, $remote, $local): void {
                    $this->verifyAccess();
                    DB::one('SELECT id FROM users WHERE id=? FOR UPDATE', [$local['owner_user_id']]);
                    DB::one('SELECT id FROM materials WHERE id=? FOR UPDATE', [$local['material_id']]);
                    $row = DB::one(
                        'SELECT local_file_id,remote_version,resolution FROM drive_sync_entries WHERE id=? FOR UPDATE',
                        [$entry['id']]
                    );
                    $current = $this->local($row['local_file_id'] ?? null);
                    if (
                        !$current
                        || $current['id'] !== $local['id']
                        || $row['remote_version'] !== $entry['remote_version']
                        || $row['resolution'] !== null
                        || !$this->publishable($current)
                        || $current['deleted_at']
                        || $current['file_status'] !== 'available'
                        || !$this->sameBytes($remote, $current)
                    ) {
                        throw new ApiError(503, 'DRIVE_CHANGED', 'Файл изменился на сайте');
                    }
                    $this->synced($entry['id'], $remote, $current, $entry['last_direction'] ?? 'pull');
                }
            );
        }
        $this->event('duplicate', 'pull', $entry['name'], $entry['id']);
        return true;
    }
    private function sameBytes(array $remote, array $local): bool
    {
        $sha = $remote['sha256Checksum'] ?? null;
        $localSha = $local['checksum_sha256'] ?? null;
        return is_string($sha) && is_string($localSha) && preg_match('/^[a-f0-9]{64}$/iD', $sha) && (!isset($remote['size'], $local['size_bytes']) || (string) $local['size_bytes'] === (string) $remote['size']) && hash_equals($localSha, strtolower($sha));
    }
    private const LOCAL_FIELDS = "f.*,m.owner_user_id,m.group_id,m.term_id,m.visibility,m.title,m.description,
        m.category,m.deleted_at,m.drive_root_id,m.drive_parent_id,m.library_variant,
        COALESCE(s.title,m.course_title) AS subject_title,
        EXISTS(SELECT 1 FROM drive_sync_entries x WHERE x.material_id=m.id AND x.error_code='DRIVE_DRAW_RESERVED') AS draw_excluded,
        EXISTS(SELECT 1 FROM material_lessons ml JOIN class_meetings cm ON cm.id=ml.meeting_id
            WHERE ml.material_id=m.id AND cm.subgroup_id IS NOT NULL) AS limited";
    private const LOCAL_TABLES = 'material_files f JOIN materials m ON m.id=f.material_id LEFT JOIN subjects s ON s.id=m.subject_id';
    private function local(?string $id): ?array
    {
        return $id ? DB::one(
            'SELECT ' . self::LOCAL_FIELDS . ' FROM ' . self::LOCAL_TABLES . ' WHERE f.id=?',
            [$id]
        ) : null;
    }
    private function publishable(array $local): bool
    {
        return !$local['draw_excluded'] && ($local['owner_user_id'] === $this->root['user_id'] || $local['drive_root_id'] === $this->root['id']) && $local['group_id'] === $this->root['group_id'] && $local['term_id'] === $this->root['term_id'] && $local['visibility'] === 'group' && $local['library_variant'] === null && !$local['limited'];
    }
    private function localMetadata(array $local): string
    {
        return hash(
            'sha256',
            json_encode(
                [
                    $local['title'],
                    $local['description'],
                    $local['category'],
                    $local['subject_title'],
                    $local['original_name'],
                ],
                JSON_THROW_ON_ERROR
            )
        );
    }
    private function dirty(array $entry, array $local): bool
    {
        return $entry['sha256'] !== $local['checksum_sha256'] || $entry['local_metadata'] !== $this->localMetadata($local);
    }
    private function synced(string $id, array $file, array $local, string $direction): void
    {
        DB::run(
            'INSERT INTO drive_sync_versions(root_id,file_id,remote_id,revision_id) VALUES(?,?,?,?)
            AS incoming ON DUPLICATE KEY UPDATE remote_id=incoming.remote_id,revision_id=incoming.revision_id',
            [$this->root['id'], $local['id'], $file['id'], $file['headRevisionId'] ?? null]
        );
        DB::run(
            'UPDATE materials SET drive_root_id=?,drive_parent_id=? WHERE id=?',
            [$this->root['id'], $file['parents'][0], $local['material_id']]
        );
        DB::run(
            "UPDATE drive_sync_entries SET parent_id=?,material_id=?,local_file_id=?,base_file_id=?,name=?,mime_type=?,size_bytes=?,sha256=?,
            local_metadata=?,remote_version=?,remote_modified_at=?,synced_at=UTC_TIMESTAMP(6),last_direction=?,state='synced',resolution=NULL,error_code=NULL WHERE id=?",
            [
                $file['parents'][0] ?? null,
                $local['material_id'],
                $local['id'],
                $local['id'],
                $local['original_name'],
                $local['mime_type'],
                $local['size_bytes'],
                $local['checksum_sha256'],
                $this->localMetadata($local),
                $file['version'] ?? null,
                $file['modifiedTime'] ?? null,
                $direction,
                $id,
            ]
        );
    }
    private function placement(array $path): array
    {
        $category = 'materials';
        foreach ($path['names'] as $name) {
            $key = array_search(mb_strtolower($name), array_map('mb_strtolower', self::CATEGORIES), true);
            if ($key !== false) {
                $category = $key;
            }
        }
        $subject = $path['names'][0] ?? null;
        if (
            $subject !== null
            && in_array(mb_strtolower($subject), array_map('mb_strtolower', self::CATEGORIES), true)
        ) {
            $subject = null;
        }
        return [$category, $subject === null ? null : mb_substr($subject, 0, 240)];
    }
    private function restrictedPath(array $path): bool
    {
        if (!$path['ids']) {
            return false;
        }
        $places = implode(',', array_fill(0, count($path['ids']), '?'));
        return (bool) DB::one(
            "SELECT 1 FROM google_drive_folders WHERE user_id=? AND account_key=? AND folder_key LIKE 'teacher:%'
            AND drive_id IN ($places) LIMIT 1",
            [$this->root['user_id'], $this->root['account_key'], ...$path['ids']]
        );
    }
    /**
     * Принимает удалённые байты, сверяет принадлежность и контрольные данные, затем создаёт или обновляет
     * локальную версию материала.
     */
    private function pull(array $file, array $path, ?array $entry, bool $recover = false, bool $notifyImport = false): void
    {
        $name = $this->fileName($file);
        $entry ??= $this->register($file, $name);
        $local = null;
        if ($entry['material_id'] && !$local = $this->local($entry['local_file_id'])) {
            $this->issue($entry, 'local_missing', 'pull');
            return;
        }
        if (isset($local) && !$this->publishable($local)) {
            throw new ApiError(403, 'DRIVE_ACCESS_CHANGED', 'Публикация больше недоступна');
        }
        $dir = Config::storage() . '/files';
        if (!is_dir($dir) && !@mkdir($dir, 0700, true) && !is_dir($dir)) {
            throw new ApiError(503, 'STORAGE', 'Хранилище недоступно');
        }
        $tmp = tempnam($dir, 'drive-');
        if ($tmp === false) {
            throw new ApiError(503, 'STORAGE', 'Хранилище недоступно');
        }
        $stored = null;
        $bytes = $sha = $mime = null;
        try {
            if ($this->restrictedPath($path)) {
                throw new ApiError(
                    422,
                    'DRIVE_SUBGROUP_FOLDER',
                    'Материалы подгруппы требуют отдельной публикации'
                );
            }
            $native = self::NATIVE[$file['mimeType']] ?? null;
            if (($file['capabilities']['canDownload'] ?? true) === false) {
                throw new ApiError(422, 'DRIVE_DOWNLOAD_BLOCKED', 'Google Drive запретил скачивание');
            }
            $useExisting = isset($local) && $this->sameBytes($file, $local) && $local['original_name'] === $name && MaterialStorage::available($local);
            if (!$useExisting) {
                $sink = fopen($tmp, 'wb');
                if ($sink === false) {
                    throw new ApiError(503, 'STORAGE', 'Не удалось открыть файл для записи');
                }
                try {
                    $url = DriveHttp::API . 'files/' . DriveSync::id($file['id'])
                        . ($native ? '/export?mimeType=' . rawurlencode($native[1]) : '?alt=media');
                    $reply = $this->download($url, $sink);
                } finally {
                    fclose($sink);
                }
                clearstatcache(true, $tmp);
                $bytes = filesize($tmp);
                if ($reply['status'] !== 200 || $bytes === false) {
                    throw new ApiError(503, 'DRIVE_NETWORK', 'Не удалось скачать файл');
                }
                $sha = hash_file('sha256', $tmp);
                if ($sha === false) {
                    throw new ApiError(503, 'STORAGE', 'Не удалось прочитать скачанный файл');
                }
                if (isset($file['sha256Checksum']) && !hash_equals(strtolower($file['sha256Checksum']), $sha)) {
                    throw new ApiError(503, 'DRIVE_CHANGED', 'Файл изменился во время чтения');
                }
                $mime = 'application/octet-stream';
                $latest = $this->metadata($file['id'])['json'];
                $this->folderMetadata = [];
                if (
                    ($latest['version'] ?? null) !== ($file['version'] ?? null)
                    || ($latest['parents'] ?? null) !== ($file['parents'] ?? null)
                    || !$latest
                    || !($latestPath = $this->path($latest))
                    || $this->restrictedPath($latestPath)
                    || !empty($latest['trashed'])
                ) {
                    throw new ApiError(503, 'DRIVE_CHANGED', 'Файл изменился во время чтения');
                }
            }
            [$category, $subject] = $this->placement($path);
            $user = $this->root['user_id'];
            $material = $entry['material_id'] ?? DB::id();
            $title = mb_substr(pathinfo($name, PATHINFO_FILENAME) ?: $name, 0, 180);
            if (isset($local) && $file['name'] === $local['original_name']) {
                $title = $local['title'];
            }
            $description = mb_substr((string) ($file['description'] ?? ''), 0, 12000);
            $this->verifyAccess();
            DB::transaction(
                function () use ($entry, $file, $name, $material, $title, $description, $category, $subject, $user, $tmp, $useExisting, &$stored, $bytes, $sha, $mime, $local, $recover, $notifyImport): void {
                    if (
                        (DB::one(
                            'SELECT status FROM drive_sync_runs WHERE id=? FOR UPDATE',
                            [$this->run['id']]
                        )['status'] ?? '') !== 'running'
                    ) {
                        throw new ApiError(503, 'DRIVE_CANCELLED', 'Синхронизация остановлена');
                    }
                    if ((DB::one('SELECT status FROM users WHERE id=? FOR UPDATE', [$user])['status'] ?? '') !== 'active') {
                        throw new ApiError(409, 'DRIVE_ACCESS_CHANGED', 'Владелец общей папки больше не активен');
                    }
                    if ($entry['material_id']) {
                        DB::one('SELECT id FROM materials WHERE id=? FOR UPDATE', [$material]);
                        $current = DB::one(
                            'SELECT local_file_id,resolution FROM drive_sync_entries WHERE id=? FOR UPDATE',
                            [$entry['id']]
                        );
                        $currentLocal = $this->local($current['local_file_id']);
                        if (
                            !$currentLocal
                            || !$recover && ($currentLocal['deleted_at'] || $currentLocal['file_status'] === 'deleted')
                            || $currentLocal['id'] !== $local['id']
                            || $this->localMetadata($currentLocal) !== $this->localMetadata($local)
                        ) {
                            throw new ApiError(503, 'DRIVE_CHANGED', 'Файл изменился на сайте');
                        }
                        DB::run(
                            'UPDATE materials SET title=?,description=?,category=?,course_title=IF(subject_id IS NULL,?,course_title),updated_at=UTC_TIMESTAMP(6) WHERE id=?',
                            [
                                $title,
                                $description,
                                $category,
                                $subject,
                                $material,
                            ]
                        );
                    } else {
                        $current = DB::one('SELECT material_id,resolution FROM drive_sync_entries WHERE id=? FOR UPDATE', [$entry['id']]);
                        if (!$current || $current['material_id'] !== null || $current['resolution'] !== $entry['resolution']) {
                            throw new ApiError(503, 'DRIVE_CHANGED', 'Связь файла изменилась во время импорта');
                        }
                        DB::run(
                            "INSERT INTO materials(id,owner_user_id,group_id,term_id,visibility,title,description,category,course_title) VALUES(?,?,?,?,'group',?,?,?,?)",
                            [
                                $material,
                                $user,
                                $this->root['group_id'],
                                $this->root['term_id'],
                                $title,
                                $description,
                                $category,
                                $subject,
                            ]
                        );
                    }
                    $id = $local['id'] ?? null;
                    if (!$useExisting) {
                        $reuse = $local && $sha === $local['checksum_sha256'] && $bytes === (int) $local['size_bytes'] && $name === $local['original_name'];
                        $id = $reuse ? $local['id'] : DB::id();
                        $target = $reuse ? MaterialStorage::path($local) : Config::storage() . '/files/' . $id;
                        if (
                            !($reuse === false && MaterialStorage::linkDuplicate($user, $target, $bytes, $sha))
                            && !rename($tmp, $target)
                        ) {
                            throw new ApiError(503, 'STORAGE', 'Не удалось сохранить файл');
                        }
                        $stored = $reuse ? null : $target;
                        chmod($target, 0600);
                        if (!$reuse) {
                            $version = 1 + (int) DB::one(
                                'SELECT COALESCE(MAX(version),0) AS version FROM material_files WHERE material_id=?',
                                [$material]
                            )['version'];
                            DB::run(
                                "INSERT INTO material_files(id,material_id,storage_key,original_name,mime_type,size_bytes,checksum_sha256,version,file_status) VALUES(?,?,?,?,?,?,?,?,'available')",
                                [
                                    $id,
                                    $material,
                                    $id,
                                    $name,
                                    $mime,
                                    $bytes,
                                    $sha,
                                    $version,
                                ]
                            );
                        }
                    }
                    if ($recover) {
                        if (
                            (DB::one(
                                'SELECT status FROM users WHERE id=? FOR UPDATE',
                                [$currentLocal['owner_user_id'] ?? $user]
                            )['status'] ?? null) !== 'active'
                        ) {
                            throw new ApiError(409, 'DRIVE_SOURCE_GONE', 'Владелец материала удалён.');
                        }
                        DB::run('UPDATE materials SET deleted_at=NULL WHERE id=?', [$material]);
                        DB::run("UPDATE material_files SET file_status='available' WHERE id=?", [$id]);
                    }
                    $this->synced($entry['id'], $file, $this->local($id), 'pull');
                    if ($notifyImport && !$recover && !$entry['material_id'] && empty($entry['last_direction'])) {
                        $batch = ($this->progress['imported_new'] ?? 0) >= 5 ? $this->run['id'] : null;
                        Notices::material($material, $user, [$name], $entry['id'], driveBatch: $batch);
                    }
                    $this->event(
                        $entry['material_id'] ? 'imported_update' : 'imported_new',
                        'pull',
                        $name,
                        $entry['id']
                    );
                }
            );
            $stored = null;
        } catch (ApiError $error) {
            if ($recover || $error->status >= 500) {
                throw $error;
            }
            $this->issue($entry, 'blocked', 'pull', $error->errorCode);
        } finally {
            if ($stored && is_file($stored)) {
                unlink($stored);
            }
            if (is_file($tmp)) {
                unlink($tmp);
            }
        }
    }
    private function linked(array $state): array
    {
        // При инкрементальной синхронизации обычно совпадает весь пакет. После первого
        // действия с побочным эффектом фиксируем курсор и перечитываем оставшиеся файлы.
        $incremental = empty($state['reindex']) && !$this->checking();
        $limit = $incremental ? $this->linkLimit : 1;
        $review = implode(',', array_fill(0, count(DriveSync::DELETE_REVIEW), '?'));
        $entries = DB::all(
            "SELECT id,root_id,remote_id,material_id,local_file_id,base_file_id,name,state,error_code,resolution,
                    remote_version,sha256,size_bytes,local_metadata,parent_id,last_direction
             FROM drive_sync_entries WHERE root_id=? AND id>? AND state<>'archived' AND upload_file_id IS NULL
             AND (material_id IS NOT NULL OR resolution IS NOT NULL OR error_code IN ($review))
             ORDER BY id LIMIT $limit",
            [$this->root['id'], $state['cursor'] ?? '', ...DriveSync::DELETE_REVIEW]
        );
        $ids = array_values(array_unique(array_filter(array_column($entries, 'local_file_id'))));
        $locals = [];
        if ($ids) {
            $marks = implode(',', array_fill(0, count($ids), '?'));
            $locals = array_change_key_case(array_column(DB::all(
                'SELECT ' . self::LOCAL_FIELDS . ' FROM ' . self::LOCAL_TABLES . " WHERE f.id IN ($marks)",
                $ids
            ), null, 'id'));
        }
        // При серии изменений не запрашиваем одну и ту же очередь перед каждым действием.
        $this->linkLimit = 1;
        foreach ($entries as $entry) {
            $state['cursor'] = $entry['id'];
            $local = $locals[strtolower($entry['local_file_id'] ?? '')] ?? null;
            if ($local && !$this->publishable($local)) {
                continue;
            }
            if (!$this->checking() && $entry['resolution'] === 'delete_both') {
                $this->deleteQueued($entry, $local);
                return ['linked', $state];
            }
            if (!$entry['resolution'] && in_array($entry['error_code'], DriveSync::DELETE_REVIEW, true)) {
                $this->event('delete_failed', 'push', $entry['name'], $entry['id'], $entry['error_code']);
                return ['linked', $state];
            }
            $missing = !$local || $local['deleted_at'] || $local['file_status'] === 'deleted';
            if ($incremental && !$entry['resolution'] && $entry['state'] === 'synced' && !$missing
                && MaterialStorage::available($local) && (!$this->pushes() || !$this->dirty($entry, $local))) {
                continue;
            }
            $this->reconcileLinked($entry, $local, $missing);
            return ['linked', $state];
        }
        $this->linkLimit = self::LINK_BATCH;
        if (count($entries) === $limit) {
            return ['linked', $state];
        }
        unset($state['cursor']);
        return [$this->pushes() ? 'export' : 'copies', $state];
    }
    private function recoverPending(array $state): array
    {
        if (($state['processed'] ?? 0) >= self::RECOVERY_BATCH) {
            return ['done', $state];
        }
        $entry = DB::one(
            'SELECT e.id,e.remote_id,e.name FROM drive_sync_entries e WHERE e.root_id=? AND e.id>? AND '
            . self::UNLINKED_PENDING . ' ORDER BY e.id LIMIT 1',
            [$this->root['id'], $state['cursor'] ?? '']
        );
        if (!$entry) return ['done', $state];
        try {
            $reply = $this->metadata($entry['remote_id']);
            $file = $reply['json'] ?? null;
            if (in_array($reply['status'], [404, 410], true)) {
                $this->issue($entry, 'remote_missing', 'pull', 'DRIVE_REMOTE_UNAVAILABLE');
            } elseif ($reply['status'] !== 200 || ($file['id'] ?? null) !== $entry['remote_id'] || empty($file['mimeType'])) {
                throw new ApiError(502, 'DRIVE_RESPONSE', 'Google Drive не подтвердил данные файла.');
            } elseif ($file['mimeType'] === DriveSync::FOLDER && !DriveLibraryTree::isDraw($this->root, $file)) {
                $this->issue($entry, 'blocked', 'pull', 'DRIVE_FILE_TYPE');
            } else {
                $this->observe($file, true);
            }
        } catch (ApiError $error) {
            if ($error->errorCode !== 'DRIVE_PERMISSION' || ($error->details['upstreamStatus'] ?? null) !== 403) throw $error;
            $this->issue($entry, 'blocked', 'pull', $error->errorCode);
        }
        return ['recover_pending', ['cursor' => $entry['id'], 'processed' => ($state['processed'] ?? 0) + 1]];
    }
    private function reconcileLinked(array $entry, ?array $local, bool $missing): void
    {
        $remote = $this->metadata($entry['remote_id'])['json'];
        $choice = $entry['resolution'];
        if (!$choice && $entry['error_code'] === 'DRIVE_ARCHIVED_EDIT') {
            if ($remote && !empty($remote['id'])) {
                $this->observe($remote);
            }
            return;
        }
        if (!$this->checking() && $choice) {
            if ($this->resolveEntry($entry, $local, $remote)) {
                return;
            }
            $entry = $this->entry($entry['remote_id']);
        }
        $path = $remote ? $this->path($remote) : null;
        if (!$remote || !$path || !empty($remote['trashed'])) {
            $this->issue($entry, 'remote_missing', 'pull');
        } elseif ($this->restrictedPath($path) || $this->drawPath || DriveLibraryTree::isDraw($this->root, $remote)) {
            $this->issue($entry, 'blocked', 'pull', 'DRIVE_SUBGROUP_FOLDER');
        } elseif ($missing) {
            $this->issue($entry, 'local_missing', 'push');
        } elseif (!MaterialStorage::available($local)) {
            if (
                $entry['remote_version'] !== ($remote['version'] ?? null)
                && !$this->dirty($entry, $local)
                && $this->run['direction'] !== 'push'
            ) {
                $this->observe($remote);
            }
        } elseif ($this->reconcileIdentical($entry, $remote, $local)) {
        } elseif (
            $entry['state'] === 'synced'
            && !$this->dirty($entry, $local)
            && $entry['remote_version'] === ($remote['version'] ?? null)
        ) {
            $this->event('duplicate', 'push', $entry['name'], $entry['id']);
        } elseif ($this->pushes() && $entry['sha256'] !== $local['checksum_sha256']) {
            $this->event('checked', 'push', null);
            if (
                $entry['remote_version'] !== ($remote['version'] ?? null)
                && !$this->matchesBaseline($remote, $entry)
            ) {
                $this->issue($entry, 'conflict', 'push');
            } elseif ($this->checking()) {
                $this->event('updated_local', 'push', $entry['name'], $entry['id']);
            } else {
                $this->event('updated_local', 'push', $entry['name'], $entry['id']);
                $this->send($local, [...$entry, 'archive_version' => $remote['version'] ?? null]);
            }
        } elseif ($entry['remote_version'] !== ($remote['version'] ?? null) && $this->run['direction'] !== 'push') {
            $this->observe($remote);
        } elseif (
            !$this->checking()
            && $entry['state'] === 'remote_missing'
            && $entry['remote_version'] === ($remote['version'] ?? null)
        ) {
            DB::run(
                "UPDATE drive_sync_entries SET state='synced',error_code=NULL WHERE id=?",
                [$entry['id']]
            );
        }
    }
    private function resolveEntry(array $entry, ?array $local, ?array $remote): bool
    {
        $choice = $entry['resolution'];
        if ($choice === 'delete_both') {
            return $this->deleteBoth($entry, $local, $remote);
        }
        if (
            $choice === 'restore_both'
            || in_array($choice, ['local', 'remote'], true) && $entry['error_code'] !== 'DRIVE_ARCHIVED_EDIT'
        ) {
            return $this->restoreBoth($entry, $local, $remote, $choice);
        }
        if (
            $entry['error_code'] === 'DRIVE_ARCHIVED_EDIT'
            && $remote
            && ($path = $this->path($remote))
            && empty($remote['trashed'])
        ) {
            if ($choice === 'remote') {
                $this->pull($remote, $path, [...$entry, 'material_id' => null]);
            } else {
                DB::run(
                    "UPDATE drive_sync_entries SET state='archived',remote_version=?,resolution=NULL,error_code=NULL WHERE id=?",
                    [$remote['version'] ?? null, $entry['id']]
                );
            }
            return true;
        }
        DB::run('UPDATE drive_sync_entries SET resolution=NULL WHERE id=?', [$entry['id']]);
        if ($choice === 'retry' && $remote && ($path = $this->path($remote)) && empty($remote['trashed'])) {
            $this->observe($remote);
            return true;
        }
        if ($choice !== 'retry') {
            $this->event('resolution_unavailable', 'push', $entry['name'], $entry['id']);
            return true;
        }
        return false;
    }
    private function deleteQueued(array $entry, ?array $local): void
    {
        try {
            $reply = $this->metadata($entry['remote_id']);
            $status = $reply['status'];
            $reason = $reply['json']['error']['errors'][0]['reason'] ?? null;
            if ($status === 410 && in_array($reason, ['fileDeleted', 'permanentlyDeleted'], true)) {
                $this->completeRemoteDeletion($entry, $local, null, false);
                return;
            }
            if ($status === 404 || $status === 410) {
                throw new ApiError(
                    409,
                    'DRIVE_DELETE_UNCONFIRMED',
                    'Файл удалён либо у подключения больше нет доступа. Выберите дальнейшее действие.'
                );
            }
            if ($status !== 200 || ($reply['json']['id'] ?? null) !== $entry['remote_id']) {
                throw new ApiError(503, 'DRIVE_RESPONSE', 'Google Drive вернул неполные метаданные файла.');
            }
            $this->deleteBoth($entry, $local, $reply['json']);
        } catch (ApiError $error) {
            $codes = [
                ...DriveSync::DELETE_REVIEW,
                'DRIVE_NETWORK',
                'DRIVE_PERMISSION',
                'DRIVE_REJECTED',
                'DRIVE_QUOTA',
                'DRIVE_CHANGED',
                'DRIVE_RESPONSE',
            ];
            if (!in_array($error->errorCode, $codes, true)) {
                throw $error;
            }
            $code = match ($error->errorCode) {
                'DRIVE_PERMISSION' => 'DRIVE_DELETE_ACCESS',
                'DRIVE_REJECTED', 'DRIVE_CHANGED' => 'DRIVE_DELETE_UNCONFIRMED',
                default => $error->errorCode,
            };
            if (
                in_array($entry['error_code'], ['DRIVE_NETWORK', 'DRIVE_QUOTA', 'DRIVE_RESPONSE'], true)
                && !in_array($code, DriveSync::DELETE_REVIEW, true)
            ) {
                $code = 'DRIVE_DELETE_UNCONFIRMED';
            }
            $review = in_array($code, DriveSync::DELETE_REVIEW, true);
            DB::run(
                "UPDATE drive_sync_entries SET error_code=?,resolution=IF(?,NULL,resolution)
            WHERE id=? AND root_id=? AND resolution='delete_both'",
                [$code, (int) $review, $entry['id'], $entry['root_id']]
            );
            $this->event('delete_failed', 'push', $entry['name'], $entry['id'], $code);
        }
    }
    /**
     * Выполняет явно выбранное удаление обеих копий. Перед изменением сверяет удалённый файл с записью
     * конфликта и подтверждённой версией.
     */
    private function deleteBoth(array $entry, ?array $local, ?array $remote): bool
    {
        if (!$remote || ($remote['id'] ?? null) !== $entry['remote_id']) {
            throw new ApiError(409, 'DRIVE_DELETE_UNCONFIRMED', 'Google Drive не подтвердил состояние файла.');
        }
        if (empty($remote['ownedByMe'])) {
            throw new ApiError(403, 'DRIVE_DELETE_ACCESS', 'Подключённый аккаунт не владеет файлом.');
        }
        $path = DriveLibraryTree::isDraw($this->root, $remote) ? null : $this->path($remote, !empty($remote['trashed']));
        if (
            !$path
            || $this->restrictedPath($path)
            || $entry['parent_id'] !== null && ($remote['parents'][0] ?? null) !== $entry['parent_id']
        ) {
            throw new ApiError(409, 'DRIVE_DELETE_MOVED', 'Расположение файла изменилось или папка недоступна.');
        }
        if (empty($remote['trashed'])) {
            $reply = $this->request(
                'files/' . DriveSync::id($entry['remote_id']),
                ['fields' => DriveSync::FIELDS, 'supportsAllDrives' => 'true'],
                'PATCH',
                ['trashed' => true]
            );
            if (
                $reply['status'] !== 200
                || empty($reply['json']['trashed'])
                || ($reply['json']['id'] ?? null) !== $entry['remote_id']
            ) {
                throw new ApiError(
                    409,
                    'DRIVE_DELETE_UNCONFIRMED',
                    'Google Drive не подтвердил отправку в корзину.'
                );
            }
            $remote = $reply['json'];
        }
        $this->completeRemoteDeletion($entry, $local, $remote['version'] ?? null, true);
        return true;
    }
    private function completeRemoteDeletion(array $entry, ?array $local, ?string $version, bool $trashed): void
    {
        DB::transaction(
            function () use ($entry, $version, $trashed): void {
                $this->verifyAccess();
                self::finishDeletion($entry, $this->root, $version, false);
                if ($trashed) {
                    $this->event('trashed_remote', 'push', $entry['name'], $entry['id']);
                }
                $this->event('deleted_both', 'push', $entry['name'], $entry['id']);
            }
        );
        if ($local) {
            \StudPulse\Http\MaterialsController::releaseDeletedFiles($local['material_id']);
        }
    }
    public static function finishDeletion(array $entry, array $root, ?string $version, bool $detach): void
    {
        $current = DB::one(
            'SELECT local_file_id,material_id,resolution,upload_file_id,error_code FROM drive_sync_entries WHERE id=? AND root_id=? FOR UPDATE',
            [$entry['id'], $root['id']]
        );
        if (
            !$current
            || $current['upload_file_id'] !== null
            || $current['local_file_id'] !== $entry['local_file_id']
            || ($detach ? !in_array($current['error_code'], DriveSync::DELETE_REVIEW, true) : $current['resolution'] !== 'delete_both')
        ) {
            throw new ApiError(409, 'DRIVE_CHANGED', 'Файл изменился во время удаления.');
        }
        $fileId = $current['local_file_id'];
        if ($fileId !== null) {
            $file = DB::one(
                "SELECT f.material_id,m.drive_root_id,m.owner_user_id,m.group_id,m.term_id,m.visibility,m.library_variant
            FROM material_files f JOIN materials m ON m.id=f.material_id WHERE f.id=? FOR UPDATE",
                [$fileId]
            );
            if (
                !$file
                || $file['material_id'] !== $current['material_id']
                || $file['group_id'] !== $root['group_id']
                || $file['term_id'] !== $root['term_id']
                || $file['visibility'] !== 'group'
                || $file['library_variant'] !== null
                || $file['drive_root_id'] !== $root['id'] && $file['owner_user_id'] !== $root['user_id']
            ) {
                throw new ApiError(
                    409,
                    'DRIVE_CHANGED',
                    'Локальная копия больше не относится к этой записи общей библиотеки.'
                );
            }
            if (
                DB::one(
                    "SELECT id FROM drive_sync_entries WHERE id<>? AND local_file_id=? AND state<>'archived' LIMIT 1",
                    [$entry['id'], $fileId]
                )
            ) {
                throw new ApiError(
                    409,
                    'DRIVE_CHANGED',
                    'Локальная копия используется в другой записи синхронизации.'
                );
            }
            DB::run(
                "UPDATE material_files SET file_status='deleted' WHERE id=? AND material_id=?",
                [$fileId, $file['material_id']]
            );
            DB::run(
                'DELETE FROM drive_sync_repairs WHERE root_id=? AND file_id=?',
                [$root['id'], $fileId]
            );
        }
        DB::run(
            "UPDATE drive_sync_entries SET state='archived',local_file_id=NULL,base_file_id=NULL,resolution=NULL,
        error_code=?,remote_version=COALESCE(?,remote_version) WHERE id=? AND root_id=?",
            [
                $detach ? 'DRIVE_DETACHED_DELETE' : 'DRIVE_DELETED_BOTH',
                $version,
                $entry['id'],
                $root['id'],
            ]
        );
    }
    private function restoreBoth(array $entry, ?array $local, ?array $remote, string $choice): bool
    {
        $path = $remote ? $this->path($remote, true) : null;
        $localOk = $local && MaterialStorage::matches(MaterialStorage::path($local), $local) && !$local['deleted_at'] && $local['file_status'] === 'available';
        if ($path && $this->restrictedPath($path)) {
            throw new ApiError(403, 'DRIVE_ACCESS_CHANGED', 'Файл находится в папке другой подгруппы.');
        }
        if ($choice === 'local') {
            if (!$localOk) {
                throw new ApiError(
                    503,
                    'DRIVE_REPAIR_SOURCE',
                    'Локальная версия недоступна. Копия Drive сохранена.'
                );
            }
            if ($path && empty($remote['trashed']) && $this->sameBytes($remote, $local)) {
                $this->synced($entry['id'], $remote, $local, 'push');
            } else {
                $this->send($local, [...$entry, 'archive_version' => $remote['version'] ?? null]);
            }
            return true;
        }
        if (!$path) {
            if ($choice === 'restore_both' && $localOk) {
                $this->send($local, $entry);
                return true;
            }
            throw new ApiError(
                503,
                'DRIVE_REPAIR_SOURCE',
                'Файл Drive недоступен. Его можно восстановить после возврата доступа.'
            );
        }
        if (!empty($remote['trashed'])) {
            if (empty($remote['ownedByMe'])) {
                throw new ApiError(403, 'DRIVE_ACCESS_CHANGED', 'Drive не разрешил восстановить файл.');
            }
            $reply = $this->request(
                'files/' . DriveSync::id($entry['remote_id']),
                ['fields' => DriveSync::FIELDS],
                'PATCH',
                ['trashed' => false]
            );
            $remote = $reply['json'] ?? null;
            if (
                $reply['status'] !== 200
                || !$remote
                || ($remote['trashed'] ?? true)
                || !($path = $this->path($remote))
            ) {
                throw new ApiError(503, 'DRIVE_CHANGED', 'Drive не подтвердил возврат файла из корзины.');
            }
        }
        $recoverEntry = $local ? $entry : [...$entry, 'material_id' => null, 'local_file_id' => null];
        $this->pull($remote, $path, $recoverEntry, recover: true);
        return true;
    }
    private function export(array $state): array
    {
        $local = DB::one(
            'SELECT ' . self::LOCAL_FIELDS . ',c.drive_id AS copy_id FROM ' . self::LOCAL_TABLES . "
            LEFT JOIN google_drive_copies c ON c.material_file_id=f.id AND c.recipient_user_id=?
                AND c.account_key=? AND c.status='synced'
            WHERE f.id>? AND f.file_status='available' AND m.deleted_at IS NULL AND m.visibility='group'
            AND (m.owner_user_id=? OR m.drive_root_id=?) AND m.group_id=? AND m.term_id=? AND m.library_variant IS NULL
            AND NOT EXISTS(SELECT 1 FROM drive_sync_entries e WHERE e.root_id=? AND (e.local_file_id=f.id OR e.base_file_id=f.id))
            AND NOT EXISTS(SELECT 1 FROM drive_sync_versions v WHERE v.root_id=? AND v.file_id=f.id)
            ORDER BY f.id LIMIT 1",
            [
                $this->root['user_id'],
                $this->root['account_key'],
                $state['cursor'] ?? '',
                $this->root['user_id'],
                $this->root['id'],
                $this->root['group_id'],
                $this->root['term_id'],
                $this->root['id'],
                $this->root['id'],
            ]
        );
        if (!$local) {
            unset($state['cursor']);
            return [
                $this->checking() ? 'done' : ($this->run['initiator'] === 'upload' ? 'copies' : 'backup'),
                $state,
            ];
        }
        $state['cursor'] = $local['id'];
        if (!$this->publishable($local) || !MaterialStorage::available($local)) {
            return ['export', $state];
        }
        $this->event('checked', 'push', null);
        if (
            $local['copy_id']
            && ($remote = $this->metadata($local['copy_id'])['json'])
            && empty($remote['trashed'])
            && $this->path($remote)
            && $this->sameBytes($remote, $local)
        ) {
            if (!$this->checking()) {
                $this->adoptCopy($remote, $local['original_name']);
            }
            $this->event('duplicate', 'push', $local['original_name']);
        } elseif ($this->checking()) {
            $this->event('new_local', 'push', $local['original_name']);
        } else {
            $this->event('new_local', 'push', $local['original_name']);
            $this->send($local, null);
        }
        return ['export', $state];
    }
    private function destination(array $local): string
    {
        $parent = $this->root['folder_id'];
        if ($local['drive_root_id'] === $this->root['id'] && $local['drive_parent_id'] !== null) {
            $parent = $local['drive_parent_id'];
            $folder = $this->metadata($parent)['json'];
            $path = $folder && $parent !== $this->root['folder_id'] ? $this->path($folder) : null;
            if (
                !$folder
                || DriveLibraryTree::isDraw($this->root, $folder)
                || !empty($folder['trashed'])
                || ($folder['mimeType'] ?? '') !== DriveSync::FOLDER
                || $parent !== $this->root['folder_id'] && (!$path || $this->restrictedPath(['ids' => [$parent, ...$path['ids']]]))
                || !DriveLibraryTree::path($this->root, $parent)
            ) {
                throw new ApiError(409, 'DRIVE_FOLDER_MISSING', 'Папка загрузки больше не доступна в библиотеке.');
            }
            return $parent;
        }
        $title = $local['subject_title'] ?? '';
        return $title === '' ? $parent : $this->findSubjectFolder($title)['id'] ?? $parent;
    }
    private function seedSubjects(array $state): array
    {
        $title = $state['titles'][$state['index']] ?? null;
        if ($title !== null && DriveLibraryTree::reservedName($title)) {
            ++$state['index'];
            unset($state['reserved']);
            return ['seed_subjects', $state];
        }
        if ($title === null) {
            if ($state['scheduleLoaded']) {
                DB::run('UPDATE drive_sync_roots SET subjects_seeded=1 WHERE id=?', [$this->root['id']]);
            }
            return $this->plan(false);
        }
        $folder = $this->findSubjectFolder($title);
        $mark = $this->subjectMark($title);
        if (!$folder) {
            if (!isset($state['reserved'])) {
                $reply = $this->request('files/generateIds', ['count' => 1, 'space' => 'drive', 'type' => 'files']);
                $state['reserved'] = DriveSync::id($reply['json']['ids'][0] ?? null);
                return ['seed_subjects', $state];
            }
            $id = $state['reserved'];
            $reply = $this->request(
                'files',
                ['fields' => 'id,name,mimeType,parents,appProperties,trashed'],
                'POST',
                [
                    'id' => $id,
                    'name' => $title,
                    'mimeType' => DriveSync::FOLDER,
                    'parents' => [$this->root['folder_id']],
                    'appProperties' => ['spSubject' => $mark],
                ]
            );
            $folder = $reply['status'] === 409 ? $this->metadata($id)['json'] : $reply['json'];
            if (
                ($folder['id'] ?? null) !== $id
                || ($folder['appProperties']['spSubject'] ?? null) !== $mark
                || ($folder['mimeType'] ?? null) !== DriveSync::FOLDER
                || !in_array($this->root['folder_id'], $folder['parents'] ?? [], true)
                || !empty($folder['trashed'])
            ) {
                throw new ApiError(502, 'DRIVE_RESPONSE', 'Google Drive не подтвердил папку предмета.');
            }
        } elseif (($folder['appProperties']['spSubject'] ?? null) !== $mark && !empty($folder['ownedByMe'])) {
            $properties = [...$folder['appProperties'] ?? [], 'spSubject' => $mark];
            $reply = $this->request(
                'files/' . DriveSync::id($folder['id']),
                ['fields' => 'id,appProperties'],
                'PATCH',
                ['appProperties' => $properties]
            );
            if (($reply['json']['appProperties']['spSubject'] ?? null) !== $mark) {
                throw new ApiError(502, 'DRIVE_RESPONSE', 'Google Drive не подтвердил привязку папки предмета.');
            }
        }
        unset($state['reserved']);
        $state['index']++;
        return ['seed_subjects', $state];
    }
    private function findSubjectFolder(string $title): ?array
    {
        $parent = DriveSync::id($this->root['folder_id']);
        $quoted = str_replace(["\\", "'"], ["\\\\", "\\'"], $title);
        $mark = $this->subjectMark($title);
        $reply = $this->request(
            'files',
            [
                'q' => "trashed=false and mimeType='" . DriveSync::FOLDER . "' and "
                    . "(('$parent' in parents and name='$quoted') or appProperties has { key='spSubject' and value='$mark' })",
                'spaces' => 'drive',
                'pageSize' => 100,
                'fields' => 'nextPageToken,files(id,name,mimeType,parents,appProperties,ownedByMe)',
            ]
        );
        if (
            $reply['status'] !== 200
            || !is_array($reply['json']['files'] ?? null)
            || !empty($reply['json']['nextPageToken'])
        ) {
            throw new ApiError(502, 'DRIVE_RESPONSE', 'Не удалось прочитать папки предмета.');
        }
        $candidates = [];
        foreach ($reply['json']['files'] as $folder) {
            $path = $this->path($folder);
            if (
                DriveLibraryTree::isDraw($this->root, $folder)
                || !$path
                || $this->restrictedPath(['ids' => [$folder['id'], ...$path['ids']]])
            ) {
                continue;
            }
            if (($folder['appProperties']['spSubject'] ?? null) === $mark) {
                return $folder;
            }
            if (in_array($parent, $folder['parents'] ?? [], true) && ($folder['name'] ?? null) === $title) {
                $candidates[$folder['id']] = $folder;
            }
        }
        ksort($candidates);
        return $candidates ? reset($candidates) : null;
    }
    private function subjectMark(string $title): string
    {
        return hash('sha256', $this->root['id'] . ':' . mb_strtolower(trim($title)));
    }
    private function send(array $local, ?array $previous): void
    {
        $entry = DB::one(
            'SELECT * FROM drive_sync_entries WHERE root_id=? AND upload_file_id=? AND replaces_id <=> ?',
            [$this->root['id'], $local['id'], $previous['id'] ?? null]
        );
        if (!$entry) {
            $folder = $this->destination($local);
            $remoteId = $this->request('files/generateIds', ['count' => 1, 'space' => 'drive'])['json']['ids'][0] ?? null;
            $id = DB::id();
            DB::run(
                'INSERT INTO drive_sync_entries(id,root_id,remote_id,parent_id,name,upload_file_id,replaces_id) VALUES(?,?,?,?,?,?,?)',
                [
                    $id,
                    $this->root['id'],
                    DriveSync::id($remoteId),
                    $folder,
                    $local['original_name'],
                    $local['id'],
                    $previous['id'] ?? null,
                ]
            );
            $entry = $this->entry($remoteId);
        }
        $reply = $this->metadata($entry['remote_id']);
        $remote = $reply['status'] === 200 ? $reply['json'] : null;
        if (!$remote) {
            if (!in_array($reply['status'], [404, 410], true)) {
                throw new ApiError(503, 'DRIVE_RESPONSE', 'Google Drive не подтвердил состояние файла.');
            }
            $remote = $this->upload($entry, $local, $previous !== null);
        }
        if (($remote['id'] ?? null) === $entry['remote_id'] && !isset($remote['sha256Checksum'])) {
            $confirmed = $this->metadata($entry['remote_id']);
            if (
                $confirmed['status'] === 200
                && ($confirmed['json']['version'] ?? null) === ($remote['version'] ?? null)
            ) {
                $remote = $confirmed['json'];
            }
        }
        if (
            ($remote['id'] ?? '') !== $entry['remote_id']
            || empty($remote['ownedByMe'])
            || !$this->path($remote)
            || ($remote['appProperties']['spSync'] ?? '') !== $entry['id']
            || !$this->uploadedBytesMatch($remote, $local)
        ) {
            $this->issue($entry, 'conflict', 'push', 'DRIVE_UPLOAD_VERIFY');
            return;
        }
        if ($previous && isset($previous['archive_version'])) {
            $old = $this->metadata($previous['remote_id']);
            if ($old['status'] !== 200 || ($old['json']['version'] ?? null) !== $previous['archive_version']) {
                $this->issue($entry, 'conflict', 'push', 'DRIVE_CHANGED');
                return;
            }
        }
        DB::transaction(
            function () use ($previous, $entry, $remote, $local): void {
                $this->verifyAccess();
                DB::one('SELECT id FROM users WHERE id=? FOR UPDATE', [$local['owner_user_id']]);
                DB::one('SELECT id FROM materials WHERE id=? FOR UPDATE', [$local['material_id']]);
                $current = $this->local($local['id']);
                if (
                    !$current
                    || !$this->publishable($current)
                    || $current['deleted_at']
                    || $current['file_status'] !== 'available'
                    || $current['checksum_sha256'] !== $local['checksum_sha256']
                    || $this->localMetadata($current) !== $this->localMetadata($local)
                ) {
                    throw new ApiError(503, 'DRIVE_CHANGED', 'Файл изменился на сайте');
                }
                if ($previous) {
                    DB::run(
                        "UPDATE drive_sync_entries SET state='archived',local_file_id=NULL,resolution=NULL,remote_version=COALESCE(?,remote_version) WHERE id=?",
                        [$previous['archive_version'] ?? null, $previous['id']]
                    );
                }
                $this->synced($entry['id'], $remote, $local, 'push');
                DB::run(
                    'UPDATE drive_sync_entries SET upload_file_id=NULL,upload_session=NULL WHERE id=?',
                    [$entry['id']]
                );
                $this->event(
                    $previous ? 'sent_update' : 'sent_new',
                    'push',
                    $local['original_name'],
                    $entry['id']
                );
            }
        );
    }
    private function uploadedBytesMatch(array $remote, array $local): bool
    {
        if (isset($remote['sha256Checksum'])) {
            return $this->sameBytes($remote, $local);
        }
        if (
            !isset($remote['size'], $remote['version'])
            || (string) $remote['size'] !== (string) $local['size_bytes']
            || isset(self::NATIVE[$remote['mimeType'] ?? ''])
            || ($remote['capabilities']['canDownload'] ?? true) === false
        ) {
            return false;
        }
        $file = tmpfile();
        if (!$file) {
            throw new ApiError(503, 'STORAGE', 'Не удалось подготовить проверку файла Google Drive.');
        }
        try {
            $reply = $this->download(DriveHttp::API . 'files/' . DriveSync::id($remote['id']) . '?alt=media', $file);
            if ($reply['status'] !== 200 || !rewind($file)) {
                return false;
            }
            $hash = hash_init('sha256');
            $bytes = hash_update_stream($hash, $file);
            if (
                $bytes !== (int) $local['size_bytes']
                || !hash_equals($local['checksum_sha256'], hash_final($hash))
            ) {
                return false;
            }
            $confirmed = $this->metadata($remote['id']);
            return $confirmed['status'] === 200 && ($confirmed['json']['version'] ?? null) === $remote['version'] && empty($confirmed['json']['trashed']) && ($confirmed['json']['parents'] ?? null) === ($remote['parents'] ?? null);
        } finally {
            fclose($file);
        }
    }
    /**
     * Использует состояние возобновляемой загрузки. Позиция продвигается после подтверждения Google Drive,
     * чтобы повтор прохода мог продолжиться с сохранённого смещения.
     */
    private function upload(array $entry, array $local, bool $replacement): array
    {
        $path = MaterialStorage::path($local);
        if (!MaterialStorage::matches($path, $local)) {
            throw new ApiError(422, 'DRIVE_SOURCE_INTEGRITY', 'Контрольная сумма файла StudPulse изменилась');
        }
        $size = (int) $local['size_bytes'];
        $offset = 0;
        $session = $entry['upload_session'] ? Crypto::decrypt($entry['upload_session']) : null;
        ($this->guard)();
        $this->verifyAccess();
        if ($session) {
            $reply = DriveHttp::request(
                'PUT',
                $session,
                [$this->bearer, 'Content-Length: 0', "Content-Range: bytes */$size"],
                ''
            );
            if ($reply['status'] === 200 || $reply['status'] === 201) {
                return $reply['json'];
            }
            if ($reply['status'] === 308) {
                $offset = UploadPart::confirmedOffset($reply['headers']['range'] ?? '');
            } else {
                $session = null;
            }
        }
        if (!$session) {
            $name = $local['original_name'];
            if ($replacement) {
                $ext = pathinfo($name, PATHINFO_EXTENSION);
                $name = pathinfo($name, PATHINFO_FILENAME) . ' · StudPulse ' . substr($entry['id'], 0, 8) . ($ext ? '.' . $ext : '');
            }
            $body = [
                'id' => $entry['remote_id'],
                'name' => $name,
                'description' => mb_substr($local['description'] ?? '', 0, 12000),
                'parents' => [$entry['parent_id']],
                'appProperties' => ['spSync' => $entry['id'], 'spTitle' => mb_strcut($local['title'], 0, 110)],
            ];
            ($this->guard)();
            $this->verifyAccess();
            if ($size === 0) {
                [$url, $headers, $payload] = DriveHttp::emptyUpload($body, $local['mime_type'], DriveSync::FIELDS);
                $reply = DriveHttp::request('POST', $url, [$this->bearer, ...$headers], $payload);
                if ($reply['status'] === 409) {
                    throw new ApiError(503, 'DRIVE_CHANGED', 'Проверка повторной отправки');
                }
                if (!in_array($reply['status'], [200, 201], true)) {
                    throw new ApiError(503, 'DRIVE_RESPONSE', 'Google Drive не подтвердил файл');
                }
                return $reply['json'];
            }
            $reply = DriveHttp::request(
                'POST',
                DriveHttp::UPLOAD . '?uploadType=resumable&fields=' . rawurlencode(DriveSync::FIELDS),
                [
                    $this->bearer,
                    'Content-Type: application/json',
                    'X-Upload-Content-Type: ' . $local['mime_type'],
                    "X-Upload-Content-Length: $size",
                ],
                json_encode($body, JSON_THROW_ON_ERROR)
            );
            if ($reply['status'] === 409) {
                throw new ApiError(503, 'DRIVE_CHANGED', 'Проверка повторной отправки');
            }
            $session = $reply['headers']['location'] ?? '';
            if (!str_starts_with($session, DriveHttp::UPLOAD . '?')) {
                throw new ApiError(503, 'DRIVE_SESSION', 'Google Drive не подтвердил загрузку');
            }
            DB::run(
                'UPDATE drive_sync_entries SET upload_session=? WHERE id=?',
                [Crypto::encrypt($session), $entry['id']]
            );
        }
        $source = @fopen($path, 'rb');
        if (!$source) {
            throw new ApiError(503, 'DRIVE_SOURCE_READ', 'Файл StudPulse недоступен');
        }
        try {
            while ($offset < $size) {
                ($this->guard)();
                $this->verifyAccess();
                $length = min(1024 * 1024, $size - $offset);
                $last = $offset + $length - 1;
                $reply = DriveHttp::request(
                    'PUT',
                    $session,
                    [
                        $this->bearer,
                        'Content-Type: ' . $local['mime_type'],
                        "Content-Length: $length",
                        "Content-Range: bytes $offset-$last/$size",
                    ],
                    new CurlUpload($source, $offset, $length)
                );
                if ($reply['status'] === 200 || $reply['status'] === 201) {
                    return $reply['json'];
                }
                $next = UploadPart::confirmedOffset($reply['headers']['range'] ?? '');
                if ($reply['status'] !== 308 || $next <= $offset || $next > $last + 1) {
                    throw new ApiError(503, 'DRIVE_RANGE', 'Google Drive не подтвердил полученные байты');
                }
                $offset = $next;
            }
        } finally {
            fclose($source);
        }
        throw new ApiError(503, 'DRIVE_RESPONSE', 'Google Drive не подтвердил файл');
    }
    private function backup(array $state): array
    {
        $next = $this->run['direction'] === 'push' ? 'done' : 'copies';
        if ($this->actor !== $this->root['user_id']) {
            return [$next, $state];
        }
        ($this->guard)();
        $this->verifyAccess();
        $auth = new Auth(new Request(), false);
        $auth->user = DB::one('SELECT ' . Auth::USER_FIELDS . ' FROM users WHERE id=?', [$this->root['user_id']]);
        $manifest = \StudPulse\Domain\Backup::manifest($auth);
        $stableManifest = $manifest;
        unset($stableManifest['createdAt']);
        $hash = hash('sha256', json_encode($stableManifest, JSON_THROW_ON_ERROR));
        if ($hash !== $this->root['backup_hash']) {
            (new GoogleDrive())->backupFor($auth, $this->run['id'], $this->root['account_key'], $manifest);
            DB::run('UPDATE drive_sync_roots SET backup_hash=? WHERE id=?', [$hash, $this->root['id']]);
            $this->event('backed_up', 'push', null);
        }
        return [$next, $state];
    }
    private function copies(array $state): array
    {
        $this->verifyAccess();
        $report = DriveLibrary::execute(after: $state['copyAfter'] ?? '', importRoot: $this->root['id'], check: $this->guard);
        $this->progress['copied_to_members'] = ($this->progress['copied_to_members'] ?? 0) + $report['completed'];
        $this->progress['copy_failed'] = ($this->progress['copy_failed'] ?? 0) + $report['failed'];
        if ($report['next'] === null) {
            return ['done', $state];
        }
        $state['copyAfter'] = $report['next']['after'];
        return ['copies', $state];
    }
}
