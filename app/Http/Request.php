<?php
declare(strict_types=1);
namespace StudPulse\Http;
/**
 * Нормализует входящий HTTP-запрос и применяет ограничения чтения тела до запуска контроллера.
 */
final class Request
{
    /** Временный файл PHP неизменен до переноса в хранилище в пределах запроса. */
    public static function uploadHash(string $path): string|false
    {
        static $hashes = [];
        return $hashes[$path] ??= hash_file('sha256', $path);
    }
    public readonly string $method;
    public readonly string $path;
    public readonly string $raw;
    public readonly array $body;
    public readonly string $correlationId;
    /**
     * Читает путь, ограничивает объём тела и выбирает разбор JSON или полей формы. Для двоичных частей
     * действуют их собственные ограничения.
     */
    public function __construct()
    {
        $this->method = $_SERVER['REQUEST_METHOD'] ?? 'GET';
        $this->path = rawurldecode(parse_url($_SERVER['REQUEST_URI'] ?? '/', PHP_URL_PATH) ?: '/');
        $this->correlationId = bin2hex(random_bytes(12));
        $contentType = strtolower(trim(explode(';', $_SERVER['CONTENT_TYPE'] ?? '', 2)[0]));
        $multipart = $contentType === 'multipart/form-data';
        $drawChunk = $this->method === 'PUT' && $contentType === 'application/octet-stream' && preg_match('~^/api/v1/draw/uploads/[a-f0-9-]{36}$~iD', $this->path) === 1;
        $marketChunk = $this->method === 'PUT' && $contentType === 'application/octet-stream' && preg_match('~^/api/v1/market/uploads/[a-f0-9-]{36}/[a-f0-9-]{36}$~D', $this->path) === 1;
        $limit = $drawChunk ? \StudPulse\Draw\ArchiveUploads::CHUNK_BYTES : ($marketChunk ? \StudPulse\Domain\MarketUploads::CHUNK_BYTES : 131072);
        $declared = (int) ($_SERVER['CONTENT_LENGTH'] ?? 0);
        if (!$multipart && $declared > $limit) {
            throw new ApiError(
                413,
                $drawChunk ? 'DRAW_UPLOAD_CHUNK_SIZE' : 'TOO_LARGE',
                $drawChunk ? 'Часть архива Draw превышает допустимый размер.' : 'Слишком большой запрос.'
            );
        }
        $stream = @fopen('php://input', 'rb');
        $raw = $stream ? stream_get_contents($stream, $limit + 1) : false;
        if ($stream) {
            fclose($stream);
        }
        $this->raw = $raw === false ? '' : $raw;
        if (!$multipart && strlen($this->raw) > $limit) {
            throw new ApiError(
                413,
                $drawChunk ? 'DRAW_UPLOAD_CHUNK_SIZE' : 'TOO_LARGE',
                $drawChunk ? 'Часть архива Draw превышает допустимый размер.' : 'Слишком большой запрос.'
            );
        }
        if ($this->raw !== '' && str_contains($contentType, 'application/json')) {
            try {
                $data = json_decode($this->raw, true, 32, JSON_THROW_ON_ERROR);
            } catch (\JsonException) {
                throw new ApiError(400, 'INVALID_JSON', 'Некорректный JSON');
            }
            if (!is_array($data) || !str_starts_with(ltrim($this->raw), '{')) {
                throw new ApiError(400, 'INVALID_JSON', 'Ожидается JSON object');
            }
            $this->body = $data;
        } else {
            $this->body = $_POST;
        }
    }
    public function header(string $name): string
    {
        $key = 'HTTP_' . strtoupper(str_replace('-', '_', $name));
        return $_SERVER[$key] ?? ($key === 'HTTP_AUTHORIZATION' ? $_SERVER['REDIRECT_HTTP_AUTHORIZATION'] ?? '' : '');
    }
    /**
     * Приводит одиночное поле `file` и повторяющиеся поля `files[]` к одному списку для проверок и
     * хранения.
     */
    public static function uploadedFiles(): array
    {
        if (isset($_FILES['file'])) {
            return [$_FILES['file']];
        }
        $batch = $_FILES['files'] ?? [];
        if (!is_array($batch['name'] ?? null)) {
            return [];
        }
        $files = [];
        foreach ($batch['name'] as $index => $name) {
            $files[] = [
                'name' => $name,
                'tmp_name' => $batch['tmp_name'][$index] ?? null,
                'error' => $batch['error'][$index] ?? null,
            ];
        }
        return $files;
    }
}
