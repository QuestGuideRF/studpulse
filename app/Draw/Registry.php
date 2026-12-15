<?php
declare(strict_types=1);
namespace StudPulse\Draw;
use StudPulse\Database\DB;
use StudPulse\Http\{ApiError, Idempotency};
use StudPulse\Security\Crypto;
/**
 * Хранит соответствие объектов Draw и файлов Google Drive, а также данные о незавершённых загрузках.
 */
final class Registry
{
    public function __construct(private readonly string $user)
    {
    }
    /**
     * Блокировка MySQL действует в рамках Google-подключения и операции. Она освобождается и при
     * исключении, чтобы следующий проход мог продолжить работу.
     */
    public function locked(string $account, string $key, callable $action, int $wait = 9): mixed
    {
        $lockName = 'draw:' . substr(hash('sha256', $account . ':' . $key), 0, 58);
        if (!(int) (DB::one('SELECT GET_LOCK(?,?) AS ok', [$lockName, $wait])['ok'] ?? 0)) {
            throw new ApiError(503, 'DRAW_DRIVE_BUSY', 'Резервное копирование уже выполняется.');
        }
        try {
            return $action();
        } finally {
            DB::run('SELECT RELEASE_LOCK(?)', [$lockName]);
        }
    }
    public function driveId(string $account, string $key): ?array
    {
        return DB::one(
            'SELECT file_id,confirmed FROM draw_drive_item_ids WHERE user_id=? AND account_hash=? AND item_hash=?',
            [$this->user, $account, hash('sha256', $key)]
        );
    }
    public function saveDriveId(string $account, string $key, string $file, bool $confirmed): void
    {
        DB::transaction(function () use ($account, $key, $file, $confirmed): void {
            Idempotency::requireActive($this->user);
            DB::run(
                'INSERT INTO draw_drive_item_ids(user_id,account_hash,item_hash,file_id,confirmed) VALUES(?,?,?,?,?) AS incoming
                ON DUPLICATE KEY UPDATE file_id=incoming.file_id,confirmed=incoming.confirmed',
                [$this->user, $account, hash('sha256', $key), $file, (int) $confirmed]
            );
        });
    }
    public function backups(string $account): array
    {
        return array_column(
            DB::all(
                "SELECT book_id,archive_id,archive_version,archive_stamp,pdf_version,backup_stamp,
                history_state->>'$.stamp' AS history_stamp,history_state->>'$.version' AS history_version,
                history_state->>'$.parent' AS history_parent
            FROM draw_drive_backups WHERE user_id=? AND SHA2(CONCAT(user_id,CHAR(58),account_key),256)=?",
                [$this->user, $account]
            ),
            null,
            'book_id'
        );
    }
    private function sessionKey(array $job): array
    {
        return [
            $this->user,
            $job['book_id'],
            $job['account_key'],
            $job['target_stamp'],
            $job['expected_version'],
        ];
    }
    public function uploadSession(array $job): ?string
    {
        $record = DB::one(
            'SELECT session_cipher FROM draw_drive_backups WHERE user_id=? AND book_id=? AND account_key=?
            AND target_stamp=? AND expected_version=? AND session_at>UTC_TIMESTAMP(6)-INTERVAL 6 DAY',
            $this->sessionKey($job)
        );
        if (!$record || !$record['session_cipher']) {
            return null;
        }
        try {
            $scope = $job['upload_scope'] ?? 'archive';
            $value = Crypto::decrypt($record['session_cipher']);
            if ($scope === 'archive' && str_starts_with($value, 'https://')) {
                return $value;
            }
            $prefix = $scope . "\n";
            return str_starts_with($value, $prefix) ? substr($value, strlen($prefix)) : null;
        } catch (\Throwable) {
            return null;
        }
    }
    public function saveUploadSession(array $job, string $url): void
    {
        DB::run(
            'UPDATE draw_drive_backups SET session_cipher=?,session_at=UTC_TIMESTAMP(6)
            WHERE user_id=? AND book_id=? AND account_key=? AND target_stamp=? AND expected_version=?',
            [
                Crypto::encrypt(($job['upload_scope'] ?? 'archive') . "\n" . $url),
                ...$this->sessionKey($job),
            ]
        );
    }
}
