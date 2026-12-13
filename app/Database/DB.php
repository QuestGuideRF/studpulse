<?php
declare(strict_types=1);
namespace StudPulse\Database;
use PDO;
use StudPulse\Config;
/**
 * Предоставляет общее PDO-соединение с MySQL 8.0, выполнение параметризованных запросов и границы
 * транзакций.
 */
final class DB
{
    private static ?PDO $pdo = null;
    private static ?\WeakMap $queryFailures = null;
    /**
     * Создаёт PDO-соединение для текущего процесса. Проверка версии MySQL и UTC обеспечивают одинаковое
     * поведение SQL на сервере и у планировщика.
     */
    public static function connection(): PDO
    {
        if (self::$pdo) {
            return self::$pdo;
        }
        Config::validate();
        $databaseUrl = parse_url(Config::get('DATABASE_URL'));
        if (!$databaseUrl || !isset($databaseUrl['host'], $databaseUrl['path'], $databaseUrl['user'])) {
            throw new \RuntimeException('Invalid database URL');
        }
        $databaseName = ltrim($databaseUrl['path'], '/');
        if (!preg_match('/^[a-zA-Z0-9_]+$/', $databaseName)) {
            throw new \RuntimeException('Invalid database name');
        }
        $pdo = new PDO(
            'mysql:host=' . $databaseUrl['host'] . ';port=' . ($databaseUrl['port'] ?? 3306) . ';dbname=' . $databaseName . ';charset=utf8mb4',
            rawurldecode($databaseUrl['user']),
            rawurldecode($databaseUrl['pass'] ?? ''),
            [
                PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION,
                PDO::ATTR_DEFAULT_FETCH_MODE => PDO::FETCH_ASSOC,
                PDO::ATTR_EMULATE_PREPARES => false,
            ]
        );
        $mysqlVersion = (string) $pdo->getAttribute(PDO::ATTR_SERVER_VERSION);
        if (!preg_match('/^8\.0\./', $mysqlVersion) || stripos($mysqlVersion, 'MariaDB') !== false) {
            throw new \RuntimeException('BLOCKED_HOSTING: requires MySQL 8.0');
        }
        $pdo->exec("SET time_zone = '+00:00'");
        return self::$pdo = $pdo;
    }
    /**
     * Передаёт параметры отдельно от SQL. При ошибках схемы сохраняет диагностические сведения без текста
     * запроса и его параметров.
     */
    public static function run(string $sql, array $params = []): \PDOStatement
    {
        try {
            $statement = self::connection()->prepare($sql);
            $statement->execute($params);
            return $statement;
        } catch (\PDOException $error) {
            if (in_array((int) ($error->errorInfo[1] ?? 0), [1054, 1146], true)) {
                $context = ['queryFingerprint' => hash('sha256', $sql)];
                if (
                    preg_match(
                        "/^Table '[a-zA-Z0-9_$]+\\.([a-zA-Z0-9_$]+)' doesn't exist$/D",
                        $error->errorInfo[2] ?? '',
                        $table
                    )
                ) {
                    $context['dbTable'] = $table[1];
                }
                foreach ($error->getTrace() as $frame) {
                    if (isset($frame['file'], $frame['line']) && $frame['file'] !== __FILE__) {
                        $context['queryFile'] = basename($frame['file']);
                        $context['queryLine'] = $frame['line'];
                        break;
                    }
                }
                self::$queryFailures ??= new \WeakMap();
                self::$queryFailures[$error] = $context;
            }
            throw $error;
        }
    }
    public static function queryDiagnostic(\PDOException $error): array
    {
        return self::$queryFailures[$error] ?? [];
    }
    public static function one(string $sql, array $params = []): ?array
    {
        return self::run($sql, $params)->fetch() ?: null;
    }
    public static function all(string $sql, array $params = []): array
    {
        return self::run($sql, $params)->fetchAll();
    }
    /** Принимает SQL без VALUES и один ограниченный по размеру пакет позиционных параметров. */
    public static function insertRows(string $insert, array $rows, string $suffix = ''): int
    {
        if (!$rows) {
            return 0;
        }
        $tuple = '(' . implode(',', array_fill(0, count($rows[0]), '?')) . ')';
        $values = implode(',', array_fill(0, count($rows), $tuple));
        return self::run("$insert VALUES $values $suffix", array_merge(...$rows))->rowCount();
    }
    /** Читает большие поля по одной строке. До конца обхода соединение занято этим запросом. */
    public static function stream(string $sql, array $params = []): \Generator
    {
        $connection = self::connection();
        $buffered = $connection->getAttribute(PDO::MYSQL_ATTR_USE_BUFFERED_QUERY);
        $connection->setAttribute(PDO::MYSQL_ATTR_USE_BUFFERED_QUERY, false);
        try {
            $query = self::run($sql, $params);
            while ($row = $query->fetch()) {
                yield $row;
            }
        } finally {
            try {
                if (isset($query)) {
                    $query->closeCursor();
                }
            } finally {
                $connection->setAttribute(PDO::MYSQL_ATTR_USE_BUFFERED_QUERY, $buffered);
            }
        }
    }
    /**
     * Вложенный вызов участвует во внешней транзакции. Только вызов, открывший транзакцию, фиксирует
     * изменения или откатывает их при исключении.
     */
    public static function transaction(callable $fn): mixed
    {
        $connection = self::connection();
        if ($connection->inTransaction()) {
            return $fn();
        }
        $connection->beginTransaction();
        try {
            $result = $fn();
            $connection->commit();
            return $result;
        } catch (\Throwable $exception) {
            if ($connection->inTransaction()) {
                $connection->rollBack();
            }
            throw $exception;
        }
    }
    public static function id(): string
    {
        $bytes = random_bytes(16);
        $bytes[6] = chr(ord($bytes[6]) & 15 | 64);
        $bytes[8] = chr(ord($bytes[8]) & 63 | 128);
        $hex = bin2hex($bytes);
        return substr($hex, 0, 8) . '-' . substr($hex, 8, 4) . '-' . substr($hex, 12, 4) . '-' . substr($hex, 16, 4) . '-' . substr($hex, 20);
    }
}
