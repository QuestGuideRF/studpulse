<?php
declare(strict_types=1);

namespace StudPulse\Draw;

use StudPulse\Database\DB;
use StudPulse\Http\ApiError;
use StudPulse\Integrations\{DriveLibrary, DriveSync, GoogleDrive};

final class CloudJobs
{
    private const TYPES = ['archive'=>'application/zip','pdf'=>'application/pdf','json'=>'application/json','md'=>'text/markdown','png'=>'image/png'];

    public static function account(string $user): ?string
    {
        $account = DriveSync::account($user);
        $scopes = json_decode($account['scopes']??'[]',true) ?: [];
        return array_intersect([GoogleDrive::FILE_SCOPE,GoogleDrive::SYNC_SCOPE],$scopes) ? $account['google_subject'] : null;
    }

    public static function discoversFiles(string $user): bool
    {
        $account = DriveSync::account($user);
        return in_array(GoogleDrive::SYNC_SCOPE,json_decode($account['scopes']??'[]',true) ?: [],true);
    }

    public static function owner(string $user, string $account): string
    {
        return hash('sha256', $user.':'.$account);
    }

    public static function drive(string $user, ?string $expected = null): Drive
    {
        $account = self::account($user);
        if (!$account || ($expected !== null && $account !== $expected)) throw new ApiError(403,'DRAW_GOOGLE','Подключите Google Диск в настройках StudPulse.');
        $bearer = (new GoogleDrive())->bearerFor($user,$account);
        $registry = new Registry($user);
        $parent = $registry->locked(self::owner($user,$account),'root',fn(): string => DriveLibrary::personalRoot($user,$account,$bearer));
        return new Drive($bearer,$registry,self::owner($user,$account),$parent);
    }

    public static function submit(string $user): array
    {
        $account = self::account($user);
        if (!$account) throw new ApiError(403,'DRAW_GOOGLE','Подключите Google Диск в настройках StudPulse.');
        $kind = Input::value('kind',10);
        if (!isset(self::TYPES[$kind])) throw new ApiError(422,'VALIDATION','Некорректный вид файла Draw.');
        $params = array_intersect_key($_POST,array_flip(['kind','book','stamp','subjectId','subject','title','expected','deleted','page','day','number']));
        ksort($params);
        $encoded = json_encode($params,JSON_THROW_ON_ERROR);
        $file = Input::file(self::TYPES[$kind]);
        try {
            $id = hash('sha256',self::owner($user,$account).':'.$encoded.':'.hash_file('sha256',stream_get_meta_data($file)['uri']));
            DB::transaction(static function () use ($id,$user,$account,$encoded,$file): void {
                if ((DB::one('SELECT status FROM users WHERE id=? FOR UPDATE', [$user])['status'] ?? '') !== 'active') throw new ApiError(403,'DRAW_OWNER','Аккаунт недоступен.');
                $fresh = DB::run('INSERT IGNORE INTO draw_drive_jobs(id,user_id,account_key,parameters) VALUES(?,?,?,?)',[$id,$user,$account,$encoded])->rowCount();
                if ($fresh) Archives::write($file,'drive_job',[$id]);
            });
            return self::run($id);
        } finally {
            fclose($file);
        }
    }

    private static function run(string $id): array
    {
        $job = DB::one('SELECT * FROM draw_drive_jobs WHERE id=?',[$id]);
        if (!$job) throw new ApiError(404,'DRAW_JOB','Задание синхронизации недоступно.');
        $registry = new Registry($job['user_id']);
        return $registry->locked(self::owner($job['user_id'],$job['account_key']),$id,static function() use($id): array {
            $job = DB::one('SELECT * FROM draw_drive_jobs WHERE id=?',[$id]);
            if (!$job) throw new ApiError(409,'DRAW_JOB','Задание синхронизации отменено.');
            if ($job['result'] !== null) {
                $result = json_decode($job['result'],true,32,JSON_THROW_ON_ERROR);
                if (isset($result['error'])) throw new ApiError($result['status'],$result['error'],$result['message']);
                return $result;
            }
            $file = Archives::read('drive_job',[$id]);
            try {
                $params = json_decode($job['parameters'],true,32,JSON_THROW_ON_ERROR);
                $result = self::drive($job['user_id'],$job['account_key'])->upload($params + ['_job'=>$id],$file);
            } catch (ApiError $error) {
                if (in_array($error->status,[400,409,415,422],true)) {
                    self::complete($id,['status'=>$error->status,'error'=>$error->errorCode,'message'=>$error->getMessage()]);
                } else {
                    DB::run('UPDATE draw_drive_jobs SET attempts=attempts+1,next_at=TIMESTAMPADD(MINUTE,?,UTC_TIMESTAMP(6)) WHERE id=?',
                        [min(120, 2 ** min(7,(int)$job['attempts'])), $id]);
                }
                throw $error;
            } finally {
                fclose($file);
            }
            self::complete($id,$result);
            return $result;
        });
    }

    private static function complete(string $id, array $result): void
    {
        DB::transaction(static function() use($id,$result): void {
            DB::run('UPDATE draw_drive_jobs SET result=?,next_at=UTC_TIMESTAMP(6) WHERE id=?',[json_encode($result,JSON_THROW_ON_ERROR),$id]);
            Archives::clear('drive_job',[$id]);
            DB::run('DELETE FROM draw_drive_resumable WHERE job_id=?',[$id]);
        });
    }

    public static function tick(): void
    {
        $exists = Archives::notebookExistsSql();
        $expired = DB::one("SELECT b.user_id,b.id FROM draw_notebooks b
            WHERE b.deleted_at < UTC_TIMESTAMP(6) - INTERVAL 30 DAY AND $exists
            ORDER BY b.deleted_at LIMIT 1");
        if ($expired) {
            DB::transaction(static function() use($expired,$exists): void {
                $owner = $expired['user_id'];
                $id = $expired['id'];
                DB::one('SELECT id FROM users WHERE id=? FOR UPDATE', [$owner]);
                if (!DB::one("SELECT b.id FROM draw_notebooks b WHERE b.user_id=? AND b.id=?
                    AND b.deleted_at < UTC_TIMESTAMP(6) - INTERVAL 30 DAY AND $exists FOR UPDATE",[$owner,$id])) {
                    return;
                }
                DB::run('DELETE FROM draw_book_deltas WHERE user_id=? AND book_id=?',[$owner,$id]);
                Archives::clear('notebook',[$owner,$id]);
            });
        }
        DB::run("DELETE FROM draw_drive_jobs WHERE is_pending=0 AND next_at < UTC_TIMESTAMP(6) - INTERVAL 7 DAY LIMIT 100");
        $job = DB::one("SELECT j.id FROM draw_drive_jobs j JOIN google_connections g ON g.user_id=j.user_id AND g.google_subject=j.account_key
            JOIN users u ON u.id=j.user_id AND u.status='active'
            WHERE j.is_pending=1 AND j.next_at<=UTC_TIMESTAMP(6) AND g.revoked_at IS NULL ORDER BY j.next_at,j.id LIMIT 1");
        if ($job) self::run($job['id']);
    }
}
