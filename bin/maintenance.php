<?php

declare(strict_types=1);

// Обслуживание приватного хранилища и базы. Просроченные записи удаляются порциями в пределах времени прохода.

use StudPulse\Config;
use StudPulse\Database\DB;
use StudPulse\Domain\MaterialStorage;
use StudPulse\Draw\ArchiveCleanup;
use StudPulse\Draw\ArchiveUploads;
use StudPulse\Integrations\MpeiMailCache;

if (PHP_SAPI !== 'cli' || ($argv[1] ?? '') !== '--purge-expired') {
    if (PHP_SAPI === 'cli') {
        fwrite(STDERR, "Использование: bin/maintenance.php --purge-expired\n");
    }
    exit(1);
}
require dirname(__DIR__) . '/app/bootstrap.php';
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
    $jobs = [
        ['DELETE FROM rate_limits WHERE window_start<? LIMIT 200', [time() - 86400]],
        ['DELETE FROM bars_auth_flows WHERE expires_at<=UTC_TIMESTAMP(6) LIMIT 200', []],
        [
            "DELETE FROM provider_credentials WHERE expires_at<=UTC_TIMESTAMP(6)
            AND EXISTS (SELECT 1 FROM provider_connections p WHERE p.id=provider_credentials.connection_id AND p.provider='bars') LIMIT 200",
            [],
        ],
        [
            'DELETE FROM oauth_states WHERE expires_at<DATE_SUB(UTC_TIMESTAMP(6),INTERVAL 1 DAY) LIMIT 200',
            [],
        ],
        ['DELETE FROM idempotency_keys WHERE expires_at<UTC_TIMESTAMP(6) LIMIT 200', []],
        [
            'DELETE FROM user_sessions WHERE expires_at<DATE_SUB(UTC_TIMESTAMP(6),INTERVAL 1 DAY) LIMIT 200',
            [],
        ],
        [
            'DELETE FROM user_sessions WHERE revoked_at<DATE_SUB(UTC_TIMESTAMP(6),INTERVAL 1 DAY) LIMIT 200',
            [],
        ],
        [
            'DELETE FROM push_subscriptions WHERE session_id IS NOT NULL AND NOT EXISTS
            (SELECT 1 FROM user_sessions s WHERE s.id=push_subscriptions.session_id) LIMIT 200',
            [],
        ],
        [
            'DELETE FROM notifications WHERE created_at<DATE_SUB(UTC_TIMESTAMP(6),INTERVAL 90 DAY) LIMIT 200',
            [],
        ],
        [
            'DELETE FROM audit_events WHERE occurred_at<DATE_SUB(UTC_TIMESTAMP(6),INTERVAL 180 DAY) LIMIT 200',
            [],
        ],
        [
            "DELETE FROM drive_sync_runs WHERE status IN ('done','failed','cancelled')
            AND finished_at<DATE_SUB(UTC_TIMESTAMP(6),INTERVAL 30 DAY)
            LIMIT 100",
            [],
        ],
        [
            'UPDATE provider_credentials SET study_cache_ciphertext=NULL,study_cache_expires_at=NULL WHERE study_cache_expires_at<=UTC_TIMESTAMP(6) LIMIT 200',
            [],
        ],
    ];
    $removed = 0;
    $mail = $draw = $uploads = $files = $logs = $market = 0;
    while ($jobs && microtime(true) < $deadline) {
        foreach ($jobs as $index => [$sql, $params]) {
            if (microtime(true) >= $deadline) {
                break;
            }
            $count = DB::run($sql, $params)->rowCount();
            $removed += $count;
            if ($count === 0) {
                unset($jobs[$index]);
            }
        }
    }
    $complete = !$jobs;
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
        "Expired rows: %d · mail bodies: %d · Draw files: %d · Draw uploads: %d · erased files: %d · logs: %d · Market: %d\n",
        $removed,
        $mail,
        $draw,
        $uploads,
        $files,
        $logs,
        $market
    );
    if (!$complete || microtime(true) >= $deadline) {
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
