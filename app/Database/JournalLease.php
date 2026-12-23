<?php
declare(strict_types=1);
namespace StudPulse\Database;
use StudPulse\Http\ApiError;
/** Короткая транзакция резервирует ресурсы. Сеть не удерживает соединение в транзакции. */
final class JournalLease
{
    private function __construct(private array $keys, public readonly string $token)
    {
    }
    public static function busy(string $resource): bool
    {
        return (bool) DB::one(
            'SELECT 1 FROM bars_journal_pending WHERE effect_key=? AND lease_until>UTC_TIMESTAMP(6)',
            [hash('sha256', $resource)]
        );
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
    /** Вызывается внутри транзакции. Старые маркеры v132 проверяются по свежему журналу перед заменой. */
    public static function reserve(string $key, string $token): bool
    {
        $inserted = DB::run('INSERT IGNORE INTO bars_journal_pending(effect_key,lease_token,lease_until)
            VALUES(?,?,UTC_TIMESTAMP(6)+INTERVAL 120 SECOND)', [$key, $token])->rowCount();
        return $inserted === 1 || DB::run('UPDATE bars_journal_pending
            SET lease_token=?, lease_until=UTC_TIMESTAMP(6)+INTERVAL 120 SECOND
            WHERE effect_key=? AND (lease_until IS NULL OR lease_until<=UTC_TIMESTAMP(6))',
            [$token, $key])->rowCount() === 1;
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
        DB::run("DELETE FROM bars_journal_pending WHERE lease_token=? AND effect_key IN ($params)",
            [$this->token, ...$this->keys]);
    }
}
