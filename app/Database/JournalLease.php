<?php
declare(strict_types=1);
namespace StudPulse\Database;
use StudPulse\Config;
use StudPulse\Http\ApiError;
/** Короткая транзакция резервирует ресурсы. Сеть не удерживает соединение в транзакции. */
final class JournalLease
{
    /** @var resource|null */
    private $dispatch = null;
    private function __construct(private array $keys, public readonly string $token)
    {
    }
    public static function busy(string $resource): bool
    {
        return (bool) (self::pending(hash('sha256', $resource))['busy'] ?? false);
    }
    public static function pending(string $key): ?array
    {
        $row = DB::one('SELECT lease_token, lease_until>UTC_TIMESTAMP(6) AS busy
            FROM bars_journal_pending WHERE effect_key=?', [$key]);
        if ($row && !$row['busy'] && $row['lease_token'] !== null) {
            $row['busy'] = self::dispatchActive($row['lease_token']);
        }
        return $row;
    }
    // У каждого отправителя свой файл в общем приватном хранилище. Даже
    // после истечения срока или обрыва PDO процесс может ждать ответа БАРС.
    private static function dispatchPath(string $token): string
    {
        if (!preg_match('/^[a-f0-9]{32}$/D', $token)) {
            throw new \LogicException('Invalid journal lease token');
        }
        return Config::storage() . '/.journal-' . $token . '.lock';
    }
    public function guardDispatch(): void
    {
        $path = self::dispatchPath($this->token);
        $file = @fopen($path, 'xb');
        if (!$file || !flock($file, LOCK_EX | LOCK_NB)) {
            if ($file) {
                fclose($file);
                @unlink($path);
            }
            throw new ApiError(503, 'JOURNAL_STORAGE', 'Не удалось зарезервировать отправку в БАРС.');
        }
        $this->dispatch = $file;
    }
    private static function dispatchActive(string $token): bool
    {
        $path = self::dispatchPath($token);
        $file = @fopen($path, 'rb');
        if (!$file) {
            clearstatcache(true, $path);
            return file_exists($path);
        }
        // Если процесс аварийно завершился, ОС уже освободила блокировку.
        $active = !flock($file, LOCK_SH | LOCK_NB);
        fclose($file);
        if (!$active) {
            @unlink($path);
        }
        return $active;
    }
    public static function acquire(string ...$resources): self
    {
        $keys = array_map(static fn(string $name): string => hash('sha256', $name), $resources);
        sort($keys);
        $token = bin2hex(random_bytes(16));
        DB::transaction(static function () use ($keys, $token): void {
            foreach ($keys as $key) {
                if (!self::reserve($key, $token)) {
                    throw new ApiError(409, 'JOURNAL_BUSY', 'Журнал уже обновляется. Повторите после завершения.');
                }
            }
        });
        return new self($keys, $token);
    }
    private static function insert(string $key, string $token): bool
    {
        // При совпадении ключа сразу берём исключительную блокировку строки
        // до конца короткой транзакции, чтобы конкуренты не обновляли её одновременно.
        return DB::run('INSERT INTO bars_journal_pending(effect_key,lease_token,lease_until)
            VALUES(?,?,UTC_TIMESTAMP(6)+INTERVAL 120 SECOND)
            ON DUPLICATE KEY UPDATE effect_key=effect_key', [$key, $token])->rowCount() === 1;
    }
    private static function reserve(string $key, string $token): bool
    {
        if (self::insert($key, $token)) {
            return true;
        }
        $previous = self::pending($key);
        if (!$previous || $previous['busy']) {
            return false;
        }
        return self::replaceExpired($key, $token, $previous['lease_token']);
    }
    /** Меняем только тот маркер, для которого уже перечитали журнал БАРС. */
    public function reserveEffect(string $key, ?array $previous): bool
    {
        if ($previous === null) {
            return self::insert($key, $this->token);
        }
        return self::replaceExpired($key, $this->token, $previous['lease_token']);
    }
    private static function replaceExpired(string $key, string $token, ?string $owner): bool
    {
        return DB::run('UPDATE bars_journal_pending
            SET lease_token=?, lease_until=UTC_TIMESTAMP(6)+INTERVAL 120 SECOND
            WHERE effect_key=? AND lease_token <=> ? AND (lease_until IS NULL OR lease_until<=UTC_TIMESTAMP(6))',
            [$token, $key, $owner])->rowCount() === 1;
    }
    public function clearConfirmed(string $effect, ?string $owner): void
    {
        DB::transaction(function () use ($effect, $owner): void {
            $this->check();
            $removed = DB::run('DELETE FROM bars_journal_pending WHERE effect_key=?
                AND lease_token <=> ? AND (lease_until IS NULL OR lease_until<=UTC_TIMESTAMP(6))',
                [$effect, $owner]);
            if (!$removed->rowCount()) {
                throw new ApiError(409, 'JOURNAL_CHANGED', 'Обновите журнал и проверьте пару.');
            }
        });
    }
    public function check(): void
    {
        foreach ($this->keys as $key) {
            if (!DB::one('SELECT 1 FROM bars_journal_pending WHERE effect_key=? AND lease_token=?
                AND lease_until>UTC_TIMESTAMP(6)+INTERVAL 45 SECOND FOR UPDATE', [$key, $this->token])) {
                throw new ApiError(409, 'JOURNAL_BUSY', 'Время операции истекло. Обновите журнал.');
            }
        }
    }
    public function release(): void
    {
        $params = implode(',', array_fill(0, count($this->keys), '?'));
        try {
            DB::run("DELETE FROM bars_journal_pending WHERE lease_token=? AND effect_key IN ($params)",
                [$this->token, ...$this->keys]);
        } finally {
            if ($this->dispatch) {
                fclose($this->dispatch);
                $this->dispatch = null;
                @unlink(self::dispatchPath($this->token));
            }
        }
    }
}
