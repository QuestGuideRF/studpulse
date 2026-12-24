<?php
declare(strict_types=1);

namespace StudPulse\Ntb;

use StudPulse\Database\DB;
use StudPulse\Http\ApiError;
use StudPulse\Security\Crypto;

/** User-created selections only. Never store external pages, URLs or availability. */
final class Selections
{
    private static function decode(string $value): array
    {
        return json_decode(Crypto::decrypt($value), true, 12, JSON_THROW_ON_ERROR);
    }

    public static function list(string $user): array
    {
        $rows = DB::all('SELECT selection FROM ntb_books WHERE user_id=? ORDER BY updated_at DESC, notice_id', [$user]);
        return array_map(static fn($r)=>self::decode($r['selection']), $rows);
    }

    public static function change(string $user, array $input): array
    {
        $id = Catalog::id($input['id'] ?? null);
        $action = $input['action'] ?? '';
        $error = new ApiError(422, 'NTB_CHOICE', 'Проверьте издание и номер страницы.');
        if (!in_array($action, ['save','remove','position','mark','unmark'], true)) {
            throw $error;
        }
        // The API idempotency transaction serializes concurrent edits of this reader's selection.
        DB::one('SELECT id FROM users WHERE id=? FOR UPDATE', [$user]);
        $row = DB::one('SELECT selection FROM ntb_books WHERE user_id=? AND notice_id=? FOR UPDATE', [$user,$id]);
        if ($action === 'remove') {
            DB::run('DELETE FROM ntb_books WHERE user_id=? AND notice_id=?', [$user,$id]);
            return ['removed'=>true];
        }
        if (!$row) {
            if ($action !== 'save' || !is_string($input['title'] ?? null) || trim($input['title']) === '') {
                throw $error;
            }
            if ((int)DB::one('SELECT COUNT(*) AS n FROM ntb_books WHERE user_id=?', [$user])['n'] >= 500) {
                throw new ApiError(422, 'NTB_LIMIT', 'В избранном уже 500 книг.');
            }
            $book = ['id'=>$id, 'marks'=>[], 'page'=>null, 'doc'=>isset($input['doc']) ? Catalog::id($input['doc']) : null];
            foreach (['title'=>1000,'author'=>400,'year'=>20] as $key=>$length) {
                $book[$key] = is_string($input[$key] ?? null) ? mb_substr(trim($input[$key]),0,$length) : '';
            }
        } else {
            $book = self::decode($row['selection']);
        }
        if ($action !== 'save') {
            $page = $input['page'] ?? null;
            if (!$book['doc'] || ($input['doc'] ?? null) !== $book['doc'] || !is_int($page) || $page < 1 || $page > 99999) {
                throw $error;
            }
            if ($action === 'position') {
                $book['page'] = $page;
            } elseif ($action === 'unmark') {
                unset($book['marks'][$page]);
            } else {
                if (!isset($book['marks'][$page]) && count($book['marks']) >= 100) {
                    throw new ApiError(422, 'NTB_LIMIT', 'В книге уже 100 закладок.');
                }
                $book['marks'][$page] = is_string($input['label'] ?? null) ? mb_substr(trim($input['label']),0,80) : '';
                ksort($book['marks']);
            }
        }
        $encrypted = Crypto::encrypt(json_encode($book, JSON_UNESCAPED_UNICODE | JSON_THROW_ON_ERROR));
        if ($row) {
            DB::run('UPDATE ntb_books SET selection=? WHERE user_id=? AND notice_id=?', [$encrypted,$user,$id]);
        } else {
            DB::run('INSERT INTO ntb_books (user_id,notice_id,selection) VALUES (?,?,?)', [$user,$id,$encrypted]);
        }
        return ['book'=>$book];
    }
}
