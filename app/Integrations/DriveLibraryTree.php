<?php
declare(strict_types=1);

namespace StudPulse\Integrations;

use StudPulse\Database\DB;
use StudPulse\Draw\CloudJobs;
use StudPulse\Http\ApiError;

final class DriveLibraryTree
{
    private static array $drawIds = [];

    public static function reservedName(string $name): bool
    {
        return mb_strtolower(preg_replace('/^[\s\p{Z}]+|[\s\p{Z}]+$/u', '', $name) ?? $name) === 'draw';
    }

    private static function ids(array $root): array
    {
        $account = CloudJobs::owner($root['user_id'], $root['account_key']);
        return self::$drawIds[$account] ??= array_fill_keys(array_column(DB::all(
            'SELECT file_id FROM draw_drive_item_ids WHERE account_hash=? AND confirmed=1', [$account]
        ), 'file_id'), true);
    }

    public static function isDraw(array $root, array $file): bool
    {
        return isset($file['appProperties']['drawKey'], $file['appProperties']['spDrawOwner'])
            || (($file['mimeType'] ?? null) === DriveSync::FOLDER && self::reservedName($file['name'] ?? ''))
            || (isset($file['id']) && isset(self::ids($root)[$file['id']]));
    }

    public static function remoteAllowed(array $root, array $file, callable $metadata): bool
    {
        $seen = [];
        while (isset($file['id'])) {
            if (self::isDraw($root, $file) || isset($seen[$file['id']])) return false;
            $seen[$file['id']] = true;
            $parent = $file['parents'][0] ?? null;
            if (!$parent) return true;
            $file = $metadata($parent) ?? [];
        }
        return false;
    }

    public static function detachDraw(array $root, ?string $id = null): void
    {
        $account = CloudJobs::owner($root['user_id'], $root['account_key']);
        DB::run("WITH RECURSIVE reserved(id) AS (
            SELECT remote_id FROM drive_sync_folders WHERE root_id=? AND LOWER(REGEXP_REPLACE(name,'^[[:space:]]+|[[:space:]]+$',''))='draw'
            UNION DISTINCT SELECT CONVERT(file_id USING ascii) COLLATE ascii_bin
                FROM draw_drive_item_ids WHERE account_hash=? AND confirmed=1
            UNION DISTINCT SELECT CAST(? AS CHAR(160) CHARACTER SET ascii) COLLATE ascii_bin
            UNION DISTINCT SELECT f.remote_id FROM drive_sync_folders f JOIN reserved r ON f.parent_id=r.id WHERE f.root_id=?
        )
        UPDATE drive_sync_entries e
        SET e.state='archived',e.resolution=NULL,e.upload_session=NULL,e.upload_file_id=NULL,e.error_code='DRIVE_DRAW_RESERVED'
        WHERE e.root_id=? AND (e.remote_id IN (SELECT id FROM reserved) OR e.parent_id IN (SELECT id FROM reserved))
          AND COALESCE(e.error_code,'')<>'DRIVE_DRAW_RESERVED'", [$root['id'], $account, $id, $root['id'], $root['id']]);
    }

    public static function path(array $root, string $folder): ?array
    {
        $path = [];
        $seen = [];
        while ($folder !== $root['folder_id']) {
            if (isset($seen[$folder])) return null;
            $seen[$folder] = true;
            $row = DB::one('SELECT remote_id AS id,parent_id,name,restricted FROM drive_sync_folders WHERE root_id=? AND remote_id=?', [$root['id'], $folder]);
            if (!$row || $row['restricted'] || self::isDraw($root, $row + ['mimeType'=>DriveSync::FOLDER])) return null;
            $path[] = ['id'=>$row['id'], 'name'=>$row['name']];
            $folder = $row['parent_id'];
        }
        if (self::isDraw($root, ['id'=>$folder,'name'=>$root['folder_name'],'mimeType'=>DriveSync::FOLDER])) return null;
        $path[] = ['id'=>$folder, 'name'=>$root['folder_name']];
        return array_reverse($path);
    }

    public static function listing(array $root, string $folder): array
    {
        $path = self::path($root, $folder) ?? throw new ApiError(404, 'DRIVE_FOLDER_MISSING', 'Папка не найдена в библиотеке группы.');
        $items = DB::all('SELECT remote_id AS id,name FROM drive_sync_folders
            WHERE root_id=? AND parent_id=? AND restricted=0 ORDER BY name,remote_id', [$root['id'], $folder]);
        return ['path'=>$path, 'items'=>array_values(array_filter($items,
            static fn(array $item): bool => !self::isDraw($root, $item + ['mimeType'=>DriveSync::FOLDER])))];
    }

    public static function remember(array $root, array $folder, ?string $scan): void
    {
        $id = DriveSync::id($folder['id']);
        $parent = DriveSync::id($folder['parents'][0] ?? null);
        $restricted = self::isDraw($root, $folder) || DB::one("SELECT 1 FROM google_drive_folders WHERE user_id=? AND account_key=?
            AND drive_id=? AND folder_key LIKE 'teacher:%' LIMIT 1", [$root['user_id'], $root['account_key'], $id]);
        DB::run('INSERT INTO drive_sync_folders(root_id,remote_id,parent_id,name,restricted,scan_id) VALUES(?,?,?,?,?,?)
            AS incoming ON DUPLICATE KEY UPDATE parent_id=incoming.parent_id,name=incoming.name,restricted=incoming.restricted,
            scan_id=COALESCE(incoming.scan_id,drive_sync_folders.scan_id)',
            [$root['id'], $id, $parent, $folder['name'], (int)$restricted, $scan]);
    }
}
