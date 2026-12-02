<?php
declare(strict_types=1);

use StudPulse\Config;
use StudPulse\Database\DB;
use StudPulse\Draw\ArchiveCleanup;
use StudPulse\Domain\MaterialStorage;
use StudPulse\Integrations\MpeiMailCache;

if (PHP_SAPI !== 'cli' || ($argv[1] ?? '') !== '--purge-expired') {
    if (PHP_SAPI === 'cli') fwrite(STDERR, "Usage: php bin/maintenance.php --purge-expired\n");
    exit(1);
}
require dirname(__DIR__).'/app/bootstrap.php';

$lock = 'studpulse:maintenance';
if (!(int)(DB::one('SELECT GET_LOCK(?,0) AS acquired', [$lock])['acquired'] ?? 0)) exit(0);
try {
    $jobs = [
        ['DELETE FROM rate_limits WHERE window_start<? LIMIT 200', [time()-86400]],
        ['DELETE FROM bars_auth_flows WHERE expires_at<=UTC_TIMESTAMP(6) LIMIT 200', []],
        ["DELETE FROM provider_credentials WHERE expires_at<=UTC_TIMESTAMP(6)
            AND EXISTS (SELECT 1 FROM provider_connections p WHERE p.id=provider_credentials.connection_id AND p.provider='bars') LIMIT 200", []],
        ['DELETE FROM oauth_states WHERE expires_at<DATE_SUB(UTC_TIMESTAMP(6),INTERVAL 1 DAY) LIMIT 200', []],
        ['DELETE FROM idempotency_keys WHERE expires_at<UTC_TIMESTAMP(6) LIMIT 200', []],
        ['DELETE FROM user_sessions WHERE expires_at<DATE_SUB(UTC_TIMESTAMP(6),INTERVAL 1 DAY) LIMIT 200', []],
        ['DELETE FROM user_sessions WHERE revoked_at<DATE_SUB(UTC_TIMESTAMP(6),INTERVAL 1 DAY) LIMIT 200', []],
        ['DELETE FROM push_subscriptions WHERE session_id IS NOT NULL AND NOT EXISTS
            (SELECT 1 FROM user_sessions s WHERE s.id=push_subscriptions.session_id) LIMIT 200', []],
        ['DELETE FROM notifications WHERE created_at<DATE_SUB(UTC_TIMESTAMP(6),INTERVAL 90 DAY) LIMIT 200', []],
        ['DELETE FROM audit_events WHERE occurred_at<DATE_SUB(UTC_TIMESTAMP(6),INTERVAL 180 DAY) LIMIT 200', []],
        ["DELETE FROM drive_sync_runs WHERE status IN ('done','failed','cancelled')
            AND finished_at<DATE_SUB(UTC_TIMESTAMP(6),INTERVAL 30 DAY)
            AND JSON_EXTRACT(progress,'$.logRemoved') IS NOT NULL LIMIT 100", []],
    ];
    $removed = 0;
    foreach ($jobs as [$sql,$params]) $removed += DB::run($sql, $params)->rowCount();
    $mail = MpeiMailCache::expireBodies();
    $draw = ArchiveCleanup::collect();
    $files = MaterialStorage::purgeErasedFiles(limit:100);
    $logs = 0;
    foreach (['/logs/app-*.log'=>30,'/mail/*.json'=>1] as $pattern=>$days) {
        foreach (glob(Config::storage().$pattern) ?: [] as $path) {
            if ($logs >= 100) break 2;
            $modified = @filemtime($path);
            if ($modified !== false && $modified < time()-$days*86400 && is_file($path) && !is_link($path) && @unlink($path)) {
                $logs++;
            }
        }
    }
    echo "Expired rows removed: $removed\nMail bodies expired: $mail\nOrphaned Draw files removed: $draw\n";
    echo "Deleted account material files removed: $files\nExpired logs removed: $logs\n";
} finally {
    DB::run('SELECT RELEASE_LOCK(?)', [$lock]);
}
