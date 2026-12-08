<?php

declare(strict_types=1);

namespace StudPulse\Draw;

use StudPulse\Http\ApiError as HttpError;

/**
 * Проверяет параметры запросов и двоичные загрузки, относящиеся к архивам и каталогу Draw.
 */
final class Input
{
    public static function value(string $key, int $max = 180, string $fallback = '', ?array $params = null): string
    {
        $value = ($params ?? $_POST + $_GET)[$key] ?? $fallback;
        if (
            !is_string($value)
            || strlen($value) > $max
            || !preg_match('//u', $value)
            || preg_match('/[\x00-\x1f\x7f]/', $value)
        ) {
            throw new HttpError(400, 'invalid_parameter', 'Некорректный параметр ' . $key . '.');
        }

        return trim($value);
    }

    public static function id(string $key, bool $nullable = false, ?array $params = null): string
    {
        $value = self::value($key, 36, params: $params);
        if ($nullable && $value === '') {
            return '';
        }
        if (!preg_match('/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/Di', $value)) {
            throw new HttpError(400, 'invalid_id', 'Некорректный идентификатор.');
        }

        return strtolower($value);
    }

    public static function file(string $mime, string $field = 'file')
    {
        $length = (int) ($_FILES[$field]['size'] ?? 0);
        $error = $_FILES[$field]['error'] ?? UPLOAD_ERR_NO_FILE;
        $postLimit = ini_parse_quantity((string) ini_get('post_max_size'));
        if (
            in_array($error, [UPLOAD_ERR_INI_SIZE, UPLOAD_ERR_FORM_SIZE], true)
            || $postLimit > 0 && (int) ($_SERVER['CONTENT_LENGTH'] ?? 0) > $postLimit
        ) {
            throw new HttpError(413, 'too_large', 'Хостинг отклонил загрузку из-за размера запроса.');
        }
        if (in_array($error, [UPLOAD_ERR_NO_TMP_DIR, UPLOAD_ERR_CANT_WRITE], true)) {
            throw new HttpError(507, 'storage', 'Хостинг не смог записать файл во временное хранилище.');
        }
        if ($error === UPLOAD_ERR_PARTIAL) {
            throw new HttpError(400, 'invalid_body', 'Загружена только часть файла. Повторите отправку.');
        }
        if ($error !== UPLOAD_ERR_OK || !is_uploaded_file($_FILES[$field]['tmp_name'])) {
            throw new HttpError(415, 'wrong_content_type', 'Неподдерживаемый тип данных.');
        }

        $stream = fopen($_FILES[$field]['tmp_name'], 'rb');
        if (!$stream) {
            throw new HttpError(503, 'storage', 'Временное хранилище недоступно.');
        }
        if (!$length || (fstat($stream)['size'] ?? 0) !== $length) {
            fclose($stream);
            throw new HttpError(400, 'invalid_body', 'Загруженный файл пуст или обрезан.');
        }

        try {
            self::checkFileFormat($stream, $mime);

            return $stream;
        } catch (\Throwable $error) {
            fclose($stream);
            throw $error;
        }
    }

    public static function checkFileFormat($stream, string $mime): void
    {
        rewind($stream);
        $header = fread($stream, 12);
        $valid = match ($mime) {
            'application/zip' => str_starts_with($header, "PK\x03\x04"),
            'image/png' => str_starts_with($header, "\x89PNG\r\n\x1a\n"),
            'image/webp' => str_starts_with($header, 'RIFF') && substr($header, 8, 4) === 'WEBP',
            'application/pdf' => str_starts_with($header, '%PDF-'),
            'application/json' => str_starts_with(ltrim($header), '{'),
            default => !str_contains($header, "\0"),
        };
        if (!$valid) {
            throw new HttpError(400, 'invalid_file', 'Содержимое файла не соответствует его формату.');
        }

        rewind($stream);
    }
}
