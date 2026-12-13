<?php
declare(strict_types=1);
namespace StudPulse\Domain;
use StudPulse\Database\DB;
use StudPulse\Http\ApiError;
use StudPulse\Integrations\{DriveLibrary, DriveLibraryTree};
use StudPulse\Security\Auth;
/**
 * Проверяет доступ к материалам, учебным занятиям и заданиям с учётом группы, периода и владельца.
 */
final class Access
{
    public static function subject(Auth $a, ?string $id): ?array
    {
        return $id ? self::subjects($a, [$id])[0] : null;
    }
    public static function subjects(Auth $a, array $ids): array
    {
        if (!$ids) {
            return [];
        }
        $m = $a->group();
        $ids = array_unique(array_map(strtolower(...), $ids));
        $marks = implode(',', array_fill(0, count($ids), '?'));
        $rows = DB::all(
            "SELECT * FROM subjects WHERE group_id=? AND term_id=? AND id IN ($marks)",
            [$m['group_id'], $m['term_id'], ...$ids]
        );
        if (count($rows) !== count($ids)) {
            throw new ApiError(404, 'NOT_FOUND', 'Предмет не найден');
        }
        return $rows;
    }
    public static function meeting(Auth $a, ?string $id, ?array $scope = null): ?array
    {
        if (!$id) {
            return null;
        }
        return self::meetings($a, [$id], $scope)[0];
    }
    public static function meetings(Auth $a, array $ids, ?array $scope = null): array
    {
        if (!$ids) {
            return [];
        }
        $m = $scope ?? $a->group();
        $ids = array_map(strtolower(...), $ids);
        $idsForQuery = array_values(array_unique($ids));
        $in = implode(',', array_fill(0, count($idsForQuery), '?'));
        $rows = array_column(DB::all(
            "SELECT * FROM class_meetings WHERE id IN ($in) AND group_id=? AND term_id=?
               AND (subgroup_id IS NULL OR subgroup_id IN (SELECT subgroup_id FROM subgroup_memberships WHERE user_id=?))",
            [...$idsForQuery, $m['group_id'], $m['term_id'], $a->user['id']]
        ), null, 'id');
        $rows = array_change_key_case($rows);
        if (count($rows) !== count($idsForQuery)) {
            throw new ApiError(404, 'NOT_FOUND', 'Занятие не найдено');
        }
        return array_map(static fn(string $id): array => $rows[$id], $ids);
    }
    public static function homework(Auth $a, string $id, bool $edit = false, bool $details = false): array
    {
        [$scope, $params] = self::homeworkScope($a);
        $fields = '';
        $joins = '';
        if ($details) {
            $fields = ',COALESCE(h.ruz_subject_title,s.title) AS subject_title,(hc.user_id IS NOT NULL) AS completed';
            $joins = 'LEFT JOIN subjects s ON s.id=h.subject_id
                LEFT JOIN homework_completions hc ON hc.homework_id=h.id AND hc.user_id=?';
        }
        $r = DB::one(
            "SELECT h.*$fields FROM homework h $joins WHERE h.id=? AND $scope AND h.deleted_at IS NULL",
            $details ? [$a->user['id'], $id, ...$params] : [$id, ...$params]
        );
        if (!$r) {
            throw new ApiError(404, 'NOT_FOUND', 'Задание не найдено');
        }
        if ($edit && $r['author_user_id'] !== $a->user['id'] && !$a->canManageGroupContent()) {
            throw new ApiError(403, 'FORBIDDEN', 'Редактировать может автор или староста');
        }
        return $r;
    }
    public static function homeworkScope(Auth $a): array
    {
        return [
            '((h.group_id IS NULL AND h.term_id IS NULL AND h.author_user_id=?) OR (h.group_id=? AND h.term_id=?))',
            [$a->user['id'], $a->membership['group_id'] ?? '', $a->membership['term_id'] ?? ''],
        ];
    }
    /**
     * Проверяет право чтения или редактирования по владельцу, аудитории группы и текущему подключению.
     * Исключение служебных ветвей применяется до проверки ролей.
     */
    public static function material(
        Auth $a,
        string $id,
        bool $edit = false,
        bool $details = false,
        bool $lock = false
    ): array {
        $fields = $details ? ',u.display_name AS author_name,CASE WHEN m.subject_id IS NULL THEN m.course_title ELSE s.title END AS subject_title,g.canonical_code AS group_code' : '';
        $joins = $details ? 'LEFT JOIN users u ON u.id=m.owner_user_id LEFT JOIN subjects s ON s.id=m.subject_id LEFT JOIN academic_groups g ON g.id=m.group_id' : '';
        $audience = self::groupMaterialAudience('m', '?');
        $regular = self::regularMaterial('m');
        $r = DB::one(
            "SELECT m.* $fields FROM materials m $joins WHERE m.id=? AND m.deleted_at IS NULL
                AND $regular AND (BINARY m.visibility<>'group' OR $audience)" . ($lock ? ' FOR UPDATE OF m' : ''),
            [$id, $a->user['id']]
        );
        if (!$r) {
            throw new ApiError(404, 'NOT_FOUND', 'Материал не найден');
        }
        if ($r['visibility'] === 'group') {
            $group = LibraryGroup::selected($a->user['id']);
            $outsideGroup = $group !== null && $r['group_id'] !== $group;
            if ($outsideGroup && (!$edit || $r['owner_user_id'] !== $a->user['id'])) {
                throw new ApiError(404, 'NOT_FOUND', 'Материал не найден');
            }
            if ($edit && !$r['drive_root_id'] || $r['group_id'] !== ($a->membership['group_id'] ?? null)) {
                DriveLibrary::requireConnection($a);
            }
        } elseif ($r['owner_user_id'] !== $a->user['id']) {
            throw new ApiError(404, 'NOT_FOUND', 'Материал не найден');
        }
        if ($edit && $r['owner_user_id'] !== $a->user['id']) {
            throw new ApiError(403, 'FORBIDDEN', 'Действие доступно автору');
        }
        return $r;
    }
    public static function regularMaterial(string $material): string
    {
        return DriveLibraryTree::regularMaterial($material);
    }
    /**
     * Строит общий SQL-предикат аудитории. Он применяется к материалам и копиям, чтобы смена группы или
     * подгруппы учитывалась одинаково.
     */
    public static function materialAudience(string $material, string $viewer): string
    {
        return self::regularMaterial($material) . ' AND ' . self::groupMaterialAudience($material, $viewer);
    }
    private static function groupMaterialAudience(string $material, string $viewer): string
    {
        $group = LibraryGroup::preference('vp', 'vu.id');
        return "EXISTS(SELECT 1 FROM users vu LEFT JOIN user_preferences vp ON vp.user_id=vu.id WHERE vu.id=$viewer
            AND (($material.drive_root_id IS NULL AND NOT EXISTS(SELECT 1 FROM drive_sync_entries se WHERE se.material_id=$material.id AND se.last_direction='pull'))
                OR EXISTS(SELECT 1 FROM group_memberships verified
                    JOIN terms vt ON vt.id=verified.term_id AND vt.archived_at IS NULL AND UTC_DATE() BETWEEN vt.begins_at AND vt.ends_at
                    WHERE verified.user_id=vu.id AND verified.group_id=$material.group_id
                    AND verified.term_id=$material.term_id AND verified.valid_from<=UTC_TIMESTAMP(6) AND verified.valid_to>UTC_TIMESTAMP(6)))
            AND ($material.library_variant IS NULL OR ($material.group_id=$group AND EXISTS(
                SELECT 1 FROM academic_groups vg WHERE vg.id=$material.group_id AND (
                    COALESCE(vp.preferences->>'$.subgroups.group','')<>SHA2(LOWER(TRIM(vg.canonical_code)),256)
                    OR COALESCE(JSON_UNQUOTE(JSON_EXTRACT(vp.preferences,CONCAT('$.subgroups.',$material.library_subject))),'')
                        IN ('',$material.library_variant)))))
            AND NOT EXISTS(SELECT 1 FROM material_lessons ml JOIN class_meetings cm ON cm.id=ml.meeting_id
            WHERE ml.material_id=$material.id AND (cm.group_id<>$material.group_id OR cm.term_id<>$material.term_id
            OR (cm.subgroup_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM subgroup_memberships sm
                WHERE sm.subgroup_id=cm.subgroup_id AND sm.user_id=vu.id)))))";
    }
    public static function materialReadScope(Auth $a, ?bool $groupAvailable = null): array
    {
        $uid = $a->user['id'];
        $regular = self::regularMaterial('m');
        $private = "(m.visibility='private' AND m.owner_user_id=?)";
        $groupAvailable ??= $a->membership !== null || DriveLibrary::connection($a) !== null;
        if (!$groupAvailable) {
            return ["($regular AND $private)", [$uid], null];
        }
        $group = LibraryGroup::selected($uid);
        $audience = self::groupMaterialAudience('m', '?');
        $filter = $group === null ? '' : ' AND m.group_id=?';
        return [
            "($regular AND ($private OR (m.visibility='group'$filter AND $audience)))",
            $group === null ? [$uid, $uid] : [$uid, $group, $uid],
            $group,
        ];
    }
    public static function audit(
        Auth $a,
        string $action,
        string $type,
        string $id,
        string $correlation,
        ?string $groupId = null,
    ): void {
        DB::run(
            'INSERT INTO audit_events(id,actor_user_id,target_group_id,action,target_type,target_id,result,correlation_id) VALUES(?,?,?,?,?,?,?,?)',
            [
                DB::id(),
                $a->user['id'],
                $groupId ?? $a->membership['group_id'] ?? null,
                $action,
                $type,
                $id,
                'success',
                $correlation,
            ]
        );
    }
}
