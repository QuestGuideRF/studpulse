<?php
declare(strict_types=1);

namespace StudPulse\Ntb;

use StudPulse\Http\ApiError;

/** One instance per request. No shared cookie file or automatic redirects. */
final class Transport
{
    public const OPAC = 'https://opac.mpei.ru/OpacUnicode/index.php?url=';
    public const NTB = 'https://ntb.mpei.ru/';
    private const LIMIT = 4194304;
    private const AGENT = 'StudPulse/1.0 (library catalog; +https://studpulse.ru)';

    public function __construct(#[\SensitiveParameter] private ?string $session = null) {}

    public function session(): ?string
    {
        return $this->session;
    }

    public function read(string $operation, string $id = '', #[\SensitiveParameter] array $form = [], int $timeout = 12): string
    {
        if (in_array($operation, ['book', 'copies'], true)) {
            Catalog::id($id);
        }
        $url = match ($operation) {
            'search' => self::OPAC . '/SearchForms/simpleSearch',
            'book' => self::OPAC . "/notices/index/IdNotice:$id/Source:default",
            'copies' => self::OPAC . "/notices/getExemplaires/$id/default&IdNotice=$id&Source=default",
            'login' => self::OPAC . '/users/login',
            'reader' => self::OPAC . '/user_card',
            'history' => self::OPAC . '/user_card/history',
            'logout' => self::OPAC . '/users/logout',
            'departments' => self::NTB . 'about/structure/',
            'hours' => self::NTB,
            default => throw new \LogicException('Unknown NTB request'),
        };
        $source = str_starts_with($url, self::OPAC) ? 'opac' : 'ntb';
        return SourceGate::run($source, fn(SourceGate $gate): string => $this->request($gate, $url, $operation, $form, $timeout));
    }

    private function request(SourceGate $gate, string $url, string $operation, #[\SensitiveParameter] array $form, int $timeout): string
    {
        $personal = in_array($operation, ['login','reader','history','logout'], true);
        $xml = $operation === 'search';
        $headers = ['Accept: ' . ($xml ? 'text/xml, application/xml' : 'text/html')];
        if ($xml || $operation === 'copies') {
            $headers[] = 'X-Requested-With: XMLHttpRequest';
        }
        if ($operation === 'copies') {
            $headers[] = 'X-Update: notice_exemp_tab';
        }
        $body = $type = $location = $retry = '';
        $tooLarge = false;
        $curl = curl_init($url);
        curl_setopt_array($curl, [
            CURLOPT_USERAGENT => self::AGENT,
            CURLOPT_PROTOCOLS => CURLPROTO_HTTPS,
            CURLOPT_FOLLOWLOCATION => false,
            CURLOPT_SSL_VERIFYPEER => true,
            CURLOPT_SSL_VERIFYHOST => 2,
            CURLOPT_CONNECTTIMEOUT => min(6, $timeout),
            CURLOPT_TIMEOUT => $timeout,
            CURLOPT_ENCODING => '',
            CURLOPT_MAXFILESIZE => self::LIMIT,
            CURLOPT_HEADERFUNCTION => function ($curl, string $line) use (&$type, &$location, &$retry, $personal): int {
                [$name, $value] = array_pad(explode(':', $line, 2), 2, '');
                $value = trim($value);
                switch (strtolower($name)) {
                    case 'content-type': $type = strtolower(trim(explode(';', $value)[0])); break;
                    case 'location': $location = $value; break;
                    case 'retry-after': $retry = $value; break;
                    case 'set-cookie':
                        if ($personal && preg_match('/^CAKEPHP=([a-zA-Z0-9,-]{0,128})(?:;|$)/D', $value, $m)) {
                            $this->session = strlen($m[1]) >= 16 ? $m[1] : null;
                        }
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
        if ($personal && $this->session !== null) {
            if (!preg_match('/^[a-zA-Z0-9,-]{16,128}$/D', $this->session)) {
                throw self::expired();
            }
            curl_setopt($curl, CURLOPT_COOKIE, 'CAKEPHP=' . $this->session);
        }
        if ($form) {
            if (!$xml && $operation !== 'login') {
                throw new \LogicException('Unsupported NTB form');
            }
            $headers[] = 'Content-Type: application/x-www-form-urlencoded';
            curl_setopt($curl, CURLOPT_POSTFIELDS, http_build_query($form, '', '&'));
        }
        curl_setopt($curl, CURLOPT_HTTPHEADER, $headers);
        $ok = curl_exec($curl);
        $code = curl_getinfo($curl, CURLINFO_RESPONSE_CODE);
        if ($tooLarge || curl_errno($curl) === CURLE_FILESIZE_EXCEEDED) {
            throw new ApiError(422, 'NTB_SIZE', 'Слишком большой ответ. Уточните запрос.');
        }
        if ($code === 429 || ($code === 503 && $retry !== '')) {
            $seconds = min(2147483647, ApiError::retryAfter($retry)['retryAfter'] ?? 60);
            $gate->pause($seconds);
            throw new ApiError(429, 'NTB_BUSY', 'Сервис МЭИ просит подождать.', ['retryAfter'=>$seconds]);
        }
        // A login POST can redirect. Never follow it. Check the fixed HTTPS reader page instead.
        if ($code >= 300 && $code < 400) {
            if ($operation === 'login' && $form && in_array($code, [302,303], true)
                && preg_match('~^(?:https?://opac\.mpei\.ru)?/OpacUnicode/index\.php\?url=(?:/|%2F)user_card/?$~iD', $location)) {
                return '';
            }
            if ($operation === 'logout' && in_array($code, [302,303], true)) {
                return '';
            }
            if ($personal) {
                throw self::expired();
            }
            throw self::unexpected();
        }
        if ($personal && in_array($code, [401,403], true)) {
            throw self::expired();
        }
        if (!$ok || $code !== 200) {
            throw new ApiError(503, 'NTB_UNAVAILABLE', 'Сервис МЭИ не ответил. Попробуйте позже или откройте официальный сайт.');
        }
        if (!in_array($type, $xml ? ['text/xml','application/xml'] : ['text/html'], true)
            || $body === '' || !mb_check_encoding($body, 'UTF-8')) {
            throw self::unexpected();
        }
        return $body;
    }

    public static function expired(): ApiError
    {
        return new ApiError(403, 'NTB_LOGIN', 'Войдите в электронный каталог заново.');
    }

    public static function unexpected(): ApiError
    {
        return new ApiError(502, 'NTB_FORMAT', 'Не удалось распознать ответ МЭИ. Проверьте данные на официальном сайте.');
    }

    public static function html(string $body): \DOMXPath
    {
        if (trim($body) === '') {
            throw self::unexpected();
        }
        $dom = new \DOMDocument();
        if (!$dom->loadHTML('<?xml encoding="UTF-8">' . $body, LIBXML_NONET | LIBXML_NOERROR | LIBXML_NOWARNING)) {
            throw self::unexpected();
        }
        $xp = new \DOMXPath($dom);
        foreach ($xp->query('//script|//style|//noscript|//iframe|//template') as $node) {
            $node->parentNode->removeChild($node);
        }
        return $xp;
    }

    public static function text(?\DOMNode $node, int $max = 500): string
    {
        return mb_substr(trim(preg_replace('/\s+/u', ' ', $node?->textContent ?? '')), 0, $max);
    }
}
