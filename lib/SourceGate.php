<?php
declare(strict_types=1);

namespace StudPulse\Ntb;

use StudPulse\Config;
use StudPulse\Http\ApiError;

/** Shares only source limits between PHP processes. */
final class SourceGate
{
    /** @param \Closure(self):string $request */
    public static function run(string $source, \Closure $request): string
    {
        $gate = new self($source);
        $gate->checkCooldown();
        for ($slot = 0; $slot < 3; $slot++) {
            $handle = $gate->open($slot . '.lock');
            try {
                if (flock($handle, LOCK_EX | LOCK_NB)) {
                    $gate->checkCooldown();
                    return $request($gate);
                }
            } finally {
                fclose($handle);
            }
        }
        Metrics::record('limit', ['source' => $source, 'code' => 'NTB_PARALLEL']);
        throw $gate->busy(3, 'NTB_PARALLEL');
    }

    private readonly string $prefix;

    public function busy(int $seconds, string $code = 'NTB_BUSY'): ApiError
    {
        return new ApiError(429, $code, 'Сервис МЭИ просит подождать.',
            ['retryAfter' => $seconds, 'scope' => $this->source]);
    }

    private function __construct(private readonly string $source)
    {
        $this->prefix = self::directory() . '/' . $source . '-';
    }

    public static function directory(): string
    {
        $dir = Config::get('NTB_COORDINATION_PATH', Config::storage() . '/ntb');
        if (!preg_match('~^(?:[A-Za-z]:[\\\\/]|/)~', $dir)) {
            throw self::storageError();
        }
        if (!is_dir($dir) && !@mkdir($dir, 0700, true) && !is_dir($dir)) {
            throw self::storageError();
        }
        $actual = str_replace('\\', '/', realpath($dir) ?: $dir);
        $public = str_replace('\\', '/', realpath(ROOT . '/public') ?: ROOT . '/public');
        if (strtolower($actual) === strtolower($public) || str_starts_with(strtolower($actual), strtolower($public) . '/')) {
            throw self::storageError();
        }
        return $actual;
    }

    /** @return resource */
    private function open(string $suffix)
    {
        $handle = @fopen($this->prefix . $suffix, 'c+b');
        if (!$handle) {
            throw self::storageError();
        }
        return $handle;
    }

    private function checkCooldown(): void
    {
        $handle = $this->open('pause');
        try {
            if (!flock($handle, LOCK_SH | LOCK_NB)) {
                throw $this->busy(3);
            }
            $seconds = (int)fread($handle, 20) - time();
            if ($seconds > 0) {
                throw $this->busy($seconds);
            }
        } finally {
            fclose($handle);
        }
    }

    public function pause(int $seconds): void
    {
        $handle = $this->open('pause');
        try {
            if (!flock($handle, LOCK_EX)) {
                throw self::storageError();
            }
            $until = max((int)fread($handle, 20), time() + $seconds);
            // Fixed width avoids exposing a partially truncated timestamp after an interrupted write.
            rewind($handle);
            if (fwrite($handle, sprintf('%020d', $until)) !== 20 || !fflush($handle)) {
                throw self::storageError();
            }
        } finally {
            fclose($handle);
        }
    }

    private static function storageError(): ApiError
    {
        return new ApiError(503, 'NTB_STORAGE', 'Разделу нужен доступ к приватному хранилищу StudPulse.');
    }
}
