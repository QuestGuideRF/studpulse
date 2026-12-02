<?php
declare(strict_types=1);

namespace StudPulse\Draw;


use StudPulse\Http\ApiError as HttpError;
use PDO;
use StudPulse\Database\DB;
use StudPulse\Security\Crypto;

final class Registry
{
    public readonly PDO $pdo;

    public function __construct(private readonly string $user)
    {
        $this->pdo = DB::connection();
    }

    public function locked(string $account, string $key, callable $action): mixed
    {
        $lock = 'draw:' . substr(hash('sha256', $account . ':' . $key), 0, 58);
        $stmt = $this->pdo->prepare('SELECT GET_LOCK(?, 9)');
        $stmt->execute([$lock]);
        if ((int) $stmt->fetchColumn() !== 1) {
            throw new HttpError(503, 'busy', 'Синхронизация уже идёт. Повторите попытку.');
        }
        try {
            return $action();
        } finally {
            $stmt = $this->pdo->prepare('SELECT RELEASE_LOCK(?)');
            $stmt->execute([$lock]);
        }
    }

    public function receipt(string $account, string $book, string $file, string $version, string $stamp): void
    {
        $stmt = $this->pdo->prepare('INSERT INTO draw_drive_receipts
            (user_id, account_hash, notebook_id, file_id, file_version, change_stamp)
            VALUES (?, ?, ?, ?, ?, ?)
            ON DUPLICATE KEY UPDATE file_id=?, file_version=?, change_stamp=?, updated_at=CURRENT_TIMESTAMP(6)');
        $stmt->execute([$this->user, $account, $book, $file, $version, $stamp, $file, $version, $stamp]);
    }

    public function receipts(string $account): array
    {
        $items = DB::all('SELECT notebook_id,file_id,file_version FROM draw_drive_receipts WHERE user_id=? AND account_hash=?', [$this->user,$account]);
        return array_column($items, null, 'notebook_id');
    }

    public function uploadSession(string $job): ?string
    {
        $state = DB::one('SELECT r.session_cipher FROM draw_drive_resumable r JOIN draw_drive_jobs j ON j.id=r.job_id
            WHERE r.job_id=? AND j.user_id=? AND r.created_at>UTC_TIMESTAMP(6)-INTERVAL 6 DAY',[$job,$this->user]);
        if (!$state) return null;
        try { return Crypto::decrypt($state['session_cipher']); }
        catch (\Throwable) { return null; }
    }

    public function saveUploadSession(string $job, string $url): void
    {
        DB::run('INSERT INTO draw_drive_resumable(job_id,session_cipher) SELECT id,? FROM draw_drive_jobs WHERE id=? AND user_id=?
            ON DUPLICATE KEY UPDATE session_cipher=?,created_at=UTC_TIMESTAMP(6)',[$encrypted=Crypto::encrypt($url),$job,$this->user,$encrypted]);
    }

    public function driveId(string $account, string $key): ?array
    {
        $stmt = $this->pdo->prepare('SELECT file_id, confirmed FROM draw_drive_item_ids WHERE account_hash=? AND item_hash=?');
        $stmt->execute([$account, hash('sha256', $key)]);
        return $stmt->fetch(PDO::FETCH_ASSOC) ?: null;
    }

    public function saveDriveId(string $account, string $key, string $file, bool $confirmed): void
    {
        $stmt = $this->pdo->prepare('INSERT INTO draw_drive_item_ids(user_id,account_hash, item_hash, file_id, confirmed)
            VALUES (?, ?, ?, ?, ?) ON DUPLICATE KEY UPDATE file_id=?, confirmed=?');
        $stmt->execute([$this->user, $account, hash('sha256', $key), $file, (int) $confirmed, $file, (int) $confirmed]);
    }
}
