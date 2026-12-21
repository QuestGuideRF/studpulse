<?php
declare(strict_types=1);
// Обслуживание приватного хранилища и базы. Просроченные записи удаляются порциями в пределах времени прохода.
use StudPulse\Config;
use StudPulse\Database\DB;
use StudPulse\Domain\{MaterialStorage, Widgets};
use StudPulse\Draw\ArchiveCleanup;
use StudPulse\Draw\ArchiveUploads;
use StudPulse\Integrations\{MpeiMailCache, MpeiSchedule};
$mode = $argv[1] ?? '';
if (PHP_SAPI !== 'cli' || !in_array($mode, ['--purge-expired', '--audit-library-orphans'], true)) {
    if (PHP_SAPI === 'cli') {
        fwrite(STDERR, "Использование: bin/maintenance.php --purge-expired | --audit-library-orphans\n");
    }
    exit(1);
}
require dirname(__DIR__) . '/app/bootstrap.php';
if ($mode === '--audit-library-orphans') {
    try {
        echo json_encode(MaterialStorage::auditOrphans(), JSON_THROW_ON_ERROR), PHP_EOL;
        exit(0);
    } catch (Throwable $error) {
        fwrite(STDERR, 'Library storage audit failed: ' . get_class($error) . PHP_EOL);
        exit(1);
    }
}
$lock = 'studpulse:maintenance';
$locked = false;
$result = 0;
try {
    $acquired = DB::one('SELECT GET_LOCK(?,0) AS acquired', [$lock])['acquired'] ?? null;
    if ($acquired === null) {
        throw new RuntimeException('Maintenance lock unavailable');
    }
    if ((int) $acquired === 0) {
        exit(76);
    }
    $locked = true;
    $deadline = microtime(true) + 35;
    $schedule = MpeiSchedule::collectExpired($deadline);
    $jobs = [
        ['DELETE FROM rate_limits WHERE window_start<?', [time() - 86400]],
        ['DELETE FROM bars_auth_flows WHERE expires_at<=UTC_TIMESTAMP(6)', []],
        [
            "DELETE FROM provider_credentials WHERE expires_at<=UTC_TIMESTAMP(6)
            AND EXISTS (SELECT 1 FROM provider_connections p WHERE p.id=provider_credentials.connection_id AND p.provider='bars')",
            [],
        ],
        [
            'DELETE FROM oauth_states WHERE expires_at<DATE_SUB(UTC_TIMESTAMP(6),INTERVAL 1 DAY)',
            [],
        ],
        ["DELETE FROM idempotency_keys WHERE expires_at<=UTC_TIMESTAMP(6) AND (state='completed' OR
            (state='retryable' AND IS_FREE_LOCK(CONCAT('idem:',LEFT(SHA2(CONCAT(user_id,key_hash),256),59)))=1))
            ORDER BY expires_at", []],
        // После обезличивания маркер больше не должен попадать в диапазон ежедневной очистки.
        ["UPDATE idempotency_keys SET state=CASE
                WHEN state='legacy' AND response_json=? THEN 'running'
                WHEN response_json IS NOT NULL THEN 'protected' ELSE state END,
            response_json=NULL,expires_at='9999-12-31 23:59:59.999999'
            WHERE expires_at<=UTC_TIMESTAMP(6) AND state IN ('legacy','protected','running') ORDER BY expires_at",
            ['{"sent":false,"deliveryUnknown":true}']],
        [
            'DELETE FROM user_sessions WHERE expires_at<DATE_SUB(UTC_TIMESTAMP(6),INTERVAL 1 DAY)',
            [],
        ],
        [
            'DELETE FROM user_sessions WHERE revoked_at<DATE_SUB(UTC_TIMESTAMP(6),INTERVAL 1 DAY)',
            [],
        ],
        [
            'DELETE FROM push_subscriptions WHERE session_id IS NOT NULL AND NOT EXISTS
            (SELECT 1 FROM user_sessions s WHERE s.id=push_subscriptions.session_id)',
            [],
        ],
        [
            "DELETE FROM notifications WHERE created_at<DATE_SUB(UTC_TIMESTAMP(6),INTERVAL 90 DAY)
             AND (type<>'control_reminder' OR deleted_at IS NULL)",
            [],
        ],
        [
            'DELETE FROM audit_events WHERE occurred_at<DATE_SUB(UTC_TIMESTAMP(6),INTERVAL 180 DAY)',
            [],
        ],
        [
            'DELETE FROM sync_runs WHERE id IN (
                SELECT expired.id FROM (
                    SELECT old.id FROM sync_runs old
                    WHERE old.ended_at<DATE_SUB(UTC_TIMESTAMP(6),INTERVAL 180 DAY)
                    AND EXISTS (
                        SELECT 1 FROM sync_runs recent WHERE recent.user_id=old.user_id AND recent.started_at>old.started_at
                        LIMIT 1 OFFSET 29
                    )
                    LIMIT 200
                ) expired
            )',
            [],
        ],
        [
            "DELETE FROM drive_sync_runs WHERE status IN ('done','failed','cancelled')
            AND finished_at<DATE_SUB(UTC_TIMESTAMP(6),INTERVAL 30 DAY)",
            [],
            100,
        ],
        [
            'UPDATE provider_credentials SET study_cache_ciphertext=NULL,study_cache_expires_at=NULL WHERE study_cache_expires_at<=UTC_TIMESTAMP(6)',
            [],
        ],
    ];
    $removed = 0;
    $mail = $draw = $uploads = $files = $logs = $market = 0;
    while ($jobs && microtime(true) < $deadline) {
        foreach ($jobs as $index => $job) {
            if (microtime(true) >= $deadline) {
                break;
            }
            [$sql, $params] = $job;
            $limit = $job[2] ?? 200;
            $count = DB::run($sql . ' LIMIT ' . $limit, $params)->rowCount();
            $removed += $count;
            if ($count < $limit) {
                unset($jobs[$index]);
            }
        }
    }
    $complete = !$jobs && $schedule['complete'];
    $scanned = false;
    $widgets = Widgets::collectImages($deadline, $scanned);
    $complete = $complete && $scanned;
    if (microtime(true) < $deadline) {
        do {
            $mail += $batch = MpeiMailCache::expireBodies();
        } while ($batch === 200 && microtime(true) < $deadline);
        $complete = $complete && $batch < 200;
    } else {
        $complete = false;
    }
    if (microtime(true) < $deadline) {
        do {
            $draw += $batch = ArchiveCleanup::collect(500, 100, $scanned, $deadline);
        } while (!$scanned && $batch > 0 && microtime(true) < $deadline);
        $complete = $complete && $scanned;
    } else {
        $complete = false;
    }
    if (microtime(true) < $deadline) {
        do {
            $uploads += $batch = ArchiveUploads::collectExpired(100, $scanned, $deadline);
        } while (!$scanned && $batch >= 100 && microtime(true) < $deadline);
        $complete = $complete && $scanned;
    } else {
        $complete = false;
    }
    if (microtime(true) < $deadline) {
        do {
            $files += $batch = MaterialStorage::purgeErasedFiles(limit: 100);
        } while ($batch === 100 && microtime(true) < $deadline);
        $complete = $complete && $batch < 100;
    } else {
        $complete = false;
    }
    if (microtime(true) < $deadline) {
        do {
            $market += $batch = \StudPulse\Domain\MarketStorage::collect($deadline, $scanned);
        } while (!$scanned && $batch >= 100 && microtime(true) < $deadline);
        $complete = $complete && $scanned;
    } else {
        $complete = false;
    }
    foreach (['/logs/app-*.log' => 30, '/mail/*.json' => 1] as $pattern => $days) {
        $directory = dirname(Config::storage() . $pattern);
        if (!is_dir($directory)) {
            continue;
        }
        foreach (new GlobIterator(Config::storage() . $pattern) as $entry) {
            if (microtime(true) >= $deadline) {
                $complete = false;
                break 2;
            }
            if ($entry->isLink() || !$entry->isFile() || $entry->getMTime() >= time() - $days * 86400) {
                continue;
            }
            $path = $entry->getPathname();
            if (!@unlink($path) && is_file($path)) {
                throw new RuntimeException('Could not remove expired log or mail file');
            }
            $logs++;
        }
    }
    printf(
        "Expired rows: %d · mail bodies: %d · Draw files: %d · Draw uploads: %d · erased files: %d · logs: %d · Market: %d · RUZ cache: %d (%s, errors: %d) · widget backgrounds: %d\n",
        $removed,
        $mail,
        $draw,
        $uploads,
        $files,
        $logs,
        $market,
        $schedule['removed'],
        $schedule['status'],
        $schedule['errors'],
        $widgets
    );
    if ($schedule['errors'] || in_array($schedule['status'], ['lock_error', 'scan_error', 'removal_errors'], true)) {
        fprintf(STDERR, "RUZ cache maintenance failed (%s, removal errors: %d)\n", $schedule['status'], $schedule['errors']);
        $result = 1;
    } elseif ($schedule['status'] === 'lock_busy') {
        $result = 76;
    } elseif (!$complete || microtime(true) >= $deadline) {
        $result = 75;
    }
} catch (Throwable $error) {
    fwrite(STDERR, 'Maintenance failed: ' . get_class($error) . ' (' . $error->getCode() . ")\n");
    $result = 1;
} finally {
    if ($locked) {
        DB::run('SELECT RELEASE_LOCK(?)', [$lock]);
    }
}
exit($result);
