<?php
declare(strict_types=1);

use StudPulse\Database\DB;
use StudPulse\Draw\ArchiveFiles;

if (PHP_SAPI !== 'cli') {
    http_response_code(404);
    exit(1);
}

const ARCHIVES = [
    ['draw_notebooks', 'draw_archive_parts', ['user_id','id'], ['user_id','book_id'], 'deleted_at IS NULL'],
    ['draw_book_deltas', 'draw_delta_parts', ['user_id','book_id','stamp'], ['user_id','book_id','stamp'], 'TRUE'],
    ['draw_drive_jobs', 'draw_drive_job_parts', ['id'], ['job_id'], 'result IS NULL'],
];

function usage(): never
{
    fwrite(STDERR, "Usage: php bin/draw-transfer.php --check|--apply|--verify [--batch=100] [--maintenance]\n");
    fwrite(STDERR, "--apply and --verify require --maintenance. Stop web and worker writes first.\n");
    exit(1);
}

/** Read parts in primary-key order, optionally building a temporary stream for the transfer. */
function legacyArchive(string $table, string $where, array $keys, bool $copy): ?array
{
    $pdo = DB::connection();
    $buffered = $pdo->getAttribute(PDO::MYSQL_ATTR_USE_BUFFERED_QUERY);
    $file = $copy ? tmpfile() : null;
    if ($copy && !$file) throw new RuntimeException('Could not create a temporary file');
    $query = null;
    try {
        $pdo->setAttribute(PDO::MYSQL_ATTR_USE_BUFFERED_QUERY, false);
        $query = DB::run("SELECT part,bytes FROM $table WHERE $where ORDER BY part".($pdo->inTransaction() ? ' FOR SHARE' : ''), $keys);
        $parts = $bytes = 0;
        $hash = hash_init('sha256');
        while ($row = $query->fetch()) {
            $chunk = $row['bytes'];
            if ((string)$row['part'] !== (string)$parts++ || !is_string($chunk) || $chunk === '') {
                throw new RuntimeException('Missing, duplicate, or empty BLOB part');
            }
            $length = strlen($chunk);
            $bytes += $length;
            hash_update($hash, $chunk);
            if ($file && fwrite($file, $chunk) !== $length) throw new RuntimeException('Could not assemble BLOB parts');
        }
        if (!$parts) {
            if ($file) fclose($file);
            return null;
        }
        return ['sha256'=>hash_final($hash), 'bytes'=>$bytes, 'parts'=>$parts, 'file'=>$file];
    } catch (Throwable $error) {
        if (is_resource($file)) fclose($file);
        throw $error;
    } finally {
        if ($query) $query->closeCursor();
        $pdo->setAttribute(PDO::MYSQL_ATTR_USE_BUFFERED_QUERY, $buffered);
    }
}

function verifyFile(string $owner, string $key, string $hash, int $bytes): void
{
    $file = ArchiveFiles::open($owner, $key, $hash, $bytes);
    fclose($file);
}

/** Acquire the same owner lock as notebook writes, then lock the parent before reading its parts. */
function inspectArchive(array $spec, array $keys, bool $legacy, bool $prepared, bool $apply, array &$counts): string
{
    [$parent,$parts,$pk,$legacyPk,$needed] = $spec;
    $clause = static fn(array $fields): string => implode(' AND ', array_map(static fn(string $field): string => "$field=?", $fields));
    $where = $clause($pk);
    $candidate = DB::one("SELECT user_id FROM $parent WHERE $where", $keys);
    if (!$candidate) throw new RuntimeException('Archive disappeared during inventory');

    if ($apply && !DB::one('SELECT id FROM users WHERE id=? FOR UPDATE', [$candidate['user_id']])) {
        throw new RuntimeException('Archive owner is missing');
    }
    $columns = $prepared ? 'LOWER(HEX(file_key)) AS file_key,LOWER(HEX(file_sha256)) AS sha256,file_bytes'
        : 'NULL AS file_key,NULL AS sha256,NULL AS file_bytes';
    $row = DB::one("SELECT user_id,$columns,($needed) AS payload_required FROM $parent WHERE $where".($apply ? ' FOR UPDATE' : ''), $keys);
    if (!$row || $row['user_id'] !== $candidate['user_id']) throw new RuntimeException('Archive changed during inventory');
    $key = $row['file_key'];
    $anyMetadata = $key !== null || $row['sha256'] !== null || $row['file_bytes'] !== null;
    $blob = $legacy ? legacyArchive($parts, $clause($legacyPk), $keys, $apply && !$anyMetadata) : null;
    try {
        if ($blob) {
            $counts['blob_payloads']++;
            $counts['blob_parts'] += $blob['parts'];
        }
        if ($anyMetadata) {
            if (!isset($key,$row['sha256'],$row['file_bytes'])) throw new RuntimeException('Incomplete file metadata');
            verifyFile($row['user_id'], $key, $row['sha256'], (int)$row['file_bytes']);
            if ($blob && ($blob['bytes'] !== (int)$row['file_bytes'] || !hash_equals($blob['sha256'], $row['sha256']))) {
                throw new RuntimeException('The valid file and BLOB differ and require manual review');
            }
            return 'verified';
        }
        if (!$blob) {
            if ($row['payload_required']) throw new RuntimeException('Required archive has neither a file nor BLOB parts');
            return 'skipped';
        }
        if (!$apply) return 'pending';
        $key = substr(hash('sha256', json_encode([$parent,$keys,$blob['sha256']], JSON_THROW_ON_ERROR)), 0, 32);
        $folder = ArchiveFiles::directory($row['user_id']);
        $path = $folder === null ? null : $folder.DIRECTORY_SEPARATOR.$key.'.bin';
        if ($path !== null) clearstatcache(true, $path);
        if ($path === null || (!file_exists($path) && !is_link($path))) {
            ArchiveFiles::write($blob['file'], $row['user_id'], $key);
        }
        // Re-read the resulting file before this row becomes visible to consumers.
        verifyFile($row['user_id'], $key, $blob['sha256'], $blob['bytes']);
        if (DB::run("UPDATE $parent SET file_key=UNHEX(?),file_sha256=UNHEX(?),file_bytes=?
            WHERE $where AND user_id=? AND file_key IS NULL AND file_sha256 IS NULL AND file_bytes IS NULL",
            [$key,$blob['sha256'],$blob['bytes'],...$keys,$row['user_id']])->rowCount() !== 1) {
            throw new RuntimeException('Archive changed during transfer');
        }
        return 'moved';
    } finally {
        if (is_resource($blob['file'] ?? null)) fclose($blob['file']);
    }
}

$mode = $argv[1] ?? '--check';
$maintenance = false;
$batch = 100;
if (!in_array($mode, ['--check','--apply','--verify'], true)) usage();
foreach (array_slice($argv, 2) as $option) {
    if ($option === '--maintenance') $maintenance = true;
    elseif (preg_match('/^--batch=([1-9]\d{0,2})$/D', $option, $match) && (int)$match[1] <= 500) $batch = (int)$match[1];
    else usage();
}
$apply = $mode === '--apply';
if ($mode !== '--check' && !$maintenance) usage();

require dirname(__DIR__).'/app/bootstrap.php';
$lock = 'studpulse:draw-transfer';
$locked = false;
$status = 0;
try {
    // GET_LOCK prevents a second transfer. Maintenance also keeps old deployments and
    // external writers stopped until file verification and manual SQL are complete.
    $locked = (bool)DB::one('SELECT GET_LOCK(?,0) AS acquired', [$lock])['acquired'];
    if (!$locked) throw new RuntimeException('Another archive inventory or transfer is running');
    $schema = [];
    foreach (DB::all("SELECT TABLE_NAME,COLUMN_NAME,DATA_TYPE FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE()
        AND TABLE_NAME IN ('draw_notebooks','draw_book_deltas','draw_drive_jobs','draw_archive_parts','draw_delta_parts','draw_drive_job_parts')") as $entry) {
        $schema[$entry['TABLE_NAME']][$entry['COLUMN_NAME']] = $entry['DATA_TYPE'];
    }
    foreach (ARCHIVES as [$parent,$parts,$pk,$legacyPk]) {
        if (array_diff([...$pk,'user_id'], array_keys($schema[$parent] ?? []))) {
            throw new RuntimeException("Required metadata table $parent has an unexpected schema");
        }
        if ($mode !== '--check' && array_diff(['file_key','file_sha256','file_bytes'], array_keys($schema[$parent]))) {
            throw new RuntimeException("Apply the file metadata preparation SQL for $parent first");
        }
        if (isset($schema[$parts]) && (array_diff([...$legacyPk,'part','bytes'], array_keys($schema[$parts]))
            || !in_array($schema[$parts]['bytes'], ['tinyblob','blob','mediumblob','longblob'], true))) {
            throw new RuntimeException("Legacy table $parts has an unexpected schema");
        }
    }
    foreach (ARCHIVES as $spec) {
        [$parent,$parts,$pk,$legacyPk] = $spec;
        $counts = array_fill_keys(['moved','verified','skipped','pending','errors','blob_payloads','blob_parts','orphan_parts'], 0);
        $legacy = isset($schema[$parts]);
        $prepared = !array_diff(['file_key','file_sha256','file_bytes'], array_keys($schema[$parent]));
        if (!$prepared) echo "$parent: file metadata columns need preparation.\n";
        if ($legacy) {
            $join = implode(' AND ', array_map(static fn($a,$b): string => "b.$a=p.$b", $pk, $legacyPk));
            $counts['orphan_parts'] = (int)DB::one("SELECT COUNT(*) AS n FROM $parts p LEFT JOIN $parent b ON $join WHERE b.{$pk[0]} IS NULL")['n'];
            if ($counts['orphan_parts']) $counts['errors']++;
        }
        $list = implode(',', $pk);
        $placeholders = implode(',', array_fill(0, count($pk), '?'));
        $cursor = [];
        do {
            $where = $cursor ? " WHERE ($list)>($placeholders)" : '';
            $batchRows = DB::all("SELECT $list FROM $parent$where ORDER BY $list LIMIT $batch", $cursor);
            foreach ($batchRows as $keys) {
                $cursor = array_values($keys);
                try {
                    $inspect = static function () use ($spec,$cursor,$legacy,$prepared,$apply,&$counts): string {
                        return inspectArchive($spec, $cursor, $legacy, $prepared, $apply, $counts);
                    };
                    $result = $apply ? DB::transaction($inspect) : $inspect();
                    $counts[$result]++;
                    if ($result === 'moved') $counts['verified']++;
                } catch (Throwable $error) {
                    $counts['errors']++;
                    $reason = $error instanceof PDOException ? 'Database error' : $error->getMessage();
                    fwrite(STDERR, "$parent ".implode('/', $cursor)." | $reason\n");
                }
            }
        } while (count($batchRows) === $batch);
        echo "$parent (legacy_table=".($legacy ? 'present' : 'absent').') '.json_encode($counts, JSON_THROW_ON_ERROR).PHP_EOL;
        if ($counts['errors'] || ($mode !== '--check' && $counts['pending'])) $status = 2;
    }
    if ($mode === '--verify' && $status === 0) echo "Verification passed. Legacy BLOB data has not been deleted.\n";
} catch (Throwable $error) {
    $reason = $error instanceof PDOException ? 'Database connection or schema check failed' : $error->getMessage();
    fwrite(STDERR, $reason.PHP_EOL);
    $status = 1;
} finally {
    if ($locked) DB::run('SELECT RELEASE_LOCK(?)', [$lock]);
}
exit($status);
