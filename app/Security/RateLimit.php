<?php
declare(strict_types=1);
namespace StudPulse\Security;
use StudPulse\Database\DB;
use StudPulse\Http\ApiError;
/**
 * Применяет серверные ограничения частоты запросов по ключу и временному окну.
 */
final class RateLimit
{
    /**
     * Группирует запросы в окна фиксированной длины. Счётчик увеличивается в MySQL, поэтому применяется
     * сразу ко всем PHP-процессам.
     */
    public static function check(string $bucket, int $max, int $seconds = 60): void
    {
        $window = intdiv(time(), $seconds) * $seconds;
        // MySQL возвращает счётчик именно этой операции в ответе на INSERT, включая ветку UPDATE.
        DB::run(
            'INSERT INTO rate_limits(bucket,window_start,hits) VALUES(?,?,LAST_INSERT_ID(1))
             ON DUPLICATE KEY UPDATE hits=LAST_INSERT_ID(hits+1)',
            [Crypto::hash($bucket), $window]
        );
        $hits = (int) DB::connection()->lastInsertId();
        if ($hits < 1 || $hits > $max) {
            throw new ApiError(
                429,
                'RATE_LIMITED',
                'Слишком много запросов. Попробуйте позже.',
                ['retryAfter' => $window + $seconds - time()]
            );
        }
    }
}
