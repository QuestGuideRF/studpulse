<?php
declare(strict_types=1);

namespace StudPulse\Ntb;

use StudPulse\Http\ApiError;

/** A client is confined to one operation and never shares an OPAC cookie with another client. */
final class Transport
{
    public const OPAC = 'https://opac.mpei.ru/OpacUnicode/index.php?url=';
    public const NTB = 'https://ntb.mpei.ru/';
    private const LIMIT = 4194304;
    private const AGENT = 'StudPulse/1.0 (library catalog; +https://studpulse.ru)';
    private ?\CurlHandle $curl = null;
    private ?string $host = null;

    public function __construct(#[\SensitiveParameter] private ?string $session = null) {}

    public function session(): ?string
    {
        return $this->session;
    }

    public static function deadline(int $seconds): int
    {
        return hrtime(true) + $seconds * 1_000_000_000;
    }

    public function read(
        string $operation,
        string $id = '',
        #[\SensitiveParameter] array $form = [],
        int $timeout = 12,
        ?int $deadline = null,
    ): string {
        if (in_array($operation, ['book', 'copies', 'reservationForm', 'reservationSubmit'], true)) {
            Catalog::id($id);
        }
        if ($operation === 'reservationSubmit' && !$form) {
            throw new \LogicException('Reservation submission requires a form');
        }
        $url = match ($operation) {
            'search' => self::OPAC . '/SearchForms/simpleSearch',
            'book' => self::OPAC . "/notices/index/IdNotice:$id/Source:default",
            'copies' => self::OPAC . "/notices/getExemplaires/$id/default&IdNotice=$id&Source=default",
            'login' => self::OPAC . '/users/login',
            'reader' => self::OPAC . '/user_card',
            'history' => self::OPAC . self::historyPath($id),
            'reservationForm' => self::OPAC . "/books/reserve/IdNotice:$id/Source:default",
            'reservationSubmit' => self::OPAC . "/books/do_reservation/$id/default",
            'departments' => self::NTB . 'about/structure/',
            'hours' => self::NTB,
            default => throw new \LogicException('Unknown NTB request'),
        };
        $source = str_starts_with($url, self::OPAC) ? 'opac' : 'ntb';
        return SourceGate::run($source, function (SourceGate $gate) use ($operation, $url, $id, $form, $timeout, $deadline, $source): string {
            $milliseconds = $timeout * 1000;
            if ($deadline !== null) {
                $milliseconds = min($milliseconds, (int)floor(($deadline - hrtime(true)) / 1e6));
            }
            if ($milliseconds <= 0) {
                throw self::timeout();
            }
            return $this->request($gate, $url, $operation, $id, $form, $milliseconds, $source);
        });
    }

    private function handle(string $url, string $source): \CurlHandle
    {
        if ($this->curl === null || $this->host !== $source) {
            $this->host = $source;
            $this->curl = curl_init();
        } else {
            // Keep the connection pool for this client, with fresh headers and callbacks for every request.
            curl_reset($this->curl);
        }
        curl_setopt($this->curl, CURLOPT_URL, $url);
        return $this->curl;
    }

    private function request(
        SourceGate $gate,
        string $url,
        string $operation,
        string $id,
        #[\SensitiveParameter] array $form,
        int $milliseconds,
        string $source,
    ): string {
        $reservation = in_array($operation, ['reservationForm', 'reservationSubmit'], true);
        $personal = $reservation || in_array($operation, ['login', 'reader', 'history'], true);
        $submit = $operation === 'reservationSubmit';
        $xml = $operation === 'search';
        $headers = ['Accept: ' . ($xml ? 'text/xml, application/xml' : 'text/html')];
        if ($xml || $operation === 'copies' || $submit) {
            $headers[] = 'X-Requested-With: XMLHttpRequest';
        }
        if ($operation === 'copies') {
            $headers[] = 'X-Update: notice_exemp_tab';
        }
        $body = $type = $retry = $location = '';
        $receivedCookie = false;
        $nextCookie = null;
        $tooLarge = false;
        $curl = $this->handle($url, $source);
        curl_setopt_array($curl, [
            CURLOPT_USERAGENT => self::AGENT,
            CURLOPT_PROTOCOLS => CURLPROTO_HTTPS,
            CURLOPT_FOLLOWLOCATION => false,
            CURLOPT_SSL_VERIFYPEER => true,
            CURLOPT_SSL_VERIFYHOST => 2,
            CURLOPT_CONNECTTIMEOUT_MS => min(6000, $milliseconds),
            CURLOPT_TIMEOUT_MS => $milliseconds,
            CURLOPT_ENCODING => '',
            CURLOPT_MAXFILESIZE => self::LIMIT,
            CURLOPT_HEADERFUNCTION => static function ($curl, string $line) use (
                &$type, &$retry, &$location, $personal, &$receivedCookie, &$nextCookie
            ): int {
                if (str_starts_with($line, 'HTTP/')) {
                    $type = $retry = $location = '';
                    $receivedCookie = false;
                    $nextCookie = null;
                }
                [$name, $value] = array_pad(explode(':', $line, 2), 2, '');
                $value = trim($value);
                switch (strtolower($name)) {
                    case 'content-type':
                        $type = strtolower(trim(explode(';', $value)[0]));
                        break;
                    case 'location':
                        $location = $value;
                        break;
                    case 'retry-after':
                        $retry = $value;
                        break;
                    case 'set-cookie':
                        if ($personal && str_starts_with($value, 'CAKEPHP=')) {
                            $receivedCookie = true;
                            $nextCookie = self::parseCookie($value);
                        }
                        break;
                }
                return strlen($line);
            },
            CURLOPT_WRITEFUNCTION => static function ($curl, string $chunk) use (&$body, &$tooLarge): int {
                if (strlen($body) + strlen($chunk) > self::LIMIT) {
                    $tooLarge = true;
                    return 0;
                }
                $body .= $chunk;
                return strlen($chunk);
            },
        ]);
        if ($reservation && !$this->session) throw self::expired();
        if ($submit) {
            $headers[] = 'X-Update: result' . $id;
            $headers[] = 'Origin: https://opac.mpei.ru';
            $headers[] = 'Referer: ' . self::OPAC . "/books/reserve/IdNotice:$id/Source:default";
            curl_setopt($curl, CURLOPT_FRESH_CONNECT, true);
            curl_setopt($curl, CURLOPT_HTTP_VERSION, CURL_HTTP_VERSION_1_1);
        }
        if ($personal && $this->session !== null) {
            if (!self::validCookie($this->session)) {
                throw self::expired();
            }
            curl_setopt($curl, CURLOPT_COOKIE, 'CAKEPHP=' . $this->session);
        }
        if ($form) {
            if (!$xml && $operation !== 'login' && !$submit) {
                throw new \LogicException('Unsupported NTB form');
            }
            $headers[] = 'Content-Type: application/x-www-form-urlencoded';
            curl_setopt($curl, CURLOPT_POSTFIELDS, http_build_query($form, '', '&'));
        }
        curl_setopt($curl, CURLOPT_HTTPHEADER, $headers);
        $ok = curl_exec($curl);
        $info = curl_getinfo($curl);
        $code = $info['http_code'];
        $errno = curl_errno($curl);
        Metrics::duration('upstream', $info['total_time'] * 1000);
        Metrics::record('upstream', [
            'operation' => $operation, 'code' => $code, 'errno' => $errno,
            'connectMs' => round($info['connect_time'] * 1000, 1),
            'tlsMs' => round(curl_getinfo($curl, CURLINFO_APPCONNECT_TIME) * 1000, 1),
            'firstByteMs' => round($info['starttransfer_time'] * 1000, 1),
            'totalMs' => round($info['total_time'] * 1000, 1), 'bytes' => strlen($body),
        ]);

        if ($tooLarge || $errno === CURLE_FILESIZE_EXCEEDED) {
            throw new ApiError(422, 'NTB_SIZE', 'Слишком большой ответ. Уточните запрос.');
        }
        if ($code === 429 || ($code === 503 && $retry !== '')) {
            $seconds = min(2147483647, ApiError::retryAfter($retry)['retryAfter'] ?? 60);
            $gate->pause($seconds);
            throw $gate->busy($seconds);
        }
        if ($errno === CURLE_OPERATION_TIMEDOUT) {
            throw self::timeout();
        }
        if ($code >= 300 && $code < 400) {
            if ($ok && in_array($code, [302, 303], true) && $operation === 'login' && $form) {
                if ($receivedCookie) {
                    $this->session = $nextCookie;
                }
                return '';
            }
            if ($submit && $ok && in_array($code, [302, 303], true)
                && self::isOpacAction($location, '/user_card')) {
                if ($receivedCookie) $this->session = $nextCookie;
                return ''; // The redirect is not proof of success. Re-read the card.
            }
            if ($personal && self::isOpacAction($location, '/users/login')) {
                throw self::expired();
            }
            throw self::unexpected();
        }
        if ($personal && $code === 401) {
            throw self::expired();
        }
        if ($personal && $code === 403) {
            throw new ApiError(503, 'NTB_OPAC_ACCESS', 'Каталог МЭИ временно ограничил доступ.');
        }
        if (!$ok || $code !== 200) {
            throw new ApiError(503, 'NTB_UNAVAILABLE', 'Сервис МЭИ не ответил. Попробуйте позже или откройте официальный сайт.');
        }
        if (!in_array($type, $xml ? ['text/xml', 'application/xml'] : ['text/html'], true)
            || $body === '' || !mb_check_encoding($body, 'UTF-8')) {
            throw self::unexpected();
        }
        if ($receivedCookie) {
            if ($nextCookie === null && ($reservation || in_array($operation, ['reader', 'history'], true))) {
                throw self::expired();
            }
            $this->session = $nextCookie;
        }
        return $body;
    }

    private static function parseCookie(#[\SensitiveParameter] string $header): ?string
    {
        $value = explode(';', substr($header, strlen('CAKEPHP=')), 2)[0];
        if (!self::validCookie($value) || preg_match('/;\s*max-age\s*=\s*(?:0|-\d+)(?:\s*;|\s*$)/iD', $header)) {
            return null;
        }
        if (!preg_match('/;\s*max-age\s*=/i', $header)
            && preg_match('/;\s*expires\s*=\s*([^;]+)/i', $header, $match)) {
            $expires = strtotime($match[1]);
            if ($expires !== false && $expires <= time()) {
                return null;
            }
        }
        return $value;
    }

    public static function isOpacAction(string $location, string $action): bool
    {
        if (!preg_match('~^(?:(?:https?:)?//opac\.mpei\.ru)?/OpacUnicode/index\.php\?url=([^&#?\s]+)$~iD', $location, $match)) {
            return false;
        }
        $path = rawurldecode($match[1]);
        return $path === $action || $path === $action . '/';
    }

    public static function historyPath(string $suffix): string
    {
        if ($suffix !== '' && !preg_match('~^(?:/page:|&page=)[1-9]\d{0,4}$~D', $suffix)) {
            throw self::unexpected();
        }
        return '/user_card/history' . $suffix;
    }

    public static function validCookie(#[\SensitiveParameter] string $value): bool
    {
        return preg_match('/^[a-zA-Z0-9,-]{16,128}$/D', $value) === 1;
    }

    public static function expired(): ApiError
    {
        return new ApiError(403, 'NTB_LOGIN', 'Подключите читательский билет заново.');
    }

    private static function timeout(): ApiError
    {
        return new ApiError(503, 'NTB_TIMEOUT', 'Каталог МЭИ отвечает слишком долго. Попробуйте позже.');
    }

    public static function unexpected(): ApiError
    {
        return new ApiError(502, 'NTB_FORMAT', 'Не удалось распознать ответ МЭИ. Проверьте данные на официальном сайте.');
    }

    public static function html(#[\SensitiveParameter] string $body): \DOMXPath
    {
        if (trim($body) === '') {
            throw self::unexpected();
        }
        $dom = new \DOMDocument('1.0', 'UTF-8');
        if (!$dom->loadHTML('<?xml encoding="UTF-8">' . $body, LIBXML_NONET | LIBXML_NOERROR | LIBXML_NOWARNING)) {
            throw self::unexpected();
        }
        return new \DOMXPath($dom);
    }

    public static function text(?\DOMNode $node, int $max = 500): string
    {
        return mb_substr(trim(preg_replace('/\s+/u', ' ', $node?->textContent ?? '') ?? ''), 0, $max);
    }
}
