<?php
declare(strict_types=1);
namespace StudPulse\Integrations;
use StudPulse\Database\DB;
use StudPulse\Draw\CloudJobs;
use StudPulse\Http\ApiError;
/**
 * Определяет доступное дерево материалов Google Drive и исключает служебное хранилище Draw.
 */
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
        return self::$drawIds[$account] ??= array_fill_keys(
            array_column(
                DB::all(
                    'SELECT file_id FROM draw_drive_item_ids WHERE account_hash=? AND confirmed=1',
                    [$account]
                ),
                'file_id'
            ),
            true
        );
    }
    public static function isDraw(array $root, array $file): bool
    {
        return isset($file['appProperties']['drawKey']) || isset($file['appProperties']['spDrawOwner']) || ($file['mimeType'] ?? null) === DriveSync::FOLDER && self::reservedName($file['name'] ?? '') || isset($file['id']) && isset(self::ids($root)[$file['id']]);
    }
    /**
     * Проверяет все ветви родителей удалённого объекта. Недоступный родитель, цикл или принадлежность
     * ветви Draw препятствуют использованию объекта в библиотеке.
     */
    public static function remoteAllowed(array $root, array $file, callable $metadata, ?callable $onReserved = null): bool
    {
        $checked = [];
        $visit = static function (array $node) use ($root, $metadata, $onReserved, &$checked, &$visit): bool {
            $id = $node['id'] ?? null;
            if (!$id) {
                return false;
            }
            if (self::isDraw($root, $node)) {
                if ($onReserved !== null) {
                    $onReserved($node);
                }
                return false;
            }
            if (array_key_exists($id, $checked)) {
                return $checked[$id];
            }
            $checked[$id] = false;
            foreach ($node['parents'] ?? [] as $parent) {
                if (!$visit($metadata($parent) ?? [])) {
                    return false;
                }
            }
            return $checked[$id] = true;
        };
        return $visit($file);
    }
    /**
     * Возвращает SQL-предикат для фильтрации до подсчёта и пагинации. Рекурсивное множество охватывает
     * известные служебные папки, их потомков и подтверждённые идентификаторы Draw.
     */
    public static function regularMaterial(string $material): string
    {
        $folderName = static fn(string $column): string => "LOWER(REGEXP_REPLACE($column,'^[[:space:]]+|[[:space:]]+$',''))='draw'";
        // У локального материала без связей с Drive нет предков в служебной ветви Draw.
        return "(($material.drive_root_id IS NULL AND NOT EXISTS(
            SELECT 1 FROM drive_sync_entries local_entry WHERE local_entry.material_id=$material.id
        )) OR (NOT EXISTS(
            WITH RECURSIVE reserved(root_id,remote_id) AS (
                SELECT r.id,r.folder_id FROM drive_sync_roots r WHERE "
            . $folderName('r.folder_name')
            . "
                UNION DISTINCT SELECT f.root_id,f.remote_id FROM drive_sync_folders f WHERE "
            . $folderName('f.name')
            . "
                UNION DISTINCT SELECT r.id,CONVERT(d.file_id USING ascii) COLLATE ascii_bin
                    FROM drive_sync_roots r JOIN draw_drive_item_ids d
                    ON d.user_id=r.user_id AND d.account_hash=SHA2(CONCAT(r.user_id,':',r.account_key),256) AND d.confirmed=1
                UNION DISTINCT SELECT f.root_id,f.remote_id FROM drive_sync_folders f
                    JOIN reserved p ON p.root_id=f.root_id AND p.remote_id=f.parent_id
            )
            SELECT 1 FROM reserved p
            WHERE (p.root_id=$material.drive_root_id AND p.remote_id=$material.drive_parent_id)
               OR EXISTS (SELECT 1 FROM drive_sync_entries e WHERE e.material_id=$material.id AND e.root_id=p.root_id
                    AND (e.remote_id=p.remote_id OR e.parent_id=p.remote_id))
        ) AND NOT EXISTS(SELECT 1 FROM drive_sync_entries x WHERE x.material_id=$material.id AND x.error_code='DRIVE_DRAW_RESERVED')))";
    }
    /**
     * Архивирует локальные связи обычной библиотеки со служебной ветвью. Сами объекты Google Drive
     * остаются в хранилище Draw.
     */
    public static function detachDraw(array $root, ?string $id = null): void
    {
        $account = CloudJobs::owner($root['user_id'], $root['account_key']);
        DB::run(
            "WITH RECURSIVE reserved(id) AS (
            SELECT remote_id FROM drive_sync_folders WHERE root_id=? AND LOWER(REGEXP_REPLACE(name,'^[[:space:]]+|[[:space:]]+$',''))='draw'
            UNION DISTINCT SELECT CONVERT(file_id USING ascii) COLLATE ascii_bin
                FROM draw_drive_item_ids WHERE account_hash=? AND confirmed=1
            UNION DISTINCT SELECT CAST(? AS CHAR(160) CHARACTER SET ascii) COLLATE ascii_bin
            UNION DISTINCT SELECT f.remote_id FROM drive_sync_folders f JOIN reserved r ON f.parent_id=r.id WHERE f.root_id=?
        )
        UPDATE drive_sync_entries e
        SET e.state='archived',e.resolution=NULL,e.upload_session=NULL,e.upload_file_id=NULL,e.error_code='DRIVE_DRAW_RESERVED'
        WHERE e.root_id=? AND (e.remote_id IN (SELECT id FROM reserved) OR e.parent_id IN (SELECT id FROM reserved))
          AND COALESCE(e.error_code,'')<>'DRIVE_DRAW_RESERVED'",
            [
                $root['id'],
                $account,
                $id,
                $root['id'],
                $root['id'],
            ]
        );
    }
    public static function path(array $root, string $folder): ?array
    {
        $path = [];
        // UNION DISTINCT ограничивает обход даже при цикле. Ветвь не выходит за пределы одного root_id.
        $parents = $folder === $root['folder_id'] ? [] : array_column(DB::all(
            'WITH RECURSIVE chain(id,parent_id,name,restricted) AS (
                SELECT remote_id,parent_id,name,restricted FROM drive_sync_folders WHERE root_id=? AND remote_id=?
                UNION DISTINCT
                SELECT f.remote_id,f.parent_id,f.name,f.restricted FROM drive_sync_folders f
                JOIN chain c ON f.root_id=? AND f.remote_id=c.parent_id WHERE c.parent_id<>?
            ) SELECT * FROM chain',
            [$root['id'], $folder, $root['id'], $root['folder_id']]
        ), null, 'id');
        while ($folder !== $root['folder_id']) {
            $row = $parents[$folder] ?? null;
            unset($parents[$folder]);
            if (!$row || $row['restricted'] || self::isDraw($root, $row + ['mimeType' => DriveSync::FOLDER])) {
                return null;
            }
            $path[] = ['id' => $row['id'], 'name' => $row['name']];
            $folder = $row['parent_id'];
        }
        if (
            self::isDraw(
                $root,
                ['id' => $folder, 'name' => $root['folder_name'], 'mimeType' => DriveSync::FOLDER]
            )
        ) {
            return null;
        }
        $path[] = ['id' => $folder, 'name' => $root['folder_name']];
        return array_reverse($path);
    }
    public static function listing(array $root, string $folder): array
    {
        $path = self::path($root, $folder) ?? throw new ApiError(404, 'DRIVE_FOLDER_MISSING', 'Папка не найдена в библиотеке группы.');
        $items = DB::all(
            'SELECT remote_id AS id,name FROM drive_sync_folders
            WHERE root_id=? AND parent_id=? AND restricted=0 ORDER BY name,remote_id',
            [$root['id'], $folder]
        );
        return [
            'path' => $path,
            'items' => array_values(
                array_filter(
                    $items,
                    static fn(array $item): bool => !self::isDraw($root, $item + ['mimeType' => DriveSync::FOLDER])
                )
            ),
        ];
    }
    public static function remember(array $root, array $folder, ?string $scan): void
    {
        $id = DriveSync::id($folder['id']);
        $parent = DriveSync::id($folder['parents'][0] ?? null);
        DB::run(
            "INSERT INTO drive_sync_folders(root_id,remote_id,parent_id,name,restricted,scan_id)
            VALUES(?,?,?,?,? OR EXISTS(SELECT 1 FROM google_drive_folders WHERE user_id=? AND account_key=?
                AND drive_id=? AND folder_key LIKE 'teacher:%'),?)
            AS incoming ON DUPLICATE KEY UPDATE parent_id=incoming.parent_id,name=incoming.name,restricted=incoming.restricted,
            scan_id=COALESCE(incoming.scan_id,drive_sync_folders.scan_id)",
            [
                $root['id'],
                $id,
                $parent,
                $folder['name'],
                (int) self::isDraw($root, $folder),
                $root['user_id'],
                $root['account_key'],
                $id,
                $scan,
            ]
        );
    }
}
