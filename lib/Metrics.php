<?php
declare(strict_types=1);

namespace StudPulse\Ntb;

use StudPulse\Config;

final class Metrics
{
    private static array $timings = [];

    public static function measure(string $stage, callable $operation): mixed
    {
        $started = hrtime(true);
        try {
            return $operation();
        } finally {
            self::duration($stage, (hrtime(true) - $started) / 1e6);
        }
    }

    public static function duration(string $stage, float $milliseconds): void
    {
        self::$timings[$stage] = (self::$timings[$stage] ?? 0) + max(0, $milliseconds);
    }

    public static function header(): void
    {
        if (headers_sent() || !self::$timings) {
            return;
        }
        $items = [];
        foreach (self::$timings as $stage => $time) {
            $items[] = sprintf('ntb-%s;dur=%.2F', $stage, $time);
        }
        header('Server-Timing: ' . implode(', ', $items), false);
    }

    public static function record(string $stage, array $fields): void
    {
        if (!Config::bool('NTB_METRICS')) {
            return;
        }
        // Call sites pass bounded operation names, counts, timings and error codes only.
        error_log(json_encode(['category' => 'ntb_metrics', 'stage' => $stage] + $fields,
            JSON_UNESCAPED_SLASHES | JSON_INVALID_UTF8_SUBSTITUTE | JSON_THROW_ON_ERROR));
    }
}
