<?php
declare(strict_types=1);

namespace StudPulse\Http;

use StudPulse\Database\DB;
use StudPulse\Draw\{Archives, CloudJobs, Input};
use StudPulse\Domain\Access;
use StudPulse\Security\Auth;

final class DrawController
{
    public static function records(string $user): array
    {
        $payload = Archives::notebookExistsSql();
        return DB::all("SELECT b.id,b.title,b.subject_id,b.stamp,b.revision,b.deleted_at,b.updated_at,
            (b.deleted_at IS NOT NULL AND NOT $payload) AS purged,
            (SELECT COUNT(*) FROM draw_book_deltas d WHERE d.user_id=b.user_id AND d.book_id=b.id) AS delta_count,
            (SELECT MIN(created_at) FROM draw_book_deltas d WHERE d.user_id=b.user_id AND d.book_id=b.id) AS delta_since
            FROM draw_notebooks b WHERE b.user_id=? ORDER BY b.updated_at DESC", [$user]);
    }

    public function library(Auth $auth): array
    {
        $auth->browserOnly();
        return ['items'=>self::records($auth->user['id'])];
    }

    public function catalog(Auth $auth): array
    {
        $auth->browserOnly();
        $rows = DB::all('SELECT kind,id,stamp,data FROM draw_catalog WHERE user_id=?', [$auth->user['id']]);
        return ['items'=>array_map(static function (array $row): array {
            $row['data'] = json_decode($row['data'], true, 32, JSON_THROW_ON_ERROR);
            return $row;
        }, $rows)];
    }

    public function saveCatalog(Auth $auth, Request $request, string $id): array
    {
        $auth->browserOnly();
        $params = $request->body;
        if (isset($params['profile']) && is_string($params['profile']) && strlen($params['profile']) <= 2_097_152) {
            try { $params['data'] = json_decode($params['profile'], true, 24, JSON_THROW_ON_ERROR); }
            catch (\JsonException) { throw new ApiError(422, 'DRAW_CATALOG', 'Образцы почерка повреждены.'); }
        }
        $stamp = Input::id('stamp', false, $params);
        $expected = Input::id('expected', true, $params);
        $kind = $params['kind'] ?? null;
        $data = $params['data'] ?? null;
        $invalid = static fn() => new ApiError(422, 'DRAW_CATALOG', 'Некорректные данные каталога Draw.');
        if (!is_array($data) || !is_string($data['title'] ?? null) || !trim($data['title']) || mb_strlen($data['title']) > 120) throw $invalid();
        if ($kind === 'subject') {
            if (!is_string($data['color'] ?? null) || !preg_match('/^#[0-9a-f]{6}$/iD', $data['color'])) throw $invalid();
            $data = ['title'=>trim($data['title']), 'color'=>$data['color'], 'deleted'=>($data['deleted'] ?? false) === true,
                'seeded'=>($data['seeded'] ?? false) === true];
        } elseif ($kind === 'handwriting' && $id === '00000000-0000-4000-8000-000000000001') {
            $glyphs = $data['glyphs'] ?? null;
            if (!is_array($glyphs) || count($glyphs) > 300) throw $invalid();
            foreach ($glyphs as $char=>$glyph) {
                if (mb_strlen((string)$char) !== 1 || !is_array($glyph)) throw $invalid();
                $variants = $glyph['variants'] ?? [];
                if (!is_array($variants) || !array_is_list($variants) || count($variants) > 6) throw $invalid();
                foreach ([$glyph,...$variants] as $sample) {
                    if (!is_array($sample) || (!is_float($sample['advance'] ?? null) && !is_int($sample['advance'] ?? null))
                        || $sample['advance'] < .05 || $sample['advance'] > 4 || !is_array($sample['paths'] ?? null) || !array_is_list($sample['paths']) || count($sample['paths']) > 40) throw $invalid();
                    foreach ($sample['paths'] as $path) {
                        if (!is_array($path) || !array_is_list($path) || count($path) > 1500) throw $invalid();
                        foreach ($path as $point) {
                            if (!is_array($point) || !array_is_list($point) || count($point) !== 2) throw $invalid();
                            foreach ($point as $value) if ((!is_float($value) && !is_int($value)) || $value < -1 || $value > 4) throw $invalid();
                        }
                    }
                }
            }
            $data = ['title'=>trim($data['title']), 'glyphs'=>(object)$glyphs];
        } else throw $invalid();
        $user = $auth->user['id'];
        return DB::transaction(static function () use ($user,$kind,$id,$expected,$stamp,$data): array {
            DB::one('SELECT id FROM users WHERE id=? FOR UPDATE', [$user]);
            $old = DB::one('SELECT stamp FROM draw_catalog WHERE user_id=? AND kind=? AND id=? FOR UPDATE', [$user,$kind,$id]);
            if (($old['stamp'] ?? '') === $stamp) return ['stamp'=>$stamp];
            if (($old['stamp'] ?? '') !== $expected) throw new ApiError(409, 'DRAW_CATALOG_VERSION', 'Каталог изменился на другом устройстве.');
            DB::run('INSERT INTO draw_catalog(user_id,kind,id,stamp,data) VALUES(?,?,?,?,?) AS incoming ON DUPLICATE KEY UPDATE stamp=incoming.stamp,data=incoming.data',
                [$user,$kind,$id,$stamp,json_encode($data, JSON_THROW_ON_ERROR | JSON_UNESCAPED_UNICODE)]);
            return ['stamp'=>$stamp];
        });
    }

    public function save(Auth $auth, Request $request, string $id): array
    {
        $auth->browserOnly();
        $user = $auth->user['id'];
        $stamp = Input::id('stamp');
        $expected = Input::id('expected', true);
        $title = trim(Input::value('title', 720));
        $subject = Input::id('subject', true) ?: null;
        if ($subject !== null
            && !DB::one("SELECT 1 FROM draw_catalog WHERE user_id=? AND kind='subject' AND id=?", [$user,$subject])
            && !DB::one('SELECT 1 FROM draw_notebooks WHERE user_id=? AND id=? AND subject_id=?', [$user,$id,$subject])) {
            Access::subject($auth,$subject);
        }
        $deleted = Input::value('deleted', 1) === '1';
        $purged = Input::value('purged', 1) === '1';
        $delta = !$purged && Input::value('delta', 1) === '1';
        $compact = !$delta && !$purged && Input::value('compact', 1) === '1';
        if ($title === '' || mb_strlen($title) > 180) throw new ApiError(422, 'VALIDATION', 'Укажите название блокнота.');
        $file = $purged ? null : Input::file('application/zip');
        try {
            return DB::transaction(static function () use ($user, $id, $stamp, $expected, $title, $subject, $deleted, $purged, $delta, $compact, $file): array {
                if ((DB::one('SELECT status FROM users WHERE id=? FOR UPDATE', [$user])['status'] ?? '') !== 'active') throw new ApiError(403, 'DRAW_OWNER', 'Аккаунт недоступен.');
                $old = DB::one('SELECT stamp,revision,deleted_at FROM draw_notebooks WHERE user_id=? AND id=? FOR UPDATE', [$user, $id]);
                if (($old['stamp'] ?? null) === $stamp) {
                    if ($compact && $expected === $stamp &&
                        DB::one('SELECT 1 FROM draw_book_deltas WHERE user_id=? AND book_id=? AND created_at<UTC_TIMESTAMP(6)-INTERVAL 30 DAY LIMIT 1',[$user,$id])) {
                        Archives::write($file,'notebook',[$user,$id]);
                        DB::run('DELETE FROM draw_book_deltas WHERE user_id=? AND book_id=?',[$user,$id]);
                    }
                    return ['stamp'=>$stamp, 'revision'=>(int)$old['revision']];
                }
                if (($old['stamp'] ?? '') !== $expected) throw new ApiError(409, 'DRAW_VERSION', 'Блокнот изменился на другом устройстве.');
                if ($purged && $old && !$old['deleted_at']) throw new ApiError(409, 'DRAW_VERSION', 'Активный блокнот нельзя удалить окончательно.');
                if ($delta && (!$old || !Archives::hasArchive($id,$user))) {
                    throw new ApiError(409,'DRAW_CHECKPOINT','Нужна полная копия блокнота.');
                }
                $revision = 1 + (int)($old['revision'] ?? 0);
                DB::run('INSERT INTO draw_notebooks(user_id,id,stamp,title,subject_id,revision,deleted_at)
                    VALUES(?,?,?,?,?,?,IF(?,UTC_TIMESTAMP(6),NULL)) AS incoming
                    ON DUPLICATE KEY UPDATE stamp=incoming.stamp,title=incoming.title,subject_id=incoming.subject_id,
                    revision=incoming.revision,deleted_at=IF(incoming.deleted_at IS NULL,NULL,COALESCE(draw_notebooks.deleted_at,incoming.deleted_at)),updated_at=UTC_TIMESTAMP(6)',
                    [$user, $id, $stamp, $title, $subject, $revision, (int)($deleted || $purged)]);
                if ($delta) {
                    DB::run('INSERT INTO draw_book_deltas(user_id,book_id,stamp,previous_stamp,revision) VALUES(?,?,?,?,?)',
                        [$user,$id,$stamp,$expected,$revision]);
                    Archives::write($file,'delta',[$user,$id,$stamp]);
                } else {
                    DB::run('DELETE FROM draw_book_deltas WHERE user_id=? AND book_id=?',[$user,$id]);
                    if ($file) Archives::write($file,'notebook',[$user,$id]);
                    else Archives::clear('notebook',[$user,$id]);
                }
                return ['stamp'=>$stamp, 'revision'=>$revision];
            });
        } finally {
            if ($file) fclose($file);
        }
    }

    public function download(Auth $auth, string $id): never
    {
        $auth->browserOnly();
        $user = $auth->user['id'];
        $delta = Input::id('delta',true);
        $file = DB::transaction(static function () use ($user,$id,$delta) {
            $row = DB::one('SELECT stamp FROM draw_notebooks WHERE user_id=? AND id=? FOR SHARE', [$user,$id]);
            if (!$row) throw new ApiError(404, 'DRAW_ARCHIVE', 'Блокнот недоступен.');
            if (isset($_GET['stamp']) && $_GET['stamp'] !== $row['stamp']) throw new ApiError(409,'DRAW_VERSION','Блокнот изменился на другом устройстве.');
            return $delta ? Archives::read('delta',[$user,$id,$delta])
                : Archives::read('notebook',[$user,$id]);
        });
        Archives::download($file);
    }

    public function deltas(Auth $auth, string $id): array
    {
        $auth->browserOnly();
        $user = $auth->user['id'];
        return DB::transaction(static function () use ($user,$id): array {
            $current = DB::one('SELECT stamp FROM draw_notebooks WHERE user_id=? AND id=? FOR SHARE',[$user,$id]);
            if (!$current) throw new ApiError(404,'DRAW_ARCHIVE','Блокнот недоступен.');
            $expected = Input::id('stamp',true);
            if ($expected && $current['stamp'] !== $expected) throw new ApiError(409,'DRAW_VERSION','Блокнот изменился на другом устройстве.');
            return ['items'=>DB::all('SELECT stamp,previous_stamp FROM draw_book_deltas WHERE user_id=? AND book_id=? ORDER BY revision',[$user,$id])];
        });
    }

    public function status(Auth $auth): array
    {
        $auth->browserOnly();
        $account = CloudJobs::account($auth->user['id']);
        return ['connected'=>$account!==null, 'account'=>$account?CloudJobs::owner($auth->user['id'],$account):null,
            'discovery'=>$account!==null && CloudJobs::discoversFiles($auth->user['id'])];
    }

    public function driveIndex(Auth $auth): array
    {
        $auth->browserOnly();
        $drive=CloudJobs::drive($auth->user['id']);
        return ($_GET['changes']??'')==='1'?$drive->indexSince(Input::value('cursor',2048)):$drive->index();
    }

    public function driveSnapshots(Auth $auth): array
    {
        $auth->browserOnly();
        return CloudJobs::drive($auth->user['id'])->snapshots(Input::id('book'));
    }

    public function driveContent(Auth $auth): never
    {
        $auth->browserOnly();
        $file = Input::value('fileId',160);
        Archives::download(CloudJobs::drive($auth->user['id'])->content(Input::id('book',$file !== ''),Input::value('version',24),$file));
    }

    public function driveAcknowledge(Auth $auth, Request $request): array
    {
        $auth->browserOnly();
        $user = $auth->user['id'];
        $book = Input::id('book',params:$request->body);
        if (!DB::one('SELECT 1 FROM draw_notebooks WHERE user_id=? AND id=?', [$user,$book])) throw new ApiError(404, 'DRAW_ARCHIVE','Сначала сохраните тетрадь в StudPulse.');
        return CloudJobs::drive($user)->acknowledge(Input::value('fileId',160,params:$request->body), $book, Input::value('version',24,params:$request->body));
    }

    public function driveUpload(Auth $auth): array
    {
        $auth->browserOnly();
        return CloudJobs::submit($auth->user['id']);
    }

    public function driveTrash(Auth $auth, Request $request): array
    {
        $auth->browserOnly();
        return CloudJobs::drive($auth->user['id'])->trash(Input::id('book',params:$request->body),Input::value('expected',24,params:$request->body));
    }

    public function driveState(Auth $auth, Request $request): array
    {
        $auth->browserOnly();
        $params = $request->body;
        if (!is_bool($params['trashed'] ?? null)) throw new ApiError(422,'DRAW_TRASH','Укажите состояние корзины.');
        return CloudJobs::drive($auth->user['id'])->setTrashed(Input::id('book',params:$params),Input::value('expected',24,params:$params),$params['trashed']);
    }

    public function driveProfile(Auth $auth, Request $request): array
    {
        $auth->browserOnly();
        $user = $auth->user['id'];
        $stamp = Input::id('stamp',params:$request->body);
        $profile = DB::one("SELECT data FROM draw_catalog WHERE user_id=? AND kind='handwriting' AND stamp=?",[$user,$stamp]);
        if (!$profile) throw new ApiError(409,'DRAW_CATALOG_VERSION','Почерк изменился на другом устройстве.');
        return CloudJobs::drive($user)->backupProfile($stamp,$profile['data']);
    }
}
