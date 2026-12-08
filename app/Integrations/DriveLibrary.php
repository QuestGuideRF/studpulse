<?php

declare(strict_types=1);

namespace StudPulse\Integrations;

use StudPulse\Config;
use StudPulse\Database\DB;
use StudPulse\Domain\{Access, LibraryGroup, LibraryTracks};
use StudPulse\Http\ApiError;
use StudPulse\Security\{Auth, Crypto};

/**
 * Поддерживает пользовательские копии материалов библиотеки в Google Drive и проверяет их принадлежность
 * перед изменением.
 */
final class DriveLibrary
{
    private const FOLDER_MIME = 'application/vnd.google-apps.folder';
    private const FIELDS = 'id,name,mimeType,parents,appProperties,trashed,ownedByMe,sha256Checksum,size';
    private const CHUNK = 1024 * 1024;

    public function __construct(private readonly \Closure $guard)
    {
    }

    public static function connection(Auth $a): ?array
    {
        return self::connectedAccount($a->user['id']);
    }

    public static function requireConnection(Auth $a): array
    {
        return self::connection($a) ?? throw new ApiError(
            403,
            'DRIVE_LIBRARY_REQUIRED',
            'Подключите Google Drive, чтобы открыть групповую библиотеку'
        );
    }

    private static function connectedAccount(string $userId): ?array
    {
        return DB::one(
            'SELECT google_subject FROM google_connections WHERE user_id=? AND ' . self::connectedSql('google_connections'),
            [$userId]
        );
    }

    private static function connectedSql(string $alias): string
    {
        return "$alias.revoked_at IS NULL AND $alias.google_subject IS NOT NULL AND (
            JSON_CONTAINS($alias.scopes,JSON_QUOTE('"
            . GoogleDrive::FILE_SCOPE
            . "'))
            OR JSON_CONTAINS($alias.scopes,JSON_QUOTE('"
            . GoogleDrive::SYNC_SCOPE
            . "')))";
    }

    public static function status(Auth $a): array
    {
        $connection = self::connection($a);
        if (!$connection) {
            return ['available' => false];
        }

        $uid = $a->user['id'];
        $account = $connection['google_subject'];
        $root = DB::one(
            "SELECT drive_id,status FROM google_drive_folders WHERE user_id=? AND account_key=? AND folder_key='root'",
            [$uid, $account]
        );
        $group = LibraryGroup::selected($uid);
        $audience = Access::materialAudience('m', '?');
        $counts = DB::one(
            "SELECT COUNT(*) total, COALESCE(SUM(c.status='synced'),0) synced, COALESCE(SUM(c.status='failed'),0) failed
            FROM material_files f JOIN materials m ON m.id=f.material_id
            LEFT JOIN google_drive_copies c ON c.material_file_id=f.id AND c.recipient_user_id=? AND c.account_key=?
            WHERE m.visibility='group' AND (m.group_id=? OR m.owner_user_id=?) AND m.deleted_at IS NULL AND f.file_status='available' AND $audience",
            [
                $uid,
                $account,
                $group,
                $uid,
                $uid,
            ]
        );
        $error = DB::one(
            "SELECT last_error_code FROM google_drive_copies WHERE recipient_user_id=? AND account_key=?
            AND last_error_code IS NOT NULL ORDER BY updated_at DESC LIMIT 1",
            [$uid, $account]
        )['last_error_code'] ?? null;
        $deleted = DB::one(
            "SELECT COUNT(*) AS total FROM google_drive_copies WHERE recipient_user_id=? AND account_key=? AND status='delete_failed'",
            [$uid, $account]
        );

        return [
            'available' => true,
            'folderStatus' => ($root['status'] ?? null) === 'ready' ? 'ready' : 'pending',
            'folderUrl' => ($root['status'] ?? null) === 'ready' ? self::link($root['drive_id'], true) : null,
            'synced' => (int) $counts['synced'],
            'failed' => (int) $counts['failed'] + (int) $deleted['total'],
            'pending' => (int) $counts['total'] - (int) $counts['synced'] - (int) $counts['failed'],
            'lastError' => $error,
        ];
    }

    public static function link(string $id, bool $folder = false): string
    {
        return 'https://drive.google.com/' . ($folder ? 'drive/folders/' : 'file/d/') . rawurlencode($id) . ($folder ? '' : '/view');
    }

    public static function personalRoot(string $user, string $account, string $bearer): string
    {
        $request = static fn(string $method, string $url, array $headers = [], ?string $body = null): array => DriveHttp::request($method, $url, [$bearer, ...$headers], $body);
        $library = new self(
            static function (): void {
            }
        );

        $id = $library->folder($request, ['id' => $user, 'account' => $account], 'root', 'StudPulse', null, 'root');
        $root = $library->metadata($request, $id);
        if (
            ($root['id'] ?? null) !== $id || ($root['name'] ?? null) !== 'StudPulse'
            || ($root['mimeType'] ?? null) !== self::FOLDER_MIME || !empty($root['trashed'])
            || ($root['ownedByMe'] ?? false) !== true
            || ($root['appProperties']['studpulse'] ?? null) !== hash('sha256', 'folder:' . $user . ':root')
        ) {
            throw new ApiError(502, 'DRAW_DRIVE_PATH', 'Не удалось подтвердить папку StudPulse для резервных копий Draw.');
        }
        return $id;
    }

    private function prepareCatalog(callable $request, array $user, string $root): void
    {
        $scope = LibraryGroup::scope($user['group_id']);
        if (!$scope['term_id']) {
            return;
        }

        foreach (LibraryTracks::subjectTitles($user['group_id'], $scope['term_id'], $scope['code']) as $title) {
            if (DriveLibraryTree::reservedName($title)) {
                continue;
            }
            $this->folder($request, $user, self::courseKey($user['group_id'], $title), $title, 'root', $root);
        }
    }

    private static function deletedTargets(?string $material, ?string $user, string $after): array
    {
        return DB::all(
            "SELECT c.recipient_user_id AS userId,f.id AS fileId,c.account_key AS account,c.drive_id AS driveId,
            CONCAT(f.id,':',c.recipient_user_id) AS batch_position
            FROM google_drive_copies c JOIN material_files f ON f.id=c.material_file_id
            WHERE f.file_status='deleted' AND c.drive_id IS NOT NULL AND c.status<>'deleted'
            AND (? IS NULL OR f.material_id=?) AND (? IS NULL OR c.recipient_user_id=?)
            AND CONCAT(f.id,':',c.recipient_user_id)>? AND NOT EXISTS(
                SELECT 1 FROM drive_sync_entries e JOIN drive_sync_roots r ON r.id=e.root_id
                WHERE r.user_id=c.recipient_user_id AND r.account_key=c.account_key AND e.remote_id=c.drive_id
            ) ORDER BY batch_position LIMIT 51",
            [
                $material,
                $material,
                $user,
                $user,
                $after,
            ]
        );
    }

    private static function copyTargets(?string $material, ?string $user, string $after, array $files, ?string $importRoot): array
    {
        $connected = self::connectedSql('c');
        $audience = Access::materialAudience('m', 'u.id');
        $group = LibraryGroup::preference('p');
        $filter = $files ? ' AND f.id IN (' . implode(',', array_fill(0, count($files), '?')) . ')' : '';
        $imports = $importRoot === null ? '' : " AND EXISTS(SELECT 1 FROM drive_sync_entries i
            WHERE i.root_id=? AND i.local_file_id=f.id AND i.last_direction='pull' AND i.state='synced')";

        return DB::all(
            "SELECT u.id AS userId,f.id AS fileId,CONCAT(f.id,':',u.id) AS batch_position
            FROM google_connections c JOIN users u ON u.id=c.user_id AND u.status='active' LEFT JOIN user_preferences p ON p.user_id=u.id
            JOIN materials m ON (m.group_id=$group OR m.owner_user_id=u.id)
            JOIN material_files f ON f.material_id=m.id AND f.file_status='available'
            LEFT JOIN google_drive_copies gc ON gc.material_file_id=f.id AND gc.recipient_user_id=u.id AND gc.account_key=c.google_subject
            WHERE $connected AND m.visibility='group' AND m.deleted_at IS NULL AND $audience
            AND (? IS NULL OR m.id=?) AND (? IS NULL OR u.id=?) AND CONCAT(f.id,':',u.id)>? $filter $imports
            AND COALESCE(gc.status,'')<>'synced'
            AND NOT EXISTS(SELECT 1 FROM drive_sync_roots r JOIN google_drive_folders gf ON gf.user_id=r.user_id AND gf.account_key=r.account_key
                AND gf.folder_key='root' AND gf.drive_id=r.folder_id
                WHERE r.user_id=u.id AND r.account_key=c.google_subject AND r.active=1 AND m.owner_user_id=u.id AND m.group_id=r.group_id
                AND m.term_id=r.term_id AND m.library_variant IS NULL)
            ORDER BY batch_position LIMIT 51",
            [
                $material,
                $material,
                $user,
                $user,
                $after,
                ...$files,
                ...$importRoot === null ? [] : [$importRoot],
            ]
        );
    }

    public static function execute(
        ?string $material = null,
        ?string $user = null,
        string $phase = 'copy',
        string $after = '',
        array $files = [],
        ?string $importRoot = null,
        ?\Closure $check = null,
    ): array {
        $result = ['completed' => 0, 'failed' => 0, 'errorCode' => null, 'next' => null];
        if (!(int) DB::one("SELECT GET_LOCK('studpulse:drive',2) AS acquired")['acquired']) {
            return [...$result, 'failed' => 1, 'errorCode' => 'DRIVE_BUSY'];
        }

        $deadline = microtime(true) + 15;
        $guard = static function () use ($deadline, $check): void {
            if ($check) {
                $check();
            }
            if (microtime(true) >= $deadline) {
                throw new ApiError(503, 'DRIVE_YIELD', 'Продолжите синхронизацию копий');
            }
        };
        $drive = new self($guard);

        try {
            if ($phase === 'folders') {
                try {
                    $recipient = self::recipient($user);
                    if (!$recipient) {
                        throw new ApiError(403, 'DRIVE_ACCESS_CHANGED', 'Доступ к библиотеке изменился');
                    }

                    $drive->run('drive_folder', ['userId' => $user, 'groupId' => $recipient['group_id']]);
                } catch (ApiError $error) {
                    if ($error->errorCode === 'DRIVE_YIELD') {
                        return [...$result, 'next' => ['phase' => $phase, 'after' => '']];
                    }

                    $result['failed']++;
                    $result['errorCode'] = $error->errorCode;
                }

                $phase = 'delete';
            }
            $targets = $phase === 'delete' ? self::deletedTargets($material, $user, $after) : self::copyTargets($material, $user, $after, $files, $importRoot);
            foreach ($targets as $i => $target) {
                try {
                    $guard();
                    if ($i === 50) {
                        return [...$result, 'next' => ['phase' => $phase, 'after' => $after]];
                    }

                    $drive->run($phase === 'delete' ? 'drive_delete' : 'drive_copy', $target);
                    $result['completed']++;
                } catch (ApiError $error) {
                    if ($error->errorCode === 'DRIVE_YIELD') {
                        return [...$result, 'next' => ['phase' => $phase, 'after' => $after]];
                    }
                    if ($error->errorCode === 'DRIVE_CANCELLED') {
                        throw $error;
                    }
                    if ($phase === 'delete') {
                        self::saveDeletion($target, 'delete_failed', $error->errorCode);
                    } else {
                        self::recordFailure($target, $error->errorCode);
                    }
                    $result['failed']++;
                    $result['errorCode'] = $error->errorCode;
                }

                $after = $target['batch_position'];
            }

            if ($phase === 'delete' && $user !== null) {
                $result['next'] = ['phase' => 'copy', 'after' => ''];
            }
            return $result;
        } finally {
            DB::run("SELECT RELEASE_LOCK('studpulse:drive')");
        }
    }

    public static function cursor(mixed $after): string
    {
        if (!is_string($after) || $after !== '' && !preg_match('/^[a-f0-9-]{36}:[a-f0-9-]{36}$/iD', $after)) {
            throw new ApiError(422, 'DRIVE_CURSOR', 'Некорректная позиция синхронизации');
        }

        return $after;
    }

    private static function recipient(string $user): ?array
    {
        $connected = self::connectedSql('c');
        $group = LibraryGroup::preference('p');

        return DB::one(
            "SELECT u.id,$group AS group_id,c.google_subject AS account FROM users u
            JOIN google_connections c ON c.user_id=u.id AND $connected
            LEFT JOIN user_preferences p ON p.user_id=u.id WHERE u.id=? AND u.status='active'",
            [$user]
        );
    }

    private static function eligibleFile(array $user, string $id): ?array
    {
        $audience = Access::materialAudience('m', '?');

        return DB::one(
            "SELECT f.*,m.group_id,m.subject_id,m.category,m.title,m.library_subject,m.library_variant,m.library_teacher,COALESCE(s.title,m.course_title) AS subject_title
            FROM material_files f JOIN materials m ON m.id=f.material_id LEFT JOIN subjects s ON s.id=m.subject_id
            WHERE f.id=? AND f.file_status='available' AND m.visibility='group' AND m.deleted_at IS NULL
            AND (m.group_id=? OR m.owner_user_id=?) AND $audience",
            [$id, $user['group_id'], $user['id'], $user['id']]
        );
    }

    private function run(string $type, array $payload): void
    {
        if ($type === 'drive_delete') {
            $this->trashCopy($payload);
            self::saveDeletion($payload, 'deleted', null);

            return;
        }
        $user = self::recipient($payload['userId']);
        if (!$user || $type === 'drive_folder' && $user['group_id'] !== $payload['groupId']) {
            throw new ApiError(409, 'DRIVE_ACCESS_CHANGED', 'Доступ к библиотеке изменился');
        }

        $file = $type === 'drive_copy' ? self::eligibleFile($user, $payload['fileId']) : null;
        if ($type === 'drive_copy' && !$file) {
            throw new ApiError(409, 'DRIVE_ACCESS_CHANGED', 'Доступ к материалу изменился');
        }

        ($this->guard)();
        $authorization = (new GoogleDrive())->bearerFor($user['id'], $user['account']);
        $request = function (string $method, string $url, array $headers = [], ?string $body = null) use ($user, $file, $authorization): array {
            ($this->guard)();
            if (self::recipient($user['id']) !== $user || $file && !self::eligibleFile($user, $file['id'])) {
                throw new ApiError(409, 'DRIVE_ACCESS_CHANGED', 'Доступ к материалу изменился');
            }

            return DriveHttp::request($method, $url, [$authorization, ...$headers], $body);
        };
        if ($type === 'drive_folder') {
            $root = $this->folder($request, $user, 'root', 'StudPulse', null, 'root');
            if ($user['group_id'] !== null) {
                $this->prepareCatalog($request, $user, $root);
            }
            return;
        }

        try {
            $this->copy($request, $user, $file);
        } catch (ApiError $error) {
            if ($error->errorCode !== 'DRIVE_FOLDER_MISSING') {
                throw $error;
            }

            DB::run(
                "UPDATE google_drive_folders SET status='verify' WHERE user_id=? AND account_key=? AND status='ready'",
                [$user['id'], $user['account']]
            );
            $this->copy($request, $user, $file);
        }
    }

    public static function eraseAccountCopies(string $user, string $account): bool
    {
        $library = new self(
            static function (): void {
            }
        );
        $confirmed = true;
        $targets = DB::all(
            "SELECT c.recipient_user_id AS userId,c.material_file_id AS fileId,c.account_key AS account,c.drive_id AS driveId
        FROM google_drive_copies c
        WHERE c.recipient_user_id=? AND c.account_key=? AND c.drive_id IS NOT NULL AND c.status<>'deleted'
        AND NOT EXISTS (SELECT 1 FROM drive_sync_entries e JOIN drive_sync_roots r ON r.id=e.root_id
            WHERE r.user_id=c.recipient_user_id AND r.account_key=c.account_key AND e.remote_id=c.drive_id)",
            [$user, $account]
        );
        foreach ($targets as $target) {
            try {
                $library->trashCopy($target);
                self::saveDeletion($target, 'deleted', null);
            } catch (ApiError $error) {
                if (
                    !in_array(
                        $error->errorCode,
                        [
                            'DRIVE_DELETE_IDENTITY',
                            'GOOGLE_REAUTH_REQUIRED',
                            'GOOGLE_INVALID_GRANT',
                            'GOOGLE_TOKEN_UNREADABLE',
                        ],
                        true
                    )
                ) {
                    throw $error;
                }

                $confirmed = false;
            }
        }

        return $confirmed;
    }

    /**
     * Проверяет владельца, служебную метку и цепочку родителей. Удаление адресовано только подтверждённой
     * копии обычной библиотеки.
     */
    private function trashCopy(array $payload): void
    {
        if (
            DB::one(
                'SELECT e.id FROM drive_sync_entries e JOIN drive_sync_roots r ON r.id=e.root_id
            WHERE r.user_id=? AND r.account_key=? AND e.remote_id=?',
                [$payload['userId'], $payload['account'], $payload['driveId']]
            )
        ) {
            return;
        }

        ($this->guard)();
        $authorization = (new GoogleDrive())->bearerFor($payload['userId'], $payload['account']);
        $id = $payload['driveId'];
        $url = DriveHttp::API . 'files/' . rawurlencode($id) . '?fields=id,name,mimeType,parents,ownedByMe,appProperties,trashed';
        ($this->guard)();
        $response = DriveHttp::request('GET', $url, [$authorization]);
        if (in_array($response['status'], [404, 410], true)) {
            return;
        }

        $meta = $response['json'];
        $mark = hash('sha256', 'copy:' . $payload['userId'] . ':' . $payload['fileId']);
        if (
            ($meta['id'] ?? null) !== $id
            || ($meta['ownedByMe'] ?? false) !== true
            || ($meta['appProperties']['studpulse'] ?? null) !== $mark
        ) {
            throw new ApiError(409, 'DRIVE_DELETE_IDENTITY', 'Google Drive не подтвердил принадлежность копии');
        }
        if (!empty($meta['trashed'])) {
            return;
        }

        $guard = ['user_id' => $payload['userId'], 'account_key' => $payload['account']];
        $this->assertRegular(
            static fn(string $method, string $url): array => DriveHttp::request($method, $url, [$authorization]),
            $guard,
            $meta
        );
        $etag = $response['headers']['etag'] ?? null;
        ($this->guard)();
        $result = DriveHttp::request(
            'PATCH',
            $url,
            [
                $authorization,
                'Content-Type: application/json',
                ...$etag ? ['If-Match: ' . $etag] : [],
            ],
            '{"trashed":true}'
        );
        if (
            in_array($result['status'], [404, 410], true)
            || $result['status'] === 200 && !empty($result['json']['trashed'])
        ) {
            return;
        }

        throw new ApiError(502, 'DRIVE_DELETE_UNCONFIRMED', 'Google Drive не подтвердил удаление копии');
    }

    private static function saveDeletion(array $target, string $status, ?string $code): void
    {
        DB::run(
            'UPDATE google_drive_copies SET status=?,last_error_code=?,upload_session_encrypted=NULL,upload_offset=0
            WHERE material_file_id=? AND recipient_user_id=? AND account_key=? AND drive_id=?',
            [
                $status,
                $code,
                $target['fileId'],
                $target['userId'],
                $target['account'],
                $target['driveId'],
            ]
        );
    }

    private static function recordFailure(array $payload, string $code): void
    {
        $user = self::recipient($payload['userId']);
        if (!$user || !$file = self::eligibleFile($user, $payload['fileId'])) {
            return;
        }

        DB::run(
            "INSERT INTO google_drive_copies(material_file_id,recipient_user_id,account_key,sha256,status,last_error_code,attempts)
            VALUES(?,?,?,?,?,?,1) AS incoming ON DUPLICATE KEY UPDATE
            status=IF(google_drive_copies.account_key=incoming.account_key,incoming.status,google_drive_copies.status),
            last_error_code=IF(google_drive_copies.account_key=incoming.account_key,incoming.last_error_code,google_drive_copies.last_error_code),
            attempts=IF(google_drive_copies.account_key=incoming.account_key,google_drive_copies.attempts+1,google_drive_copies.attempts)",
            [
                $file['id'],
                $user['id'],
                $user['account'],
                $file['checksum_sha256'],
                'failed',
                $code,
            ]
        );
    }

    private static function courseKey(string $group, string $title): string
    {
        return 'course:' . hash('sha256', $group . ':' . mb_strtolower($title));
    }

    private function subjectFolder(callable $request, array $user, string $root, string $title, ?array $track): string
    {
        $key = self::courseKey($user['group_id'], $title);
        $folder = $this->folder($request, $user, $key, $title, 'root', $root);
        if (!$track) {
            return $folder;
        }

        $teacher = 'teacher:' . $track['subject'] . ':' . $track['variant'];

        return $this->folder($request, $user, $teacher . ':' . $key, $track['teacher'] ?: 'Подгруппа', $key, $folder);
    }

    /**
     * Находит подтверждённую папку пользовательских копий или создаёт её под проверенным родителем.
     * Служебная ветвь Draw недоступна для этой операции.
     */
    private function folder(
        callable $request,
        array $user,
        string $key,
        string $name,
        ?string $parentKey,
        string $parent,
    ): string {
        if (DriveLibraryTree::reservedName($name)) {
            throw new ApiError(422, 'DRIVE_DRAW_RESERVED', 'Название Draw зарезервировано для блокнотов.');
        }

        $params = [$user['id'], $user['account'], $key];
        $row = DB::one(
            'SELECT drive_id,status FROM google_drive_folders WHERE user_id=? AND account_key=? AND folder_key=?',
            $params
        );
        if (($row['status'] ?? null) === 'ready') {
            $ready = $this->metadata($request, $row['drive_id']);
            if ($ready && !empty($ready['id']) && empty($ready['trashed'])) {
                $this->assertRegular($request, ['user_id' => $user['id'], 'account_key' => $user['account']], $ready);

                return $row['drive_id'];
            }
        }
        if ($parent !== 'root') {
            $this->assertRegular(
                $request,
                ['user_id' => $user['id'], 'account_key' => $user['account']],
                $this->metadata($request, $parent) ?? []
            );
        }
        $mark = hash('sha256', 'folder:' . $user['id'] . ':' . $key);
        $id = $row['drive_id'] ?? null;
        $metadata = $id ? $this->metadata($request, $id) : null;
        if (!$metadata && ($row['status'] ?? '') !== 'pending') {
            $metadata = $this->findOwned($request, $mark);
            $id = $metadata['id'] ?? null;
        }
        if (
            $metadata
            && empty($metadata['trashed'])
            && ($parent === 'root' || in_array($parent, $metadata['parents'] ?? [], true))
        ) {
            $this->assertRemote($metadata, $id, $mark, self::FOLDER_MIME);
            $this->assertRegular($request, ['user_id' => $user['id'], 'account_key' => $user['account']], $metadata);
        } else {
            if (!$id || $metadata || ($row['status'] ?? '') === 'verify') {
                $id = $this->reserve($request);
            }
            DB::run(
                "INSERT INTO google_drive_folders(user_id,account_key,folder_key,parent_key,drive_id,status) VALUES(?,?,?,?,?,'pending')
                AS incoming ON DUPLICATE KEY UPDATE drive_id=incoming.drive_id,status='pending'",
                [...$params, $parentKey, $id]
            );
            $create = [
                'id' => $id,
                'name' => $name,
                'mimeType' => self::FOLDER_MIME,
                'parents' => [$parent],
                'appProperties' => ['studpulse' => $mark],
            ];
            $reply = $request(
                'POST',
                DriveHttp::API . 'files?fields=' . rawurlencode(self::FIELDS),
                ['Content-Type: application/json'],
                json_encode($create, JSON_THROW_ON_ERROR)
            );
            if ($reply['status'] === 404) {
                throw new ApiError(503, 'DRIVE_FOLDER_MISSING', 'Папка Google Drive недоступна');
            }

            $metadata = $reply['status'] === 409 ? $this->metadata($request, $id) : $reply['json'];
            $this->assertRemote($metadata, $id, $mark, self::FOLDER_MIME);
        }
        DB::run(
            "INSERT INTO google_drive_folders(user_id,account_key,folder_key,parent_key,drive_id,status) VALUES(?,?,?,?,?,'ready')
            AS incoming ON DUPLICATE KEY UPDATE drive_id=incoming.drive_id,status='ready'",
            [...$params, $parentKey, $id]
        );

        return $id;
    }

    /**
     * Сверяет локальный оригинал и удалённую копию. При обрыве может продолжить загрузку по сохранённой
     * сессии.
     */
    private function copy(callable $request, array $user, array $file): void
    {
        $ids = [$file['id'], $user['id']];
        $account = $user['account'];
        $row = DB::one(
            'SELECT * FROM google_drive_copies WHERE material_file_id=? AND recipient_user_id=?',
            $ids
        );
        if (!$row || $row['account_key'] !== $account) {
            DB::run(
                "INSERT INTO google_drive_copies(material_file_id,recipient_user_id,account_key,sha256) VALUES(?,?,?,?)
                AS incoming ON DUPLICATE KEY UPDATE account_key=incoming.account_key,drive_id=NULL,web_view_link=NULL,folder_drive_id=NULL,
                status='pending',attempts=0,last_error_code=NULL,upload_session_encrypted=NULL,upload_offset=0,synced_at=NULL",
                [...$ids, $account, $file['checksum_sha256']]
            );
            $row = DB::one(
                'SELECT * FROM google_drive_copies WHERE material_file_id=? AND recipient_user_id=?',
                $ids
            );
        }
        if ($row['status'] === 'synced') {
            return;
        }

        $keys = [...$ids, $account];
        $mark = hash('sha256', 'copy:' . $user['id'] . ':' . $file['id']);
        $path = Config::storage() . '/files/' . $file['storage_key'];
        if (!is_file($path) || !hash_equals($file['checksum_sha256'], @hash_file('sha256', $path) ?: '')) {
            throw new ApiError(409, 'DRIVE_SOURCE_INTEGRITY', 'Контрольная сумма оригинала не совпадает');
        }

        $id = $row['drive_id'];
        $session = $row['upload_session_encrypted'] ? Crypto::decrypt($row['upload_session_encrypted']) : null;
        if (!$session) {
            $metadata = $id ? $this->metadata($request, $id) : $this->findOwned($request, $mark);
            if ($metadata && empty($metadata['trashed'])) {
                $this->assertRegular($request, ['user_id' => $user['id'], 'account_key' => $account], $metadata);
                $this->complete($metadata, $metadata['id'], $mark, $file, $keys);

                return;
            }
            $root = $this->folder($request, $user, 'root', 'StudPulse', null, 'root');
            $track = $file['library_variant'] === null ? null : [
                'subject' => $file['library_subject'],
                'variant' => $file['library_variant'],
                'teacher' => $file['library_teacher'],
            ];
            $folder = $this->subjectFolder($request, $user, $root, $file['subject_title'] ?? 'Без предмета', $track);
            if (!$id || $metadata || $row['synced_at']) {
                $id = $this->reserve($request);
            }
            DB::run(
                "UPDATE google_drive_copies SET drive_id=?,folder_drive_id=?,status='pending',synced_at=NULL WHERE material_file_id=? AND recipient_user_id=? AND account_key=?",
                [$id, $folder, ...$keys]
            );
            $name = preg_replace('/[^\\p{L}\\p{N} ._()+–-]+/u', '_', $file['original_name']);
            $ext = pathinfo($name, PATHINFO_EXTENSION);
            $name = pathinfo($name, PATHINFO_FILENAME) . ' · v' . $file['version'] . ' · ' . substr($file['material_id'], 0, 8)
                . ($ext !== '' ? '.' . $ext : '');
            $body = [
                'id' => $id,
                'name' => $name,
                'mimeType' => $file['mime_type'],
                'parents' => [$folder],
                'appProperties' => ['studpulse' => $mark],
            ];
            if ((int) $file['size_bytes'] === 0) {
                [$url, $headers, $payload] = DriveHttp::emptyUpload($body, $file['mime_type'], self::FIELDS);
                $reply = $request('POST', $url, $headers, $payload);
                $this->complete(
                    $reply['status'] === 409 ? $this->metadata($request, $id) : $reply['json'],
                    $id,
                    $mark,
                    $file,
                    $keys
                );

                return;
            }
            $reply = $request(
                'POST',
                DriveHttp::UPLOAD . '?uploadType=resumable&fields=' . rawurlencode(self::FIELDS),
                [
                    'Content-Type: application/json',
                    'X-Upload-Content-Type: ' . $file['mime_type'],
                    'X-Upload-Content-Length: ' . $file['size_bytes'],
                ],
                json_encode($body, JSON_THROW_ON_ERROR)
            );
            if ($reply['status'] === 404) {
                throw new ApiError(503, 'DRIVE_FOLDER_MISSING', 'Папка Google Drive недоступна');
            }
            if ($reply['status'] === 409) {
                $this->complete($this->metadata($request, $id), $id, $mark, $file, $keys);

                return;
            }
            $session = $reply['headers']['location'] ?? '';
            if ($reply['status'] !== 200 || !str_starts_with($session, DriveHttp::UPLOAD . '?')) {
                throw new ApiError(502, 'DRIVE_SESSION', 'Google не подтвердил сессию загрузки');
            }

            DB::run(
                "UPDATE google_drive_copies SET status='uploading',upload_session_encrypted=?,upload_offset=0 WHERE material_file_id=? AND recipient_user_id=? AND account_key=?",
                [Crypto::encrypt($session), ...$keys]
            );
            $offset = 0;
        } else {
            $this->assertRegular(
                $request,
                ['user_id' => $user['id'], 'account_key' => $account],
                $this->metadata($request, $row['folder_drive_id']) ?? []
            );
            $reply = $request(
                'PUT',
                $session,
                ['Content-Length: 0', 'Content-Range: bytes */' . $file['size_bytes']],
                ''
            );
            if (in_array($reply['status'], [404, 410], true)) {
                DB::run(
                    "UPDATE google_drive_copies SET upload_session_encrypted=NULL,upload_offset=0,status='pending' WHERE material_file_id=? AND recipient_user_id=? AND account_key=?",
                    $keys
                );
                throw new ApiError(409, 'DRIVE_YIELD', 'Сессия загрузки обновляется');
            }
            if ($reply['status'] !== 308) {
                $this->complete($reply['json'], $id, $mark, $file, $keys);

                return;
            }
            $offset = $this->offset($reply, (int) $file['size_bytes']);
        }
        $size = (int) $file['size_bytes'];
        while ($offset < $size) {
            $length = min(self::CHUNK, $size - $offset);
            $bytes = file_get_contents($path, false, null, $offset, $length);
            if ($bytes === false || strlen($bytes) !== $length) {
                throw new ApiError(503, 'DRIVE_SOURCE_READ', 'Оригинал не прочитан');
            }

            $last = $offset + $length - 1;
            $reply = $request(
                'PUT',
                $session,
                [
                    'Content-Type: ' . $file['mime_type'],
                    'Content-Length: ' . $length,
                    "Content-Range: bytes $offset-$last/$size",
                ],
                $bytes
            );
            if ($reply['status'] !== 308) {
                $this->complete($reply['json'], $id, $mark, $file, $keys);

                return;
            }
            $next = $this->offset($reply, $size);
            if ($next <= $offset || $next > $last + 1) {
                throw new ApiError(502, 'DRIVE_RANGE', 'Google не подтвердил запись части файла');
            }

            $offset = $next;
            DB::run(
                'UPDATE google_drive_copies SET upload_offset=? WHERE material_file_id=? AND recipient_user_id=? AND account_key=?',
                [$offset, ...$keys]
            );
        }
        throw new ApiError(502, 'DRIVE_RANGE', 'Google не подтвердил завершение загрузки');
    }

    private function assertRegular(callable $request, array $guard, array $file): void
    {
        if (!DriveLibraryTree::remoteAllowed($guard, $file, fn(string $id) => $this->metadata($request, $id))) {
            throw new ApiError(409, 'DRIVE_DRAW_RESERVED', 'Папка Draw предназначена только для блокнотов.');
        }
    }

    private function reserve(callable $request): string
    {
        $reply = $request('GET', DriveHttp::API . 'files/generateIds?count=1&space=drive&type=files');
        $id = $reply['json']['ids'][0] ?? '';
        if (!is_string($id) || !preg_match('/^[A-Za-z0-9_-]{1,160}$/D', $id)) {
            throw new ApiError(502, 'DRIVE_ID', 'Google не выдал идентификатор файла');
        }

        return $id;
    }

    private function metadata(callable $request, string $id): ?array
    {
        $reply = $request(
            'GET',
            DriveHttp::API . 'files/' . rawurlencode($id) . '?fields=' . rawurlencode(self::FIELDS)
        );
        if (in_array($reply['status'], [404, 410], true)) {
            return null;
        }
        if ($reply['status'] !== 200 || !is_array($reply['json'])) {
            throw new ApiError(502, 'DRIVE_METADATA', 'Google не подтвердил данные файла');
        }

        return $reply['json'];
    }

    private function findOwned(callable $request, string $mark): ?array
    {
        $query = http_build_query(
            [
                'spaces' => 'drive',
                'q' => "trashed = false and appProperties has { key='studpulse' and value='$mark' }",
                'fields' => 'nextPageToken,files(' . self::FIELDS . ')',
                'pageSize' => 2,
            ],
            '',
            '&',
            PHP_QUERY_RFC3986
        );
        $reply = $request('GET', DriveHttp::API . 'files?' . $query);
        $files = $reply['json']['files'] ?? null;
        if (
            $reply['status'] !== 200
            || !is_array($files)
            || count($files) > 1
            || !empty($reply['json']['nextPageToken'])
        ) {
            throw new ApiError(502, 'DRIVE_LOOKUP', 'Google не подтвердил однозначную копию StudPulse');
        }

        return $files[0] ?? null;
    }

    private function assertRemote(?array $meta, string $id, string $mark, ?string $mime = null): void
    {
        if (
            ($meta['id'] ?? null) !== $id
            || ($meta['appProperties']['studpulse'] ?? null) !== $mark
            || $mime !== null && ($meta['mimeType'] ?? null) !== $mime
            || ($meta['ownedByMe'] ?? false) !== true
            || !empty($meta['trashed'])
        ) {
            throw new ApiError(502, 'DRIVE_UNCONFIRMED', 'Google не подтвердил созданный файл StudPulse');
        }
    }

    private function complete(?array $meta, string $id, string $mark, array $file, array $keys): void
    {
        $this->assertRemote($meta, $id, $mark);
        if (empty($meta['sha256Checksum'])) {
            throw new ApiError(503, 'DRIVE_CHECKSUM_PENDING', 'Google ещё не подтвердил контрольную сумму копии');
        }
        if (
            (string) ($meta['size'] ?? '') !== (string) $file['size_bytes']
            || !hash_equals($file['checksum_sha256'], strtolower($meta['sha256Checksum']))
        ) {
            throw new ApiError(502, 'DRIVE_CHECKSUM', 'Контрольная сумма копии Google Drive не совпадает');
        }

        DB::run(
            "UPDATE google_drive_copies SET drive_id=?,web_view_link=?,folder_drive_id=?,status='synced',last_error_code=NULL,
            upload_session_encrypted=NULL,upload_offset=?,synced_at=UTC_TIMESTAMP(6)
            WHERE material_file_id=? AND recipient_user_id=? AND account_key=?",
            [
                $id,
                self::link($id),
                $meta['parents'][0] ?? null,
                $file['size_bytes'],
                ...$keys,
            ]
        );
    }

    private function offset(array $reply, int $size): int
    {
        $range = $reply['headers']['range'] ?? '';
        if ($range === '') {
            return 0;
        }
        if (!preg_match('/^bytes=0-(\\d+)$/D', $range, $matches) || (int) $matches[1] >= $size - 1) {
            throw new ApiError(502, 'DRIVE_RANGE', 'Некорректная позиция загрузки Google Drive');
        }

        return (int) $matches[1] + 1;
    }
}
