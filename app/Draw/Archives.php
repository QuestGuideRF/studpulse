<?php
declare(strict_types=1);

namespace StudPulse\Draw;

use StudPulse\Database\DB;
use StudPulse\Http\ApiError;

final class Archives
{
    private const MAP = [
        'notebook'=>['draw_notebooks', ['user_id','id']],
        'delta'=>['draw_book_deltas', ['user_id','book_id','stamp']],
        'drive_job'=>['draw_drive_jobs', ['id']],
    ];

    private static function binding(string $kind, array $keys): array
    {
        [$table, $columns] = self::MAP[$kind] ?? throw new \InvalidArgumentException('Unknown Draw archive kind');
        if (count($keys) !== count($columns)) throw new \InvalidArgumentException('Invalid Draw archive key');
        $where = implode(' AND ', array_map(static fn(string $column): string => "$column=?", $columns));
        return [$table, $where];
    }

    public static function notebookExistsSql(): string
    {
        return '(b.file_key IS NOT NULL)';
    }

    public static function hasArchive(string $book, string $owner): bool
    {
        return (bool)DB::one('SELECT 1 FROM draw_notebooks b WHERE b.user_id=? AND b.id=? AND '.self::notebookExistsSql(), [$owner,$book]);
    }

    public static function write($file, string $kind, array $keys): void
    {
        [$table, $where] = self::binding($kind, $keys);
        DB::transaction(static function () use ($file,$table,$keys,$where): void {
            $owner = DB::one("SELECT user_id FROM $table WHERE $where", $keys)['user_id'] ?? null;
            if (!$owner || !DB::one('SELECT id FROM users WHERE id=? FOR UPDATE', [$owner])) {
                throw new ApiError(404, 'DRAW_ARCHIVE', 'Владелец архива недоступен.');
            }
            $ref = ArchiveFiles::write($file, $owner);
            $changed = DB::run("UPDATE $table SET file_key=UNHEX(?),file_sha256=UNHEX(?),file_bytes=? WHERE $where AND user_id=?",
                [$ref['key'],$ref['sha256'],$ref['bytes'],...$keys,$owner]);
            if ($changed->rowCount() !== 1) {
                throw new ApiError(409, 'DRAW_ARCHIVE', 'Архив Draw изменился во время записи.');
            }
        });
    }

    public static function read(string $kind, array $keys)
    {
        [$table, $where] = self::binding($kind, $keys);
        $ref = DB::one("SELECT user_id,LOWER(HEX(file_key)) AS file_key,LOWER(HEX(file_sha256)) AS sha256,file_bytes
            FROM $table WHERE $where", $keys);
        if (!isset($ref['file_key'])) throw new ApiError(404, 'DRAW_ARCHIVE', 'Архив Draw недоступен.');
        return ArchiveFiles::open($ref['user_id'], $ref['file_key'], $ref['sha256'] ?? '', (int)$ref['file_bytes']);
    }

    public static function clear(string $kind, array $keys): void
    {
        [$table, $where] = self::binding($kind, $keys);
        DB::run("UPDATE $table SET file_key=NULL,file_sha256=NULL,file_bytes=NULL WHERE $where", $keys);
    }

    public static function referencedFiles(string $owner, array $keys): array
    {
        if (!$keys) return [];
        $queries = [];
        $params = [];
        $in = implode(',', array_fill(0, count($keys), 'UNHEX(?)'));
        foreach (self::MAP as [$table]) {
            $queries[] = "SELECT LOWER(HEX(file_key)) AS file_key FROM $table WHERE user_id=? AND file_key IN ($in)";
            array_push($params, $owner, ...$keys);
        }
        return array_fill_keys(array_column(DB::all(implode(' UNION ALL ', $queries), $params), 'file_key'), true);
    }

    public static function download($file): never
    {
        header('Cache-Control: private, no-store');
        header('Content-Type: application/zip');
        header('Content-Disposition: attachment; filename="notebook.draw"');
        header('Content-Length: '.fstat($file)['size']);
        rewind($file);
        fpassthru($file);
        fclose($file);
        exit;
    }
}
