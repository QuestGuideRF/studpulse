<?php
declare(strict_types=1);

namespace StudPulse\Draw;

use StudPulse\Http\ApiError as HttpError;


final class GoogleHttp
{
    public static function call(string $method, string $url, array $headers = [], mixed $body = null, bool $download = false, bool $responseHeaders = false): mixed
    {
        $handle = curl_init($url);
        curl_setopt_array($handle, [
            CURLOPT_CUSTOMREQUEST => $method,
            CURLOPT_FOLLOWLOCATION => false,
            CURLOPT_PROTOCOLS => CURLPROTO_HTTPS,
            CURLOPT_CONNECTTIMEOUT => 7,
            CURLOPT_TIMEOUT => 66,
            CURLOPT_HTTPHEADER => $headers,
            CURLOPT_RETURNTRANSFER => !$download,
        ]);
        if (is_resource($body)) {
            rewind($body);
            curl_setopt($handle, CURLOPT_UPLOAD, true);
            curl_setopt($handle, CURLOPT_INFILE, $body);
            curl_setopt($handle, CURLOPT_INFILESIZE, fstat($body)['size']);
        } elseif (is_string($body)) {
            curl_setopt($handle, CURLOPT_POSTFIELDS, $body);
        }
        $output = null;
        $receivedHeaders = [];
        if ($responseHeaders) {
            curl_setopt($handle, CURLOPT_HEADERFUNCTION, static function ($handle, string $line) use (&$receivedHeaders): int {
                if (str_contains($line, ':')) {
                    [$key, $value] = explode(':', $line, 2);
                    $receivedHeaders[strtolower(trim($key))] = trim($value);
                }
                return strlen($line);
            });
        }
        if ($download) {
            $output = tmpfile();
            if (!$output) {
                throw new HttpError(503, 'storage', 'Не удалось создать временный файл.');
            }
            $bytes = 0;
            $full = false;
            $free = disk_free_space(sys_get_temp_dir());
            $budget = $free === false ? 0 : max(0, (int)($free*.8));
            curl_setopt($handle, CURLOPT_WRITEFUNCTION, static function ($handle, string $chunk) use ($output, &$bytes, &$full, $budget): int {
                $bytes += strlen($chunk);
                if ($bytes > $budget) { $full = true; return 0; }
                $written = fwrite($output, $chunk);
                if ($written !== strlen($chunk)) $full = true;
                return (int)$written;
            });
        }
        $result = curl_exec($handle);
        $code = curl_getinfo($handle, CURLINFO_RESPONSE_CODE);
        curl_close($handle);
        if ($responseHeaders && $code === 308 && $result !== false) return ['status'=>308,'data'=>[],'headers'=>$receivedHeaders];
        if ($result === false || $code < 200 || $code >= 300) {
            if (is_resource($output)) {
                fclose($output);
            }
            if ($full ?? false) throw new HttpError(507,'storage','Недостаточно места для загрузки файла Google Диска.');
            $status = match ($code) {401 => 401, 404 => 404, 410 => 410, 409, 412 => 409, 429 => 429, default => 502};
            throw new HttpError($status, 'google_request', 'Google Диск отклонил запрос' . ($code ? ' (' . $code . ')' : '') . '.');
        }
        if ($download) {
            return $output;
        }
        $data = $result === '' ? [] : json_decode($result, true, 128, JSON_THROW_ON_ERROR);
        return $responseHeaders ? ['status'=>$code,'data' => $data, 'headers' => $receivedHeaders] : $data;
    }
}
