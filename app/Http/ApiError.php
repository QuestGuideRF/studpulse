<?php
declare(strict_types=1);
namespace StudPulse\Http;
/**
 * Несёт публичный код, HTTP-статус и разрешённые детали ошибки API.
 */
final class ApiError extends \RuntimeException
{
    public function __construct(
        public readonly int $status,
        public readonly string $errorCode,
        string $message,
        public readonly array $details = [],
    ) {
        parent::__construct($message);
    }
    public static function retryAfter(string $value): array
    {
        $seconds = ctype_digit($value) ? (int) $value : (int) strtotime($value) - time();
        return $seconds > 0 ? ['retryAfter' => $seconds] : [];
    }
}
