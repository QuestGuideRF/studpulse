<?php
declare(strict_types=1);
namespace StudPulse\Http;
use StudPulse\Config;
use StudPulse\Database\DB;
use StudPulse\Domain\{Input, Access, FilePreview, LessonLibrary, LibraryGroup, LibraryTracks, MaterialStorage};
use StudPulse\Security\Auth;
use StudPulse\Integrations\{DriveLibrary, DriveLibraryTree, DriveSync};
use StudPulse\Bars\{BarsOfficialAdapter, ProviderFactory};
/**
 * Обслуживает библиотеку материалов, версии файлов и привязку к общей папке Google Drive.
 */
final class MaterialsController
{
    private const CATEGORIES = ['examples', 'materials', 'lectures'];
    private function treeRoot(Auth $a): ?array
    {
        $root = $a->membership ? DriveSync::groupRoot($a->membership) : null;
        return $root && DriveLibraryTree::path($root, $root['folder_id']) ? $root : null;
    }
    public function groups(Auth $a): array
    {
        return ['items' => LibraryGroup::catalog()];
    }
    public function subjects(Auth $a): array
    {
        $m = $a->membership;
        if ($root = $this->treeRoot($a)) {
            $tree = [
                'id' => $root['folder_id'],
                'name' => $root['folder_name'],
                'ready' => (bool) $root['tree_ready'],
            ];
            if (($_GET['tree'] ?? '') === '1') {
                return ['groupAvailable' => true, 'tree' => $tree];
            }
        } else {
            $tree = null;
        }
        $groupAvailable = $m !== null || DriveLibrary::connection($a) !== null;
        $folders = $m ? DB::all(
            'SELECT id,title FROM subjects WHERE group_id=? AND term_id=? AND archived_at IS NULL ORDER BY title',
            [$m['group_id'], $m['term_id']]
        ) : [];
        $groupFolders = $publishItems = $teacherFolders = [];
        if ($groupAvailable) {
            [$scope, $params, $group] = Access::materialReadScope($a, $groupAvailable);
            $groupFolders = DB::all(
                "SELECT DISTINCT s.id,COALESCE(s.title,m.course_title) AS title,IF(s.id IS NULL,NULL,g.canonical_code) AS group_code
                FROM materials m LEFT JOIN subjects s ON s.id=m.subject_id LEFT JOIN academic_groups g ON g.id=m.group_id
                WHERE $scope AND m.visibility='group' AND m.deleted_at IS NULL AND COALESCE(s.title,m.course_title) IS NOT NULL ORDER BY title,group_code",
                $params
            );
            $teacherFolders = DB::all(
                "SELECT m.subject_id,m.course_title,m.library_variant,MAX(NULLIF(m.library_teacher,'')) AS teacher
                FROM materials m WHERE $scope AND m.visibility='group' AND m.deleted_at IS NULL AND m.library_variant IS NOT NULL
                GROUP BY m.subject_id,m.course_title,m.library_variant ORDER BY teacher",
                $params
            );
            if ($group !== null) {
                $publishItems = DB::all(
                    'SELECT s.id,s.title FROM subjects s JOIN terms t ON t.id=s.term_id
                    WHERE s.group_id=? AND s.archived_at IS NULL AND t.archived_at IS NULL
                    AND UTC_DATE() BETWEEN t.begins_at AND t.ends_at ORDER BY s.title',
                    [$group]
                );
                $listed = array_column($groupFolders, 'id');
                foreach ($publishItems as $item) {
                    if (!in_array($item['id'], $listed, true)) {
                        $groupFolders[] = $item;
                    }
                }
                usort(
                    $groupFolders,
                    static fn(array $a, array $b): int => strnatcasecmp($a['title'], $b['title'])
                );
            }
        } else {
            $group = LibraryGroup::selected($a->user['id']);
        }
        $private = DB::all(
            "SELECT DISTINCT course_title AS title FROM materials m WHERE owner_user_id=? AND visibility='private' AND deleted_at IS NULL AND course_title IS NOT NULL AND "
                . Access::regularMaterial('m')
                . " ORDER BY course_title",
            [$a->user['id']]
        );
        $provider = ProviderFactory::make($a);
        if ($provider instanceof BarsOfficialAdapter) {
            try {
                array_push($private, ...$provider->getSubjects($m['term_id'] ?? '')->items);
            } catch (ApiError) {
            }
        }
        $seen = [];
        foreach ($folders as $row) {
            $seen[mb_strtolower($row['title'])] = true;
        }
        foreach ($private as $row) {
            $title = $row['title'];
            $key = mb_strtolower($title);
            if ($title !== '' && !isset($seen[$key])) {
                $folders[] = ['id' => null, 'title' => $title];
                $seen[$key] = true;
            }
        }
        usort($folders, static fn(array $a, array $b): int => strnatcasecmp($a['title'], $b['title']));
        return [
            'items' => $folders,
            'groupItems' => $groupFolders,
            'publishItems' => $publishItems,
            'categories' => self::CATEGORIES,
            'groupAvailable' => $groupAvailable,
            'selectedGroupId' => $group,
            'teacherFolders' => $teacherFolders,
            'tree' => $tree,
        ];
    }
    /**
     * Применяет область видимости, ветвь библиотеки и поисковые фильтры до подсчёта и выдачи страницы
     * результатов.
     */
    public function list(Auth $a): array
    {
        [$limit, $cursor] = Input::page();
        $groupAvailable = null;
        if (($_GET['visibility'] ?? '') === 'group' && !$a->membership) {
            DriveLibrary::requireConnection($a);
            $groupAvailable = true;
        }
        [$scope, $p] = Access::materialReadScope($a, $groupAvailable);
        $w = '';
        $tree = null;
        if (isset($_GET['directory'])) {
            $root = $this->treeRoot($a) ?? throw new ApiError(404, 'DRIVE_FOLDER_MISSING', 'Общая папка группы не подключена.');
            $folder = DriveSync::id($_GET['directory']);
            $tree = DriveLibraryTree::listing($root, $folder);
            $w .= " AND m.visibility='group' AND m.group_id=? AND m.term_id=? AND (
                EXISTS(SELECT 1 FROM drive_sync_entries entry WHERE entry.material_id=m.id AND entry.root_id=? AND entry.parent_id=?
                    AND entry.state NOT IN ('archived','remote_missing') AND entry.local_file_id IS NOT NULL)
                OR (m.drive_root_id=? AND m.drive_parent_id=? AND NOT EXISTS(
                    SELECT 1 FROM drive_sync_entries entry WHERE entry.root_id=? AND entry.material_id=m.id AND entry.local_file_id IS NOT NULL)))";
            array_push(
                $p,
                $root['group_id'],
                $root['term_id'],
                $root['id'],
                $folder,
                $root['id'],
                $folder,
                $root['id']
            );
        }
        if ($cursor) {
            $w .= ' AND m.id>?';
            $p[] = $cursor;
        }
        if (!empty($_GET['subject'])) {
            $subject = Input::id($_GET['subject']);
            $w .= " AND (m.subject_id=? OR (m.visibility='private' AND m.subject_id IS NULL
                AND m.course_title=(SELECT title FROM subjects WHERE id=?)))";
            array_push($p, $subject, $subject);
        } elseif (!empty($_GET['course'])) {
            $w .= ' AND m.course_title=?';
            $p[] = Input::text($_GET, 'course', 240);
        }
        if (($_GET['unfiled'] ?? '') === '1') {
            $w .= ' AND m.subject_id IS NULL AND m.course_title IS NULL';
        }
        if (isset($_GET['category'])) {
            $w .= ' AND m.category=?';
            $p[] = $this->category($_GET['category']);
        }
        if (isset($_GET['teacher'])) {
            $variant = Input::text($_GET, 'teacher', 64);
            if (!preg_match('/^[a-f0-9]{64}$/D', $variant)) {
                throw new ApiError(422, 'VALIDATION', 'Некорректная подгруппа');
            }
            $w .= ' AND m.library_variant=?';
            $p[] = $variant;
        } elseif (($_GET['common'] ?? '') === '1') {
            $w .= ' AND m.library_variant IS NULL';
        }
        if (!empty($_GET['q'])) {
            $w .= ' AND (m.title LIKE ? OR m.description LIKE ?)';
            $q = '%' . Input::text($_GET, 'q', 100) . '%';
            array_push($p, $q, $q);
        }
        if (in_array($_GET['visibility'] ?? '', ['private', 'group'], true)) {
            $w .= ' AND m.visibility=?';
            $p[] = $_GET['visibility'];
        }
        if (($_GET['mine'] ?? '') === '1') {
            $w .= ' AND m.owner_user_id=?';
            $p[] = $a->user['id'];
        }
        $view = $_GET['view'] ?? '';
        $select = match ($view) {
            'picker' => 'SELECT m.id,m.title FROM materials m',
            'directory' => 'SELECT m.id,m.title,u.display_name AS author_name FROM materials m JOIN users u ON u.id=m.owner_user_id',
            default => null,
        };
        if ($select === null) {
            $cards = $view === 'cards';
            $fields = $cards ? 'm.id,m.title,m.category,m.created_at,m.library_teacher' : 'm.*,g.canonical_code AS group_code';
            $count = $cards
                ? "EXISTS(SELECT 1 FROM material_files mf WHERE mf.material_id=m.id AND mf.file_status<>'deleted')"
                : "(SELECT COUNT(*) FROM material_files mf WHERE mf.material_id=m.id AND mf.file_status<>'deleted')";
            $select = "SELECT $fields,u.display_name AS author_name,COALESCE(s.title,m.course_title) AS subject_title,
                $count AS file_count,
                (SELECT MIN(cm.start_at) FROM material_lessons ml JOIN class_meetings cm ON cm.id=ml.meeting_id WHERE ml.material_id=m.id) AS lesson_start
                FROM materials m JOIN users u ON u.id=m.owner_user_id LEFT JOIN subjects s ON s.id=m.subject_id";
            if (!$cards) $select .= ' LEFT JOIN academic_groups g ON g.id=m.group_id';
        }
        $rows = DB::all(
            "$select
            WHERE $scope AND m.deleted_at IS NULL $w ORDER BY m.id LIMIT "
                . ($limit + 1),
            $p
        );
        $more = count($rows) > $limit;
        if ($more) {
            array_pop($rows);
        }
        return ['items' => $rows, 'nextCursor' => $more ? end($rows)['id'] : null, 'directory' => $tree];
    }
    public function detail(Auth $a, string $id): array
    {
        $m = Access::material($a, $id, details: true);
        $m['lessons'] = DB::all(
            'SELECT cm.id,cm.start_at,cm.end_at,cm.class_type FROM material_lessons ml JOIN class_meetings cm ON cm.id=ml.meeting_id WHERE ml.material_id=? ORDER BY cm.start_at',
            [$id]
        );
        if ($m['visibility'] === 'group' && $connection = DriveLibrary::connection($a)) {
            $account = $connection['google_subject'];
            $receivesCopies = LibraryGroup::selected($a->user['id']) === $m['group_id'] || $m['owner_user_id'] === $a->user['id'];
            $m['files'] = DB::all(
                "SELECT f.id,f.original_name,f.mime_type,f.size_bytes,f.checksum_sha256,f.version,f.file_status,f.created_at,
                CASE WHEN f.file_status='available' THEN COALESCE(c.status,IF(?,'pending',NULL)) END AS drive_status,
                CASE WHEN f.file_status='available' AND c.status='synced' THEN c.web_view_link END AS drive_url,
                c.last_error_code AS drive_error
                FROM material_files f LEFT JOIN google_drive_copies c ON c.material_file_id=f.id AND c.recipient_user_id=? AND c.account_key=?
                WHERE f.material_id=? AND f.file_status<>'deleted' ORDER BY f.version DESC",
                [(int) $receivesCopies, $a->user['id'], $account, $id]
            );
        } else {
            $m['files'] = DB::all(
                'SELECT id,original_name,mime_type,size_bytes,checksum_sha256,version,file_status,created_at FROM material_files WHERE material_id=? AND file_status<>\'deleted\' ORDER BY version DESC',
                [$id]
            );
        }
        return $m;
    }
    public function lesson(Auth $a): array
    {
        $connection = $a->membership ? DriveLibrary::connection($a) : DriveLibrary::requireConnection($a);
        $lesson = LessonLibrary::resolve($a, Input::text($_GET, 'ref', 3000));
        [$scope, $params] = Access::materialReadScope($a, true);
        $items = $lesson['id'] ? DB::all(
            "SELECT m.id,m.title,m.category,m.created_at,u.display_name AS author_name FROM material_lessons ml
            JOIN materials m ON m.id=ml.material_id JOIN users u ON u.id=m.owner_user_id
            WHERE ml.meeting_id=? AND m.visibility='group' AND m.deleted_at IS NULL AND $scope ORDER BY m.created_at DESC LIMIT 100",
            [$lesson['id'], ...$params]
        ) : [];
        return [
            'lesson' => $lesson,
            'items' => $items,
            'canPublish' => $connection !== null,
        ];
    }
    public function create(Auth $a, Request $r): array
    {
        $visibility = Input::text($r->body, 'visibility', 16);
        if (!in_array($visibility, ['private', 'group'], true)) {
            throw new ApiError(422, 'VALIDATION', 'Некорректная видимость');
        }
        $m = null;
        $root = $folder = null;
        if (isset($r->body['directory'])) {
            $root = $visibility === 'group' ? $this->treeRoot($a) : null;
            $folder = DriveSync::id($r->body['directory']);
            if (!$root || !DriveLibraryTree::path($root, $folder)) {
                throw new ApiError(404, 'DRIVE_FOLDER_MISSING', 'Папка недоступна в библиотеке группы.');
            }
        }
        if ($visibility === 'group') {
            if (!$root) {
                DriveLibrary::requireConnection($a);
            }
            $m = $root ? $a->membership + ['code' => $a->membership['canonical_code']] : LibraryGroup::scope(LibraryGroup::selected($a->user['id']) ?? throw new ApiError(422, 'LIBRARY_GROUP_REQUIRED', 'Выберите группу для публикации в настройках'));
        }
        $subjectId = Input::id($r->body['subjectId'] ?? null);
        $subject = $m && $subjectId ? DB::one(
            'SELECT id,title FROM subjects WHERE id=? AND group_id=? AND term_id=? AND archived_at IS NULL',
            [$subjectId, $m['group_id'], $m['term_id']]
        ) ?? throw new ApiError(404, 'NOT_FOUND', 'Предмет выбранной группы не найден') : Access::subject($a, $subjectId);
        $ref = Input::text($r->body, 'lessonRef', 3000, false);
        $resolved = $m && $ref !== '' ? LessonLibrary::resolve($a, $ref, true) : null;
        if (
            $root
            && ($ref !== '' || !empty($r->body['meetingIds']) || $m['group_id'] !== $root['group_id'] || $m['term_id'] !== $root['term_id'])
        ) {
            throw new ApiError(422, 'DRIVE_FOLDER_SCOPE', 'Выбранная папка не подходит для этой публикации.');
        }
        if ($ref !== '' && !$resolved) {
            throw new ApiError(422, 'LESSON_SCOPE', 'К паре можно прикрепить групповой материал');
        }
        if ($resolved) {
            $m = LessonLibrary::scope($a);
            $subject = ['id' => $resolved['subject_id']];
        }
        $course = Input::text($r->body, 'courseTitle', 240, false);
        if ($m && !$root && !$subject && $course === '') {
            throw new ApiError(422, 'SUBJECT_REQUIRED', 'Выберите или укажите предмет для группового материала');
        }
        if ($course !== '' && $subject) {
            throw new ApiError(422, 'COURSE_SCOPE', 'Выберите предмет из списка или укажите название');
        }
        $category = $this->category($r->body['category'] ?? ($resolved ? 'lectures' : 'materials'));
        $lessons = $r->body['meetingIds'] ?? [];
        if (!is_array($lessons) || count($lessons) > 30) {
            throw new ApiError(422, 'VALIDATION', 'Слишком много занятий');
        }
        if ($resolved) {
            $lessons[] = $resolved['id'];
        }
        $meetingIds = array_map(
            static fn(mixed $lesson): string => Input::id($lesson) ?? throw new ApiError(
                422,
                'SUBJECT_MISMATCH',
                'Укажите занятия выбранного предмета.'
            ),
            $lessons
        );
        $links = [];
        $id = DB::id();
        foreach (Access::meetings($a, $meetingIds, $m) as $meeting) {
            if ($subject && $meeting['subject_id'] !== $subject['id']) {
                throw new ApiError(422, 'SUBJECT_MISMATCH', 'Укажите занятия выбранного предмета.');
            }
            $links[$meeting['id']] = [$id, $meeting['id']];
        }
        $track = $resolved ? $resolved['track'] ?? null : ($m && !$root ? LibraryTracks::forSubject(
            $a->user['id'],
            $m['code'],
            $subject['title'] ?? $course,
            Input::text($r->body, 'libraryVariant', 64, false)
        ) : null);
        DB::run(
            'INSERT INTO materials(id,owner_user_id,group_id,term_id,subject_id,visibility,title,description,category,course_title,library_subject,library_variant,library_teacher,drive_root_id,drive_parent_id) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)',
            [
                $id,
                $a->user['id'],
                $m['group_id'] ?? null,
                $m['term_id'] ?? null,
                $subject['id'] ?? null,
                $visibility,
                Input::text($r->body, 'title'),
                Input::text($r->body, 'description', 50000, false, 65535),
                $category,
                $course === '' ? null : $course,
                $track['subject'] ?? null,
                $track['variant'] ?? null,
                $track['teacher'] ?? null,
                $root['id'] ?? null,
                $folder,
            ]
        );
        if ($links) {
            $values = implode(',', array_fill(0, count($links), '(?,?)'));
            DB::run(
                "INSERT IGNORE INTO material_lessons(material_id,meeting_id) VALUES $values",
                array_merge(...array_values($links))
            );
        }
        Access::audit($a, 'material.create', 'material', $id, $r->correlationId, $m['group_id'] ?? null);
        return $this->detail($a, $id);
    }
    private function category(mixed $category): string
    {
        if (!in_array($category, self::CATEGORIES, true)) {
            throw new ApiError(422, 'CATEGORY', 'Выберите папку: examples, materials или lectures.');
        }
        return $category;
    }
    public function update(Auth $a, Request $r, string $id): array
    {
        $material = Access::material($a, $id, true, lock: true);
        $title = array_key_exists('title', $r->body) ? Input::text($r->body, 'title') : $material['title'];
        $description = array_key_exists('description', $r->body) ? Input::text($r->body, 'description', 50000, false, 65535) : $material['description'];
        $category = $this->category($r->body['category'] ?? $material['category']);
        DB::run(
            'UPDATE materials SET title=?,description=?,category=?,updated_at=UTC_TIMESTAMP(6) WHERE id=?',
            [$title, $description, $category, $id]
        );
        Access::audit($a, 'material.update', 'material', $id, $r->correlationId);
        return ['updated' => true, 'id' => $id];
    }
    public function storeFiles(Auth $a, Request $r, string $id): array
    {
        $material = Access::material($a, $id, true);
        $files = Request::uploadedFiles();
        if (!$files || isset($_FILES['file'], $_FILES['files'])) {
            throw new ApiError(422, 'UPLOAD_FAILED', 'Выберите файлы для загрузки');
        }
        $validated = [];
        foreach ($files as $file) {
            if (in_array($file['error'] ?? null, [UPLOAD_ERR_INI_SIZE, UPLOAD_ERR_FORM_SIZE], true)) {
                throw new ApiError(413, 'UPLOAD_LIMIT', 'Файл превышает лимит загрузки');
            }
            $temp = $file['tmp_name'] ?? null;
            if (
                !is_string($file['name'] ?? null)
                || ($file['error'] ?? null) !== UPLOAD_ERR_OK
                || !is_string($temp)
                || !is_uploaded_file($temp)
            ) {
                throw new ApiError(422, 'UPLOAD_FAILED', 'Не удалось загрузить один из файлов');
            }
            $bytes = filesize($temp);
            if ($bytes === false) {
                throw new ApiError(503, 'STORAGE', 'Не удалось определить размер файла');
            }
            $name = mb_substr(basename(str_replace('\\', '/', $file['name'])), 0, 240);
            $name = preg_replace('/[\x00-\x1F\x7F]/', '_', $name) ?: 'download';
            $hash = Request::uploadHash($temp);
            if ($hash === false) {
                throw new ApiError(503, 'STORAGE', 'Не удалось прочитать загруженный файл');
            }
            $validated[] = [$temp, $name, $bytes, $hash];
        }
        DB::one('SELECT id FROM users WHERE id=? FOR UPDATE', [$material['owner_user_id']]);
        if (!DB::one('SELECT id FROM materials WHERE id=? AND deleted_at IS NULL FOR UPDATE', [$id])) {
            throw new ApiError(404, 'NOT_FOUND', 'Материал не найден');
        }
        $replaces = Input::id($r->body['replaces'] ?? null);
        if (
            $replaces
            && (count($validated) !== 1 || !DB::one(
                "SELECT id FROM material_files WHERE id=? AND material_id=? AND file_status='available'",
                [$replaces, $id]
            ))
        ) {
            throw new ApiError(422, 'FILE_VERSION', 'Выберите один файл для новой версии');
        }
        $dir = Config::storage() . '/files';
        if (!is_dir($dir)) {
            mkdir($dir, 0700, true);
        }
        $version = (int) DB::one(
            'SELECT COALESCE(MAX(version),0) AS version FROM material_files WHERE material_id=?',
            [$id]
        )['version'];
        $duplicates = MaterialStorage::duplicates($material['owner_user_id'], array_column($validated, 3));
        $saved = $moved = $rows = $local = [];
        try {
            foreach ($validated as [$temp, $name, $bytes, $hash]) {
                $key = DB::id();
                $fid = DB::id();
                $path = $dir . '/' . $key;
                $linked = isset($local[$hash]) ? @link($local[$hash], $path)
                    : MaterialStorage::linkDuplicate($material['owner_user_id'], $path, $bytes, $hash, $duplicates[$hash] ?? []);
                if (!$linked && !move_uploaded_file($temp, $path)) {
                    throw new ApiError(503, 'STORAGE', 'Хранилище недоступно');
                }
                $moved[] = $local[$hash] = $path;
                chmod($path, 0600);
                $rows[] = [$fid, $id, $key, $name, 'application/octet-stream', $bytes, $hash, ++$version, 'available'];
                $saved[] = ['id' => $fid, 'fileStatus' => 'available', 'version' => $version];
            }
            DB::insertRows(
                'INSERT INTO material_files(id,material_id,storage_key,original_name,mime_type,size_bytes,checksum_sha256,version,file_status)',
                $rows
            );
            if ($replaces) {
                DB::run(
                    'INSERT IGNORE INTO drive_sync_versions(root_id,file_id)
                    SELECT e.root_id,e.local_file_id FROM drive_sync_entries e JOIN drive_sync_roots r ON r.id=e.root_id
                    WHERE e.material_id=? AND e.local_file_id=? AND (r.user_id=? OR r.id=?) AND r.active=1',
                    [$id, $replaces, $a->user['id'], $material['drive_root_id']]
                );
                DB::run(
                    'UPDATE drive_sync_entries SET local_file_id=? WHERE material_id=? AND local_file_id=? AND root_id IN
                    (SELECT id FROM drive_sync_roots WHERE (user_id=? OR id=?) AND active=1)',
                    [
                        $saved[0]['id'],
                        $id,
                        $replaces,
                        $a->user['id'],
                        $material['drive_root_id'],
                    ]
                );
            }
            DB::run('UPDATE materials SET updated_at=UTC_TIMESTAMP(6) WHERE id=?', [$id]);
            if ($material['visibility'] === 'group') {
                \StudPulse\Domain\Notices::material(
                    $id,
                    $a->user['id'],
                    array_column($validated, 1),
                    $saved[0]['id'],
                    $a->user['display_name']
                );
            }
        } catch (\Throwable $e) {
            foreach ($moved as $path) {
                unlink($path);
            }
            throw $e;
        }
        return [
            ...$saved[0],
            'files' => $saved,
            'groupMaterial' => $material['visibility'] === 'group' && !$material['drive_root_id'],
            'materialId' => $id,
        ];
    }
    public function delete(Auth $a, Request $r, string $id): array
    {
        $material = Access::material($a, $id, true, lock: true);
        DB::run('UPDATE materials SET deleted_at=UTC_TIMESTAMP(6) WHERE id=?', [$id]);
        DB::run("UPDATE material_files SET file_status='deleted' WHERE material_id=?", [$id]);
        Access::audit($a, 'material.delete', 'material', $id, $r->correlationId);
        return [
            'deleted' => true,
            'groupMaterial' => $material['visibility'] === 'group',
            'materialId' => $id,
        ];
    }
    public function deleteFile(Auth $a, Request $r, string $id): array
    {
        $file = DB::one("SELECT material_id FROM material_files WHERE id=? AND file_status<>'deleted'", [$id]);
        if (!$file) {
            throw new ApiError(404, 'NOT_FOUND', 'Файл не найден');
        }
        $material = Access::material($a, $file['material_id'], true, lock: true);
        DB::run("UPDATE material_files SET file_status='deleted' WHERE id=?", [$id]);
        Access::audit($a, 'material.file.delete', 'material', $material['id'], $r->correlationId);
        return [
            'deleted' => true,
            'groupMaterial' => $material['visibility'] === 'group',
            'materialId' => $material['id'],
        ];
    }
    public function syncCopies(Auth $a, Request $r, string $id): array
    {
        $phase = $r->body['phase'] ?? null;
        if (!in_array($phase, ['copy', 'delete'], true)) {
            throw new ApiError(422, 'DRIVE_ACTION', 'Выберите действие с копиями');
        }
        if ($phase === 'copy') {
            Access::material($a, $id, true);
        } elseif (
            !DB::one(
                "SELECT id FROM materials m WHERE id=? AND owner_user_id=? AND visibility='group' AND "
                . Access::regularMaterial('m'),
                [$id, $a->user['id']]
            )
        ) {
            throw new ApiError(404, 'NOT_FOUND', 'Материал не найден');
        }
        $after = DriveLibrary::cursor($r->body['after'] ?? '');
        $files = $r->body['files'] ?? [];
        if (
            !is_array($files)
            || count($files) > 20
            || count(array_filter($files, static fn($file) => Input::id($file) !== null)) !== count($files)
        ) {
            throw new ApiError(422, 'DRIVE_ACTION', 'Некорректный список файлов');
        }
        return DriveLibrary::execute(material: $id, phase: $phase, after: $after, files: array_values($files));
    }
    /**
     * Освобождает локальные байты удалённых версий, когда связанные фоновые операции уже не требуют
     * оригинал.
     */
    public static function releaseDeletedFiles(string $id): void
    {
        $released = [];
        foreach (
            DB::all(
                "SELECT id,storage_key,size_bytes FROM material_files f WHERE material_id=? AND file_status='deleted'
            AND NOT EXISTS(SELECT 1 FROM drive_sync_entries e WHERE e.local_file_id=f.id OR e.base_file_id=f.id)
            AND NOT EXISTS(SELECT 1 FROM drive_sync_versions v WHERE v.file_id=f.id)",
                [$id]
            ) as $file
        ) {
            $path = MaterialStorage::path($file);
            if ((!is_file($path) || unlink($path)) && (int) $file['size_bytes'] !== 0) {
                $released[] = $file['id'];
            }
        }
        foreach (array_chunk($released, 500) as $ids) {
            $marks = implode(',', array_fill(0, count($ids), '?'));
            DB::run("UPDATE material_files SET size_bytes=0 WHERE id IN ($marks) AND file_status='deleted'", $ids);
        }
    }
    /**
     * Проверяет право чтения связанного материала и целостность файла. При отсутствии оригинала может
     * поставить восстановление из общей папки в очередь.
     */
    private function readableFile(Auth $a, string $id): array
    {
        $f = DB::one('SELECT * FROM material_files WHERE id=?', [$id]);
        if (!$f || $f['file_status'] === 'deleted') {
            throw new ApiError(404, 'NOT_FOUND', 'Файл не найден');
        }
        $material = Access::material($a, $f['material_id']);
        $path = MaterialStorage::path($f);
        if (
            !MaterialStorage::available($f)
            || ($_GET['preview'] ?? '') !== '1' && !MaterialStorage::matches($path, $f)
        ) {
            if (DriveSync::queueRepair($f, $material)) {
                throw new ApiError(
                    423,
                    'FILE_REPAIR_PENDING',
                    'Копия недоступна. Файл поставлен на восстановление из Google Drive. Откройте его позже.'
                );
            }
            throw new ApiError(
                404,
                'FILE_MISSING',
                'Копия файла недоступна в хранилище, общей папки для восстановления нет.'
            );
        }
        return [$f, $path];
    }
    public function preview(Auth $a, string $id): array
    {
        [$file, $path] = $this->readableFile($a, $id);
        return FilePreview::read($path, $file['original_name']);
    }
    public function download(Auth $a, string $id): never
    {
        [$f, $path] = $this->readableFile($a, $id);
        $requested = ($_GET['preview'] ?? '') === '1';
        $share = ($_GET['share'] ?? '') === '1';
        $mime = $requested || $share ? FilePreview::mime($path) : 'application/octet-stream';
        $inline = $requested && (FilePreview::mediaKind($mime) !== null || $mime === 'text/plain');
        $size = filesize($path);
        if ($size === false) {
            throw new ApiError(503, 'STORAGE', 'Не удалось определить размер файла');
        }
        $stream = fopen($path, 'rb');
        if ($stream === false) {
            throw new ApiError(503, 'STORAGE', 'Не удалось открыть файл');
        }
        [$start, $length] = self::fileRange($size, $inline ? $_SERVER['HTTP_RANGE'] ?? '' : '');
        fseek($stream, $start);
        header('Content-Type: ' . ($inline || $share ? $mime : 'application/octet-stream'));
        header('X-Content-Type-Options: nosniff');
        header('Content-Length: ' . $length);
        if ($inline) {
            header('Accept-Ranges: bytes');
        }
        header('Cache-Control: private, no-store');
        if ($inline && $mime === 'application/pdf') {
            header('X-Frame-Options: SAMEORIGIN');
            header("Content-Security-Policy: default-src 'none'; frame-ancestors 'self'");
        } else {
            header("Content-Security-Policy: sandbox; default-src 'none'; frame-ancestors 'none'");
        }
        header(
            'Content-Disposition: ' . ($inline ? 'inline' : 'attachment') . '; filename="download"; filename*=UTF-8\'\''
                . rawurlencode($f['original_name'])
        );
        while ($length > 0 && !connection_aborted()) {
            $chunk = fread($stream, min($length, 1024 * 1024));
            if ($chunk === false || $chunk === '') {
                break;
            }
            echo $chunk;
            $length -= strlen($chunk);
        }
        fclose($stream);
        exit;
    }
    private static function fileRange(int $size, string $range): array
    {
        if (!preg_match('/^bytes=(\d*)-(\d*)$/D', $range, $matches) || $matches[1] === '' && $matches[2] === '') {
            return [0, $size];
        }
        [, $first, $last] = $matches;
        $start = $first === '' ? max(0, $size - (int) $last) : (int) $first;
        $end = $first === '' || $last === '' ? $size - 1 : min($size - 1, (int) $last);
        if ($start > $end) {
            header('Content-Range: bytes */' . $size);
            throw new ApiError(416, 'FILE_RANGE', 'Часть файла недоступна');
        }
        http_response_code(206);
        header("Content-Range: bytes $start-$end/$size");
        return [$start, $end - $start + 1];
    }
}
