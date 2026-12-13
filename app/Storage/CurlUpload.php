<?php
declare(strict_types=1);
namespace StudPulse\Storage;
/** Передаёт cURL диапазон открытого файла и, при необходимости, короткие границы multipart. */
final class CurlUpload
{
    private bool $failed = false;
    public function __construct(
        private mixed $file,
        private int $offset,
        private int $length,
        private string $prefix = '',
        private string $suffix = '',
    ) {
    }
    public function configure(\CurlHandle $curl): bool
    {
        $size = is_resource($this->file) ? (fstat($this->file)['size'] ?? -1) : -1;
        if ($this->offset < 0 || $this->length < 0 || $this->offset > $size - $this->length
            || fseek($this->file, $this->offset) !== 0
        ) {
            return false;
        }
        $before = $this->prefix;
        $after = $this->suffix;
        $remaining = $this->length;
        $this->failed = false;
        return curl_setopt_array($curl, [
            CURLOPT_UPLOAD => true,
            CURLOPT_INFILE => $this->file,
            CURLOPT_INFILESIZE => strlen($before) + $remaining + strlen($after),
            CURLOPT_READFUNCTION => function ($handle, $file, int $maximum) use (&$before, &$remaining, &$after): string {
                if ($before !== '') {
                    $part = substr($before, 0, $maximum);
                    $before = substr($before, strlen($part));
                    return $part;
                }
                if ($remaining > 0) {
                    $part = @fread($file, min($remaining, $maximum, 65536));
                    if ($part === false || $part === '') {
                        $this->failed = true;
                        return '';
                    }
                    $remaining -= strlen($part);
                    return $part;
                }
                $part = substr($after, 0, $maximum);
                $after = substr($after, strlen($part));
                return $part;
            },
        ]);
    }
    public function failed(): bool
    {
        return $this->failed;
    }
}
