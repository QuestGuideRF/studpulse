<?php
declare(strict_types=1);

namespace StudPulse\Draw;

use PDO;
use StudPulse\Database\DB;
use StudPulse\Http\ApiError;

final class Archives
{
    private const MAP = [
        'notebook' => ['draw_notebooks', ['user_id', 'id']],
        'delta' => ['draw_book_deltas', ['user_id', 'book_id', 'stamp']],
        'drive_job' => ['draw_drive_jobs', ['id']],
    ];

    private const LEGACY = [
        'notebook' => ['draw_archive_parts', ['user_id', 'book_id']],
        'delta' => ['draw_delta_parts', ['user_id', 'book_id', 'stamp']],
        'drive_job' => ['draw_drive_job_parts', ['job_id']],
    ];

    /** @var array<string, bool> */
    private static array $legacyTables = [];

    private static function binding(string $kind, array $keys): array
    {
        [$table, $columns] = self::MAP[$kind] ?? throw new \InvalidArgumentException('Unknown Draw archive kind');
        if (count($keys) !== count($columns)) {
            throw new \InvalidArgumentException('Invalid Draw archive key');
        }
        $where = implode(' AND ', array_map(static fn (string $column): string => "$column=?", $columns));
        return [$table, $where];
    }

    public static function notebookExistsSql(): string
    {
        $file = 'b.file_key IS NOT NULL';
        if (!self::legacyTableExists('draw_archive_parts')) {
            return "($file)";
        }
        return "($file OR EXISTS (SELECT 1 FROM draw_archive_parts p WHERE p.user_id=b.user_id AND p.book_id=b.id))";
    }

    public static function hasArchive(string $book, string $owner): bool
    {
        return (bool) DB::one(
            'SELECT 1 FROM draw_notebooks b WHERE b.user_id=? AND b.id=? AND '.self::notebookExistsSql(),
            [$owner, $book],
        );
    }

    public static function write($file, string $kind, array $keys): void
    {
        [$table, $where] = self::binding($kind, $keys);
        DB::transaction(static function () use ($file, $table, $keys, $where): void {
            $owner = DB::one("SELECT user_id FROM $table WHERE $where", $keys)['user_id'] ?? null;
            if (!$owner || !DB::one('SELECT id FROM users WHERE id=? FOR UPDATE', [$owner])) {
                throw new ApiError(404, 'DRAW_ARCHIVE', 'Владелец архива недоступен.');
            }

            $reference = ArchiveFiles::write($file, $owner);
            $changed = DB::run(
                "UPDATE $table SET file_key=UNHEX(?),file_sha256=UNHEX(?),file_bytes=? WHERE $where AND user_id=?",
                [$reference['key'], $reference['sha256'], $reference['bytes'], ...$keys, $owner],
            );
            if ($changed->rowCount() !== 1) {
                throw new ApiError(409, 'DRAW_ARCHIVE', 'Архив Draw изменился во время записи.');
            }
        });
    }

    public static function read(string $kind, array $keys)
    {
        [$table, $where] = self::binding($kind, $keys);
        $reference = DB::one(
            "SELECT user_id,LOWER(HEX(file_key)) AS file_key,LOWER(HEX(file_sha256)) AS sha256,file_bytes
             FROM $table WHERE $where",
            $keys,
        );
        if (!$reference) {
            throw new ApiError(404, 'DRAW_ARCHIVE_MISSING', 'Блокнот или его архив недоступен этому аккаунту.');
        }

        $key = $reference['file_key'];
        $hasMetadata = $key !== null || $reference['sha256'] !== null || $reference['file_bytes'] !== null;
        if ($hasMetadata) {
            if ($key === null || $reference['sha256'] === null || $reference['file_bytes'] === null) {
                throw new ApiError(503, 'DRAW_ARCHIVE_METADATA', 'Ссылка на файл архива Draw заполнена не полностью. Проверьте перенос архивов.');
            }
            return ArchiveFiles::open(
                $reference['user_id'],
                $key,
                $reference['sha256'],
                (int) $reference['file_bytes'],
            );
        }

        return self::readLegacy($kind, $keys);
    }

    /** Read-only compatibility for records awaiting the manual BLOB transfer. */
    private static function readLegacy(string $kind, array $keys)
    {
        [$table, $columns] = self::LEGACY[$kind] ?? throw new \InvalidArgumentException('Unknown Draw archive kind');
        if (count($keys) !== count($columns)) {
            throw new \InvalidArgumentException('Invalid Draw archive key');
        }
        if (!self::legacyTableExists($table)) {
            throw new ApiError(404, 'DRAW_ARCHIVE_MISSING', 'Архив этой тетради ещё не перенесён в файловое хранилище и отсутствует в старых данных MySQL.');
        }

        $where = implode(' AND ', array_map(static fn (string $column): string => "$column=?", $columns));
        $file = tmpfile();
        if (!$file) {
            throw new ApiError(507, 'DRAW_ARCHIVE_TEMPORARY', 'Не удалось открыть временное хранилище для чтения старого архива.');
        }

        $pdo = DB::connection();
        $buffered = $pdo->getAttribute(PDO::MYSQL_ATTR_USE_BUFFERED_QUERY);
        $query = null;
        try {
            $pdo->setAttribute(PDO::MYSQL_ATTR_USE_BUFFERED_QUERY, false);
            $query = DB::run("SELECT part,bytes FROM $table WHERE $where ORDER BY part", $keys);
            $expectedPart = 0;
            $bytes = 0;
            while ($row = $query->fetch()) {
                $chunk = $row['bytes'];
                if ((string) $row['part'] !== (string) $expectedPart++ || !is_string($chunk) || $chunk === '') {
                    throw new ApiError(503, 'DRAW_ARCHIVE_LEGACY_INCOMPLETE', 'Старая копия тетради неполная: отсутствует или повреждена часть архива.');
                }
                $offset = 0;
                $length = strlen($chunk);
                while ($offset < $length) {
                    $written = fwrite($file, substr($chunk, $offset));
                    if ($written === false || $written === 0) {
                        throw new ApiError(507, 'DRAW_ARCHIVE_TEMPORARY', 'Не удалось собрать старый архив во временном хранилище.');
                    }
                    $offset += $written;
                }
                $bytes += $length;
            }

            if ($expectedPart === 0 || $bytes === 0) {
                throw new ApiError(404, 'DRAW_ARCHIVE_MISSING', 'Архив этой тетради не найден ни в файловом хранилище, ни в старых данных MySQL.');
            }
            if (!rewind($file)) {
                throw new ApiError(507, 'DRAW_ARCHIVE_TEMPORARY', 'Не удалось прочитать собранный архив тетради.');
            }
            return $file;
        } catch (\Throwable $error) {
            fclose($file);
            throw $error;
        } finally {
            $query?->closeCursor();
            $pdo->setAttribute(PDO::MYSQL_ATTR_USE_BUFFERED_QUERY, $buffered);
        }
    }

    private static function legacyTableExists(string $table): bool
    {
        return self::$legacyTables[$table] ??= (bool) DB::one(
            'SELECT 1 FROM information_schema.TABLES WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME=?',
            [$table],
        );
    }

    public static function clear(string $kind, array $keys): void
    {
        [$table, $where] = self::binding($kind, $keys);
        DB::run("UPDATE $table SET file_key=NULL,file_sha256=NULL,file_bytes=NULL WHERE $where", $keys);
    }

    public static function referencedFiles(string $owner, array $keys): array
    {
        if (!$keys) {
            return [];
        }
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
