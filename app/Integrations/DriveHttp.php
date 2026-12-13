<?php
declare(strict_types=1);
namespace StudPulse\Integrations;
use StudPulse\Http\ApiError;
use StudPulse\Storage\CurlUpload;
/**
 * Формирует и выполняет HTTP-запросы Google Drive, включая двоичные и возобновляемые загрузки.
 */
final class DriveHttp
{
    public const API = 'https://www.googleapis.com/drive/v3/';
    public const UPLOAD = 'https://www.googleapis.com/upload/drive/v3/files';
    public static function emptyUpload(array $metadata, string $mime, string $fields): array
    {
        $boundary = 'studpulse-' . bin2hex(random_bytes(16));
        return [
            self::UPLOAD . '?uploadType=multipart&fields=' . rawurlencode($fields),
            ['Content-Type: multipart/related; boundary=' . $boundary],
            "--$boundary\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n"
                . json_encode($metadata, JSON_THROW_ON_ERROR)
                . "\r\n--$boundary\r\nContent-Type: $mime\r\n\r\n\r\n--$boundary--\r\n",
        ];
    }
    public static function request(
        string $method,
        string $url,
        array $headers,
        string|CurlUpload|null $body = null,
        mixed $sink = null,
        int $limit = 524288,
    ): array {
        if (!extension_loaded('curl')) {
            throw new ApiError(503, 'DRIVE_PHP_EXTENSION', 'На сервере не включено расширение PHP curl.');
        }
        $parts = parse_url($url);
        if (
            ($parts['scheme'] ?? '') !== 'https'
            || ($parts['host'] ?? '') !== 'www.googleapis.com'
            || isset($parts['user'])
            || isset($parts['pass'])
            || isset($parts['fragment'])
            || isset($parts['port'])
            || !(str_starts_with($parts['path'] ?? '', '/drive/v3/') || preg_match('~^/upload/drive/v3/files(?:/[A-Za-z0-9_-]+)?$~D', $parts['path'] ?? ''))
        ) {
            throw new ApiError(502, 'DRIVE_DESTINATION', 'Некорректный адрес Google Drive');
        }
        $reply = [];
        $buffer = '';
        $size = 0;
        $tooLarge = false;
        $handle = curl_init($url);
        if ($handle === false) {
            throw new ApiError(503, 'DRIVE_NETWORK', 'Не удалось создать соединение с Google Drive.');
        }
        curl_setopt_array(
            $handle,
            [
                CURLOPT_CUSTOMREQUEST => $method,
                CURLOPT_HTTPHEADER => $headers,
                CURLOPT_CONNECTTIMEOUT => 3,
                CURLOPT_TIMEOUT => is_resource($sink) ? 45 : 8,
                CURLOPT_FOLLOWLOCATION => false,
                CURLOPT_PROTOCOLS => CURLPROTO_HTTPS,
                CURLOPT_SSL_VERIFYPEER => true,
                CURLOPT_SSL_VERIFYHOST => 2,
                CURLOPT_HEADERFUNCTION => static function ($handle, string $line) use (&$reply): int {
                    if (preg_match('/^(Location|Range|ETag|Retry-After):[ \t]*(.*?)\r?\n$/iD', $line, $parts)) {
                        $reply[strtolower($parts[1])] = $parts[2];
                    }
                    return strlen($line);
                },
                CURLOPT_WRITEFUNCTION => static function ($handle, string $chunk) use (&$buffer, &$size, &$tooLarge, $sink, $limit): int {
                    if (is_resource($sink) && curl_getinfo($handle, CURLINFO_RESPONSE_CODE) === 200) {
                        return (int) fwrite($sink, $chunk);
                    }
                    $size += strlen($chunk);
                    if ($size > $limit) {
                        $tooLarge = true;
                        return 0;
                    }
                    $buffer .= $chunk;
                    return strlen($chunk);
                },
            ]
        );
        if ($body instanceof CurlUpload) {
            if (!$body->configure($handle)) {
                throw new ApiError(503, 'DRIVE_SOURCE_READ', 'Файл StudPulse недоступен');
            }
        } elseif ($body !== null) {
            curl_setopt($handle, CURLOPT_POSTFIELDS, $body);
        }
        $ok = curl_exec($handle);
        $status = (int) curl_getinfo($handle, CURLINFO_RESPONSE_CODE);
        $curlCode = $ok === false ? curl_errno($handle) : 0;
        curl_close($handle);
        if ($body instanceof CurlUpload && $body->failed()) {
            throw new ApiError(503, 'DRIVE_SOURCE_READ', 'Файл StudPulse недоступен');
        }
        if ($tooLarge) {
            throw new ApiError(502, 'DRIVE_RESPONSE', 'Google Drive вернул слишком большой служебный ответ');
        }
        if ($ok === false) {
            if ($curlCode === CURLE_WRITE_ERROR && is_resource($sink)) {
                throw new ApiError(503, 'STORAGE', 'Не удалось записать файл в хранилище StudPulse');
            }
            $message = match ($curlCode) {
                6 => 'Сервер не смог найти адрес Google Drive. Проверьте DNS хостинга.',
                28 => 'Google Drive не ответил за отведённое время. Повторите запуск.',
                35, 60, 77 => 'Не удалось установить защищённое соединение с Google Drive. Проверьте сертификаты и настройки PHP CLI.',
                default => 'Сервер не смог связаться с Google Drive. Проверьте исходящие HTTPS-соединения.',
            };
            throw new ApiError(503, 'DRIVE_NETWORK', $message, ['curlCode' => $curlCode]);
        }
        $data = json_decode($buffer, true);
        if (
            $status >= 200 && $status < 300
            || in_array(
                $status,
                [
                    308,
                    404,
                    409,
                    410,
                    412,
                ],
                true
            )
        ) {
            return ['status' => $status, 'headers' => $reply, 'json' => $data];
        }
        $reason = $data['error']['errors'][0]['reason'] ?? '';
        if ($sink !== null && $reason === 'fileNotDownloadable') {
            throw new ApiError(
                422,
                'DRIVE_FILE_TYPE',
                'Google Drive не предоставляет содержимое этого объекта для скачивания'
            );
        }
        [$code, $message] = match (true) {
            $reason === 'storageQuotaExceeded' => ['DRIVE_STORAGE_FULL', 'В Google Drive нет свободного места'],
            $status === 429 || in_array($reason, ['rateLimitExceeded', 'userRateLimitExceeded'], true) => ['DRIVE_QUOTA', 'Google Drive ограничил частоту запросов'],
            $status === 401 => ['GOOGLE_REAUTH_REQUIRED', 'Подключите Google Drive снова'],
            $status === 403 => ['DRIVE_PERMISSION', 'Проверьте разрешения Google Drive'],
            $status >= 500 => ['DRIVE_NETWORK', 'Google Drive временно недоступен'],
            default => ['DRIVE_REJECTED', 'Google Drive отклонил операцию'],
        };
        throw new ApiError(502, $code, $message, ['upstreamStatus' => $status] + ApiError::retryAfter($reply['retry-after'] ?? ''));
    }
}
