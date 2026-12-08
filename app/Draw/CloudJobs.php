<?php

declare(strict_types=1);

namespace StudPulse\Draw;

use StudPulse\Database\DB;
use StudPulse\Http\ApiError;
use StudPulse\Integrations\{DriveLibrary, DriveSync, GoogleDrive};
use StudPulse\Security\RateLimit;

/**
 * Управляет очередью резервного копирования Draw. Отдельно фиксирует архив и подтверждённый PDF той же
 * версии.
 */
final class CloudJobs
{
    private const RETIRED_PDF_ERROR = 'DRAW_PDF_RUNTIME';

    private const ERRORS = [
        'DRAW_DRIVE_VERSION' => 'Тетрадь на Google Drive изменилась. Синхронизируйте версии ещё раз.',
        'DRAW_DRIVE_PATH' => 'Папка тетради на Google Drive не подтверждена. Планировщик повторит попытку.',
        'DRAW_PDF_REQUIRED' => 'Откройте Draw и запустите синхронизацию, чтобы подготовить PDF.',
        'DRAW_PDF_INVALID' => 'PDF повреждён. Запустите синхронизацию, чтобы сформировать его заново.',
        'DRAW_PDF_STORAGE' => 'Не удалось сохранить PDF на StudPulse. Проверьте место и права записи.',
        'DRAW_DEADLINE' => 'Отправка продолжится в следующем проходе планировщика.',
        'google_request' => 'Google Drive отклонил запрос. Планировщик повторит отправку при временной ошибке.',
        'DRAW_GOOGLE' => 'Подключите Google Drive заново в настройках StudPulse.',
    ];

    public static function account(string $user): ?string
    {
        $account = DriveSync::account($user);
        $scopes = json_decode($account['scopes'] ?? '[]', true) ?: [];

        return array_intersect([GoogleDrive::FILE_SCOPE, GoogleDrive::SYNC_SCOPE], $scopes) ? $account['google_subject'] ?? null : null;
    }

    public static function owner(string $user, string $account): string
    {
        return hash('sha256', $user . ':' . $account);
    }

    public static function drive(string $user, ?string $expected = null): Drive
    {
        $account = self::account($user);
        if (!$account || $expected !== null && $expected !== $account) {
            throw new ApiError(403, 'DRAW_GOOGLE', self::ERRORS['DRAW_GOOGLE']);
        }

        $access = (new GoogleDrive())->bearerFor($user, $account);
        $registry = new Registry($user);
        $owner = self::owner($user, $account);
        $parent = $registry->locked($owner, 'root', fn(): string => DriveLibrary::personalRoot($user, $account, $access));

        return new Drive($access, $registry, $owner, $parent);
    }

    public static function status(string $user): array
    {
        $account = self::account($user);
        if (!$account) {
            return ['items' => []];
        }

        $items = DB::all(
            "SELECT b.book_id,b.target_stamp,b.archive_stamp,b.backup_stamp,b.attempts,b.next_at,b.error_code,
                b.history_state->>'$.stamp' AS history_stamp,
                n.id,n.stamp,LOWER(HEX(n.file_sha256)) AS sha256,n.archive_cleared_at
            FROM draw_drive_backups b JOIN draw_notebooks n ON n.user_id=b.user_id AND n.id=b.book_id
            WHERE b.user_id=? AND b.account_key=? ORDER BY b.book_id",
            [$user, $account]
        );

        return [
            'items' => array_map(
                static function (array $row) use ($user): array {
                    $code = $row['error_code'];

                    return [
                        'id' => $row['book_id'],
                        'stamp' => $row['target_stamp'],
                        'completedStamp' => $row['archive_cleared_at'] !== null || $row['backup_stamp'] === $row['history_stamp']
                            ? $row['backup_stamp'] : $row['history_stamp'],
                        'archiveStamp' => $row['archive_stamp'],
                        'pdfReady' => $row['target_stamp'] === $row['stamp'] && BackupPdf::present($user, $row),
                        'nextAt' => $row['next_at'] === null ? null : gmdate('c', strtotime($row['next_at'] . ' UTC')),
                        'queued' => $row['next_at'] !== null,
                        'attempts' => (int) $row['attempts'],
                        'error' => $code,
                        'message' => $code === null ? null : self::ERRORS[$code] ?? 'Резервное копирование Google Drive прервалось.',
                    ];
                },
                $items
            ),
        ];
    }

    /**
     * Регистрирует задания для текущего подключения Google. Полученная версия должна совпасть с актуальной
     * серверной тетрадью.
     */
    public static function queue(string $user, array $params): array
    {
        $account = self::account($user);
        if (!$account) {
            throw new ApiError(403, 'DRAW_GOOGLE', self::ERRORS['DRAW_GOOGLE']);
        }
        if (
            isset($params['account'])
            && (!is_string($params['account']) || !hash_equals(self::owner($user, $account), $params['account']))
        ) {
            throw new ApiError(409, 'DRAW_GOOGLE', 'Подключение Google Drive изменилось. Повторите синхронизацию.');
        }

        $items = $params['items'] ?? null;
        $manual = $params['manual'] ?? false;
        if (!is_bool($manual) || !is_array($items) || !array_is_list($items) || count($items) > 100) {
            throw new ApiError(422, 'DRAW_BACKUP_ITEMS', 'Не удалось подготовить список тетрадей.');
        }

        RateLimit::check('draw-backups:' . $user, 24, 60);
        $due = $manual ? gmdate('Y-m-d H:i:s') : self::scheduledAt();
        $rejected = DB::transaction(
            static function () use ($user, $account, $manual, $items, $due): array {
                $rejected = [];
                if ((DB::one('SELECT status FROM users WHERE id=? FOR UPDATE', [$user])['status'] ?? '') !== 'active') {
                    throw new ApiError(403, 'DRAW_OWNER', 'Аккаунт недоступен.');
                }

                foreach ($items as $item) {
                    if (!is_array($item)) {
                        throw new ApiError(422, 'DRAW_BACKUP_ITEMS', 'Некорректная версия тетради.');
                    }

                    $id = Input::id('book', params: $item);
                    $stamp = Input::id('stamp', params: $item);
                    $expected = Input::value('expected', 24, params: $item);
                    $refresh = $item['refresh'] ?? false;
                    if ($expected !== '' && !ctype_digit($expected) || !is_bool($refresh)) {
                        throw new ApiError(422, 'DRAW_BACKUP_ITEMS', 'Некорректная версия Google Drive.');
                    }

                    $book = Archives::lookup($user, $id, ' FOR UPDATE');
                    if (($book['stamp'] ?? null) !== $stamp) {
                        $rejected[] = $id;
                        continue;
                    }
                    $previous = DB::one(
                        'SELECT * FROM draw_drive_backups WHERE user_id=? AND book_id=? FOR UPDATE',
                        [$user, $id]
                    );
                    if ($previous && $previous['account_key'] !== $account) {
                        DB::run(
                            'DELETE FROM draw_drive_backups WHERE user_id=? AND book_id=?',
                            [$user, $id]
                        );
                        $previous = null;
                    }
                    if (!$previous) {
                        DB::run(
                            'INSERT INTO draw_drive_backups(user_id,book_id,account_key,target_stamp,expected_version,next_at)
                        VALUES(?,?,?,?,?,?)',
                            [
                                $user,
                                $id,
                                $account,
                                $stamp,
                                $expected,
                                $due,
                            ]
                        );
                    } elseif (
                        !$refresh
                        && $previous['backup_stamp'] === $stamp
                        && $previous['archive_version'] === $expected
                        && ($book['archive_cleared_at'] !== null || self::historyStamp($previous) === $stamp)
                        && $previous['error_code'] === null
                    ) {
                        continue;
                    } elseif (
                        $previous['target_stamp'] === $stamp
                        && ($previous['expected_version'] === $expected || $previous['archive_stamp'] === $stamp && $previous['archive_version'] === $expected)
                        && $previous['next_at'] !== null
                    ) {
                        if ($manual || (int) $previous['attempts'] === 0) {
                            DB::run(
                                'UPDATE draw_drive_backups SET next_at=LEAST(next_at,?) WHERE user_id=? AND book_id=?',
                                [$due, $user, $id]
                            );
                        }
                    } else {
                        DB::run(
                            'UPDATE draw_drive_backups SET target_stamp=?,expected_version=?,next_at=?,error_code=NULL,attempts=0,
                        session_cipher=NULL,session_at=NULL WHERE user_id=? AND book_id=?',
                            [
                                $stamp,
                                $expected,
                                $due,
                                $user,
                                $id,
                            ]
                        );
                    }
                }

                return $rejected;
            }
        );

        return self::status($user) + ['rejected' => $rejected];
    }

    /**
     * Связывает подготовленный PDF с версией и SHA‑256 архива. Приём загрузки и подтверждение проверки
     * отражаются разными полями ответа.
     */
    public static function stagePdf(string $user, string $bookId, string $stamp, string $upload): array
    {
        $book = Archives::lookup($user, $bookId);
        if (
            ($book['stamp'] ?? null) !== $stamp
            || $book['archive_cleared_at'] !== null
            || Archives::state($user, $book) !== 'available'
        ) {
            throw new ApiError(409, 'DRAW_VERSION', 'Тетрадь изменилась на другом устройстве.');
        }

        $ready = BackupPdf::present($user, $book);
        $staged = ArchiveUploads::readyPdf($user, $bookId, $stamp, $book['sha256'], $upload);
        if ($upload !== '' && $staged === null && !$ready) {
            throw new ApiError(409, 'DRAW_UPLOAD_INCOMPLETE', 'Временная загрузка PDF неполная или относится к другой версии.');
        }
        if ($staged !== null) {
            DB::run(
                "UPDATE draw_drive_backups SET next_at=UTC_TIMESTAMP(6),error_code=NULL
                WHERE user_id=? AND book_id=? AND target_stamp=? AND error_code IN ('DRAW_PDF_REQUIRED','DRAW_PDF_INVALID')",
                [$user, $bookId, $stamp]
            );
        }
        return ['stamp' => $stamp, 'pdfReady' => $ready, 'pdfStaged' => $staged !== null];
    }

    private static function scheduledAt(): string
    {
        $now = new \DateTimeImmutable('now', new \DateTimeZone('Europe/Moscow'));

        return gmdate('Y-m-d H:i:s', max($now->getTimestamp(), $now->setTime(20, 0)->getTimestamp()));
    }

    private static function queueSavedArchives(): void
    {
        $books = DB::all(
            "SELECT n.user_id,n.id,n.stamp,g.google_subject AS account
            FROM draw_notebooks n JOIN users u ON u.id=n.user_id AND u.status='active'
            JOIN google_connections g ON g.user_id=n.user_id AND g.revoked_at IS NULL
            LEFT JOIN draw_drive_backups b ON b.user_id=n.user_id AND b.book_id=n.id
            WHERE n.archive_cleared_at IS NULL AND n.file_key IS NOT NULL AND g.google_subject IS NOT NULL
            AND (JSON_CONTAINS(g.scopes,JSON_QUOTE(?)) OR JSON_CONTAINS(g.scopes,JSON_QUOTE(?)))
            AND (b.book_id IS NULL OR (b.account_key=g.google_subject
                AND (NOT (b.target_stamp <=> n.stamp) OR b.error_code=?
                    OR (b.next_at IS NULL AND (b.error_code='DRAW_PDF_REQUIRED'
                        OR b.error_code IS NULL AND b.backup_stamp=n.stamp AND b.history_state IS NULL)))))
            ORDER BY (b.error_code <=> ?) DESC,n.updated_at,n.user_id,n.id LIMIT 16",
            [GoogleDrive::FILE_SCOPE, GoogleDrive::SYNC_SCOPE, self::RETIRED_PDF_ERROR, self::RETIRED_PDF_ERROR]
        );
        $due = self::scheduledAt();
        foreach ($books as $candidate) {
            DB::transaction(
                static function () use ($candidate, $due): void {
                    ['user_id' => $owner, 'id' => $id, 'stamp' => $stamp, 'account' => $account] = $candidate;
                    if ((DB::one('SELECT status FROM users WHERE id=? FOR UPDATE', [$owner])['status'] ?? '') !== 'active') {
                        return;
                    }
                    if (self::account($owner) !== $account) {
                        return;
                    }

                    $book = Archives::lookup($owner, $id, ' FOR UPDATE');
                    if (($book['stamp'] ?? null) !== $stamp || $book['archive_cleared_at'] !== null) {
                        return;
                    }

                    $previous = DB::one(
                        'SELECT * FROM draw_drive_backups WHERE user_id=? AND book_id=? FOR UPDATE',
                        [$owner, $id]
                    );
                    if ($previous && $previous['account_key'] !== $account) {
                        return;
                    }
                    if (!$previous) {
                        DB::run(
                            'INSERT INTO draw_drive_backups(user_id,book_id,account_key,target_stamp,next_at) VALUES(?,?,?,?,?)',
                            [
                                $owner,
                                $id,
                                $account,
                                $stamp,
                                $due,
                            ]
                        );
                    } elseif ($previous['target_stamp'] === $stamp && $previous['error_code'] === self::RETIRED_PDF_ERROR) {
                        // Возобновляем задание старого планировщика с теми же версиями и сессией загрузки.
                        DB::run(
                            'UPDATE draw_drive_backups SET next_at=UTC_TIMESTAMP(6),error_code=NULL WHERE user_id=? AND book_id=?',
                            [$owner, $id]
                        );
                    } elseif (
                        $previous['target_stamp'] !== $stamp
                        || $previous['next_at'] === null && ($previous['error_code'] === 'DRAW_PDF_REQUIRED'
                            || $previous['error_code'] === null && $previous['backup_stamp'] === $stamp && $previous['history_state'] === null)
                    ) {
                        DB::run(
                            'UPDATE draw_drive_backups SET target_stamp=?,expected_version=?,next_at=?,error_code=NULL,
                    attempts=0,session_cipher=NULL,session_at=NULL WHERE user_id=? AND book_id=?',
                            [
                                $stamp,
                                $previous['archive_version'] ?? '',
                                $due,
                                $owner,
                                $id,
                            ]
                        );
                    }
                }
            );
        }
    }

    private static function historyStamp(array $job): ?string
    {
        return json_decode($job['history_state'] ?? 'null', true, 16, JSON_THROW_ON_ERROR)['stamp'] ?? null;
    }

    /**
     * Отбирает готовые задания и выполняет их с общим дедлайном. Именованная блокировка сериализует
     * отправки одного подключения.
     */
    public static function tick(float $deadline): int
    {
        self::queueSavedArchives();
        $jobs = DB::all(
            "SELECT b.user_id,b.book_id,b.account_key FROM draw_drive_backups b
            JOIN users u ON u.id=b.user_id AND u.status='active'
            JOIN google_connections g ON g.user_id=b.user_id AND g.google_subject=b.account_key AND g.revoked_at IS NULL
            WHERE b.next_at<=UTC_TIMESTAMP(6) ORDER BY b.next_at,b.user_id,b.book_id LIMIT 8"
        );
        $result = 0;
        GoogleHttp::setDeadline($deadline);

        try {
            foreach ($jobs as $job) {
                if (microtime(true) + 5 >= $deadline) {
                    return $result === 1 ? 1 : 75;
                }

                try {
                    $registry = new Registry($job['user_id']);
                    if (
                        $registry->locked(
                            self::owner($job['user_id'], $job['account_key']),
                            'drive',
                            static fn() => self::run($job),
                            0
                        ) === 75
                        && $result !== 1
                    ) {
                        $result = 75;
                    }
                } catch (ApiError $error) {
                    if ($error->errorCode === 'DRAW_DRIVE_BUSY') {
                        if ($result === 0) {
                            $result = 76;
                        }
                    } elseif ($error->errorCode === 'DRAW_DEADLINE') {
                        return $result === 1 ? 1 : 75;
                    } else {
                        fprintf(STDERR, "Draw · %s\n", $error->errorCode);
                        $result = 1;
                    }
                }
            }
        } finally {
            GoogleHttp::setDeadline(null);
        }

        return $result === 0 && count($jobs) === 8 ? 75 : $result;
    }

    /**
     * Архив публикуется самостоятельно. После подтверждения PDF планировщик обновляет историю,
     * и только тогда версия считается полностью зарезервированной.
     * Изменение задания параллельным запросом учитывается в условиях обновления. Временная ошибка
     * оставляет информацию для следующей попытки.
     */
    private static function run(array $picked): int
    {
        $ownerId = $picked['user_id'];
        $notebookId = $picked['book_id'];
        $account = $picked['account_key'];
        $backupJob = DB::one(
            'SELECT * FROM draw_drive_backups
            WHERE user_id=? AND book_id=? AND account_key=? AND next_at<=UTC_TIMESTAMP(6)',
            [$ownerId, $notebookId, $account]
        );
        if (!$backupJob) {
            return 0;
        }

        $guard = [
            $ownerId,
            $notebookId,
            $account,
            $backupJob['target_stamp'],
            $backupJob['expected_version'],
        ];
        $jobCondition = ' WHERE user_id=? AND book_id=? AND account_key=? AND target_stamp=? AND expected_version=?';
        $archive = $pdf = $pdfUpload = null;

        try {
            [$book, $archive] = DB::transaction(
                static function () use ($ownerId, $notebookId, $backupJob): array {
                    $book = Archives::lookup($ownerId, $notebookId, ' FOR SHARE');
                    if (
                        !$book
                        || $book['stamp'] !== $backupJob['target_stamp']
                        || $book['archive_cleared_at'] !== null
                    ) {
                        return [$book, null];
                    }

                    return [$book, Archives::open($ownerId, $book)];
                }
            );
            if (!$book || $book['stamp'] !== $backupJob['target_stamp']) {
                DB::run(
                    'UPDATE draw_drive_backups SET target_stamp=NULL,next_at=NULL,error_code=NULL,session_cipher=NULL,session_at=NULL'
                        . $jobCondition,
                    $guard
                );

                return 0;
            }
            $drive = self::drive($ownerId, $account);
            if ($book['archive_cleared_at'] !== null) {
                $drive->trashCopies($notebookId, $backupJob['expected_version']);
                DB::run(
                    'UPDATE draw_drive_backups SET backup_stamp=target_stamp,history_state=NULL,next_at=NULL,error_code=NULL,
                    attempts=0,session_cipher=NULL,session_at=NULL'
                        . $jobCondition,
                    $guard
                );

                return 0;
            }
            if ($book['subject_id']) {
                $subject = DB::one(
                    "SELECT data->>'$.title' AS title FROM draw_catalog WHERE user_id=? AND id=? AND kind='subject'",
                    [$ownerId, $book['subject_id']]
                );
                $book['subject'] = $subject['title'] ?? null;
            }
            $remote = $drive->publishArchive($book, $backupJob, $archive);
            DB::run(
                'UPDATE draw_drive_backups SET archive_id=?,archive_version=?,archive_stamp=target_stamp' . $jobCondition,
                [$remote['id'], (string) $remote['version'], ...$guard]
            );
            $pdfVersion = $backupJob['pdf_version'];
            if (
                $backupJob['backup_stamp'] !== $book['stamp']
                || !$drive->pdfMatches($book, $pdfVersion, $remote['parents'][0])
            ) {
                $candidate = BackupPdf::prepare($ownerId, $book, $archive);
                if ($candidate === null) {
                    DB::run(
                        "UPDATE draw_drive_backups SET error_code='DRAW_PDF_REQUIRED',
                        next_at=TIMESTAMPADD(MINUTE,30,UTC_TIMESTAMP(6)),attempts=0,
                        session_cipher=NULL,session_at=NULL"
                            . $jobCondition,
                        $guard
                    );

                    return 75;
                }
                $pdf = $candidate['file'];
                $pdfUpload = $candidate['upload'];
                $current = Archives::lookup($ownerId, $notebookId);
                if (($current['stamp'] ?? null) !== $book['stamp'] || ($current['sha256'] ?? null) !== $book['sha256']) {
                    throw new ApiError(409, 'DRAW_VERSION', 'Тетрадь изменилась во время проверки PDF.');
                }
                $pdfVersion = (string) $drive->publishPdf($book, $remote, $pdf, $backupJob, $candidate['sha256'])['version'];
                DB::run(
                    'UPDATE draw_drive_backups SET pdf_version=?,backup_stamp=target_stamp' . $jobCondition,
                    [$pdfVersion, ...$guard]
                );
            }

            $current = Archives::lookup($ownerId, $notebookId);
            if (($current['stamp'] ?? null) !== $book['stamp'] || ($current['sha256'] ?? null) !== $book['sha256']) {
                throw new ApiError(409, 'DRAW_VERSION', 'Тетрадь изменилась во время резервного копирования.');
            }
            $previousHistory = json_decode($backupJob['history_state'] ?? 'null', true, 16, JSON_THROW_ON_ERROR);
            $manifest = Archives::backupManifest($archive, $book);
            $history = BackupHistory::build($book, $manifest['book']['pageIds'], $previousHistory);
            $historyFile = $drive->publishHistory($book, $remote, $pdfVersion, $history['markdown']);
            $state = $history['state'] + [
                'version' => (string) $historyFile['version'],
                'parent' => $historyFile['parents'][0],
            ];
            $finished = DB::run(
                'UPDATE draw_drive_backups SET history_state=?,attempts=0,next_at=NULL,error_code=NULL,session_cipher=NULL,session_at=NULL'
                    . $jobCondition,
                [json_encode($state, JSON_THROW_ON_ERROR | JSON_UNESCAPED_UNICODE), ...$guard]
            );
            if (is_resource($pdf)) {
                fclose($pdf);
            }
            $pdf = null;
            if ($finished->rowCount() === 1) {
                BackupPdf::discardConfirmed($ownerId, $book, $pdfUpload);
            }

            return 0;
        } catch (\Throwable $error) {
            $code = $error instanceof ApiError ? $error->errorCode : 'DRAW_BACKUP_FAILED';
            $status = $error instanceof ApiError ? $error->status : 503;
            $permanent = in_array($status, [401, 403, 404, 409], true) || $code === 'DRAW_PDF_INVALID';
            $delay = $code === 'DRAW_DEADLINE' ? 0 : min(3600, 30 * 2 ** min(7, (int) $backupJob['attempts']));
            DB::run(
                'UPDATE draw_drive_backups SET attempts=attempts+1,error_code=?,
                next_at=IF(?,NULL,TIMESTAMPADD(SECOND,?,UTC_TIMESTAMP(6)))'
                    . $jobCondition,
                [$code, (int) $permanent, $delay, ...$guard]
            );
            if ($error instanceof ApiError) {
                throw $error;
            }

            throw new ApiError(503, 'DRAW_BACKUP_FAILED', 'Резервное копирование Google Drive прервалось.');
        } finally {
            if (is_resource($pdf)) {
                fclose($pdf);
            }
            if (is_resource($archive)) {
                fclose($archive);
            }
        }
    }
}
