<?php

declare(strict_types=1);

namespace StudPulse\Bars;

use DOMElement;
use DOMXPath;
use StudPulse\Http\ApiError;

/**
 * Разбирает реквизиты QR-отметки посещаемости перед обращением к БАРС.
 */
final class BarsQr
{
    public const PATH = '/bars_web/QR/Presence/Confirm';

    public static function link(#[\SensitiveParameter] string $raw): array
    {
        if (strlen($raw) > 2048 || preg_match('/[\x00-\x20\x7f\\\\]/', $raw)) {
            throw self::invalid();
        }

        $url = parse_url($raw);
        if (
            !$url
            || ($url['scheme'] ?? '') !== 'https'
            || strcasecmp($url['host'] ?? '', 'bars.mpei.ru') !== 0
            || isset($url['user'])
            || isset($url['pass'])
            || isset($url['port'])
            || isset($url['fragment'])
            || strcasecmp($url['path'] ?? '', self::PATH) !== 0
        ) {
            throw self::invalid();
        }

        $pairs = explode('&', $url['query'] ?? '');
        if (count($pairs) !== 2) {
            throw self::invalid();
        }

        $values = [];
        foreach ($pairs as $pair) {
            if (!preg_match('/^(qrid|s)=([^&]+)$/iD', $pair, $match)) {
                throw self::invalid();
            }

            $key = strtolower($match[1]);
            if (isset($values[$key])) {
                throw self::invalid();
            }

            $values[$key] = rawurldecode($match[2]);
        }

        if (
            !preg_match('/^[1-9]\d{0,17}$/D', $values['qrid'] ?? '')
            || !preg_match('~^[A-Za-z0-9._+/=\x7e-]{1,1500}$~D', $values['s'] ?? '')
        ) {
            throw self::invalid();
        }

        return ['id' => $values['qrid'], 'path' => self::PATH . '?' . $url['query']];
    }

    public static function confirmation(string $html, string $id): ?array
    {
        $page = BarsHtml::document($html);
        $auth = BarsHtml::authState($html, $page);
        if (in_array($auth['stage'], ['password', 'two_factor', 'profiles'], true)) {
            throw new ApiError(
                401,
                'BARS_LOGIN_REQUIRED',
                'Подключите сессию БАРС заново и отсканируйте текущий код.'
            );
        }

        $rows = '//body//div[contains(concat(" ",normalize-space(@class)," ")," row ")
            and contains(concat(" ",normalize-space(@class)," ")," mt-2 ")][div[2]]';
        $confirmed = <<<'REGEX'
~^Участие(?: (?:'[^']+'|"[^"]+"|«[^»]+»|‘[^’]+’))? (успешно|уже) подтвержд[её]но(?: \((\d{2}\.\d{2}\.\d{4} \d{2}:\d{2}(?::\d{2})?)\))?[.!]?$~uiD
REGEX;
        foreach ($page->query($rows) as $row) {
            $status = $page->query('./div[2]', $row)->item(0);
            $text = BarsHtml::text($page->query('./span', $status)->item(0) ?? $status);
            if (preg_match('/(?:ссылка.{0,40}не\s*действительна|отсканируйте\s+qr-код\s+повторно)/ui', $text)) {
                throw new ApiError(422, 'BARS_QR_EXPIRED', 'Ссылка БАРС истекла. Отсканируйте текущий QR-код.');
            }
            if (!preg_match($confirmed, $text, $result)) {
                continue;
            }
            $info = BarsHtml::text($page->query('./div[1]', $row)->item(0));
            if (preg_match('/^QR\s+ID\s*[-–—:]\s*(\d{1,18})(?=\s|,|$)/ui', $info, $qr)) {
                $responseId = $qr[1];
            } else {
                $identifier = $page->query(
                    './div[1]/span/span[contains(concat(" ",normalize-space(@class)," ")," fw-bold ")]',
                    $row
                )->item(0);
                $responseId = $identifier ? BarsHtml::text($identifier) : null;
            }
            if ($responseId !== $id) {
                continue;
            }
            $details = self::eventDetails($page);
            if (
                !isset($details['teacher'])
                && preg_match(
                    '/^QR\s+ID\s*[-–—:]\s*\d+,\s*([^,]{1,160}),\s*результаты\s+доступны\s+до\b/ui',
                    $info,
                    $teacher
                )
            ) {
                $details['teacher'] = trim($teacher[1]);
            }
            if (isset($result[2])) {
                $details['registrationDate'] ??= $result[2];
            }
            return ['alreadyConfirmed' => mb_strtolower($result[1]) === 'уже', ...$details];
        }

        return null;
    }

    private static function eventDetails(DOMXPath $page): array
    {
        $labels = [
            'дисциплина' => 'subject',
            'предмет' => 'subject',
            'название дисциплины' => 'subject',
            'мероприятие' => 'event',
            'название мероприятия' => 'event',
            'название qr-кода' => 'event',
            'преподаватель' => 'teacher',
            'фио преподавателя' => 'teacher',
            'дата и время' => 'eventDate',
            'дата и время занятия' => 'eventDate',
            'дата занятия' => 'eventDay',
            'время занятия' => 'eventTime',
            'дата и время регистрации' => 'registrationDate',
            'дата регистрации' => 'registrationDate',
        ];
        $fields = [];
        $nodes = $page->query('//body//dt | //body//th | //body//td | //body//label | //body//strong | //body//b | //body//span | //body//p | //body//div[not(*)]');
        foreach ($nodes as $node) {
            $line = BarsHtml::text($node);
            [$label, $value] = array_pad(explode(':', $line, 2), 2, '');
            $key = $labels[mb_strtolower(trim($label))] ?? null;
            if ($key === null) {
                continue;
            }
            $next = $node->nextElementSibling;
            if (
                !$next
                && in_array($node->tagName, ['strong', 'b', 'span', 'label'], true)
                && $node->parentNode instanceof DOMElement
            ) {
                $container = BarsHtml::text($node->parentNode);
                if (str_starts_with($container, $line)) {
                    $value = trim(mb_substr($container, mb_strlen($line)), " :\r\n\t");
                }
                $next = $node->parentNode->nextElementSibling;
            }
            if (trim($value) === '' && $next instanceof DOMElement) {
                $value = BarsHtml::text($next);
            }
            $value = trim($value);
            if (
                $value !== ''
                && $value !== '—'
                && mb_strlen($value) <= 240
                && (!in_array($key, ['eventDate', 'eventDay', 'eventTime', 'registrationDate'], true) || preg_match('/\b\d{1,2}[:.\/-]\d{2}\b/u', $value))
            ) {
                $fields[$key][$value] = $value;
            }
        }

        $details = [];
        foreach ($fields as $key => $values) {
            if (count($values) === 1) {
                $details[$key] = reset($values);
            }
        }

        if (!isset($details['eventDate']) && (isset($details['eventDay']) || isset($details['eventTime']))) {
            $details['eventDate'] = implode(', ', array_filter([$details['eventDay'] ?? null, $details['eventTime'] ?? null]));
        }
        unset($details['eventDay'], $details['eventTime']);
        return $details;
    }

    private static function invalid(): ApiError
    {
        return new ApiError(422, 'BARS_QR_INVALID', 'Отсканируйте QR-код для регистрации БАРС МЭИ.');
    }
}
