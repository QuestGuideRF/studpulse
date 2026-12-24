<?php
declare(strict_types=1);

namespace StudPulse\Ntb;

use DateTimeImmutable;
use DateTimeZone;
use StudPulse\Http\ApiError;
use StudPulse\Security\Crypto;

final class Reader
{
    private const SECTIONS = [
        'currentLoan' => ['Текущие выдачи', ['Нет выданных документов']],
        'currentOrder' => ['Забронированные документы', ['Нет забронированных документов']],
        'pastLoan' => ['Ранее взятые книги', ['Нет ранее взятых книг']],
        'pastOrder' => ['История бронирований', ['История бронирований пуста', 'Нет бронирований']],
    ];

    public static function ticket(#[\SensitiveParameter] mixed $input): string
    {
        if (!is_string($input) || !preg_match('~^(\d{1,40})(?:/\d{1,12})?$~D', trim($input), $match)
            || trim($match[1], '0') === '') {
            throw new ApiError(422, 'NTB_TICKET', 'Укажите цифры номера билета. Допустима часть после косой черты.');
        }
        return $match[1];
    }

    private static function page(#[\SensitiveParameter] string $body): \DOMXPath
    {
        $xp = Transport::html($body);
        if ($xp->query('//form[.//input[@name="data[User][MotPasse]"] and .//input[@name="data[User][CodbarU]"]]')->length) {
            throw Transport::expired();
        }
        $logouts = $xp->query('//a[contains(@href,"/users/logout")]/@href');
        foreach ($logouts as $link) {
            if (in_array($link->value, ['/OpacUnicode/index.php?url=/users/logout', Transport::OPAC . '/users/logout'], true)) {
                return $xp;
            }
        }
        throw Transport::unexpected();
    }

    public static function date(string $value): ?DateTimeImmutable
    {
        $date = DateTimeImmutable::createFromFormat('!d.m.Y', $value, new DateTimeZone('Europe/Moscow'));
        return $date && $date->format('d.m.Y') === $value ? $date : null;
    }

    private static function section(\DOMXPath $xp, string $kind, DateTimeImmutable $day): array
    {
        [$label, $messages] = self::SECTIONS[$kind];
        $header = $xp->query('//h4[starts-with(normalize-space(.),"' . $label . '")]')->item(0);
        $unknown = ['state' => 'format', 'items' => []];
        if (!$header) {
            return $unknown;
        }

        $table = null;
        for ($node = $header->nextSibling; $node; $node = $node->nextSibling) {
            if (in_array($node->nodeName, ['h2', 'h3', 'h4'], true)) {
                break;
            }
            if (in_array(rtrim(Transport::text($node), '.! '), $messages, true)) {
                return ['state' => 'empty', 'items' => []];
            }
            if ($node instanceof \DOMElement) {
                $table = $node->tagName === 'table' ? $node : $xp->query('.//table', $node)->item(0);
                if ($table) {
                    break;
                }
            }
        }
        if (!$table) {
            return $unknown;
        }

        $names = [];
        foreach ($xp->query('.//tr[1]/th', $table) as $cell) {
            $names[] = mb_strtolower(Transport::text($cell, 100));
        }
        $titleIndex = array_search('заглавие', $names, true);
        $signature = match ($kind) {
            'currentLoan' => ['дата выдачи', 'срок возврата'],
            'pastLoan' => ['дата выдачи', 'дата возврата'],
            'currentOrder', 'pastOrder' => ['статус', 'место получения', 'дата заказа', 'дата бронирования',
                'дата выдачи', 'дата возврата', 'срок бронирования'],
        };
        if ($titleIndex === false || !array_intersect($names, $signature) || count(array_unique($names)) !== count($names)) {
            return $unknown;
        }

        $items = [];
        $skipped = 0;
        $invalidDate = false;
        foreach ($xp->query('.//tr[td]', $table) as $row) {
            $cells = $xp->query('./td', $row);
            if (count($cells) !== count($names)) {
                if (count($cells) === 1 && in_array(rtrim(Transport::text($cells[0]), '.! '), $messages, true)) {
                    return !$items && $skipped === 0 && $xp->query('.//tr[td]', $table)->length === 1
                        ? ['state' => 'empty', 'items' => []] : $unknown;
                }
                $skipped++;
                continue;
            }

            $values = [];
            foreach ($cells as $index => $cell) {
                $values[$names[$index]] = Transport::text($cell, 1000);
            }
            if ($values['заглавие'] === '') {
                $skipped++;
                continue;
            }

            $href = $xp->query('.//a/@href', $cells[$titleIndex])->item(0)?->nodeValue ?? '';
            preg_match('~/notices/index/(?:Source:default/)?IdNotice:([1-9]\d{0,11})(?:/Source:default)?/?$~iD', $href, $match);
            $loan = in_array($kind, ['pastLoan', 'currentLoan'], true);
            $issued = $loan ? self::date($values['дата выдачи'] ?? '') : null;
            $due = $kind === 'currentLoan' ? self::date($values['срок возврата'] ?? '') : null;
            $returned = $kind === 'pastLoan' ? self::date($values['дата возврата'] ?? '') : null;
            if ($loan && ((!$issued && !empty($values['дата выдачи']))
                || ($kind === 'currentLoan' && !$due && !empty($values['срок возврата']))
                || ($kind === 'pastLoan' && !$returned && !empty($values['дата возврата'])))) {
                $invalidDate = true;
            }
            $dates = [];
            foreach ($values as $label => $value) {
                if ($value !== '' && preg_match('/^(дата|срок)\s/u', $label)) {
                    $dates[$label] = $value;
                }
            }
            $items[] = [
                'kind' => $kind, 'source' => 'default', 'id' => $match[1] ?? null,
                'title' => $values['заглавие'], 'author' => $values['автор'] ?? '', 'year' => $values['год'] ?? '',
                'issuedAt' => $issued?->format('Y-m-d'), 'returnedAt' => $returned?->format('Y-m-d'),
                'dueAt' => $due?->format('Y-m-d'), 'dates' => $dates,
                'issued' => $issued?->format('d.m.Y') ?? '', 'returned' => $returned?->format('d.m.Y') ?? '',
                'due' => $due?->format('d.m.Y'), 'days' => $due ? (int)$day->diff($due)->format('%r%a') : null,
                'place' => $values['место возврата'] ?? $values['место получения'] ?? '',
                'status' => $values['статус'] ?? '', 'type' => $values['тип'] ?? '',
            ];
        }
        if (!$items) {
            return $unknown;
        }
        return ['state' => $skipped || $invalidDate ? 'partial' : 'ok', 'items' => $items, 'skipped' => $skipped];
    }

    public static function normalizedName(string $name): string
    {
        $name = trim(preg_replace('/\s+/u', ' ', $name) ?? '');
        return strtr(mb_strtolower($name), ['ё' => 'е', '‐' => '-', '‑' => '-']);
    }

    private static function identity(\DOMXPath $xp): ?array
    {
        $readers = $xp->query('//div[contains(concat(" ", normalize-space(@class), " "), " user ")]');
        if (!$readers->length) {
            return null;
        }
        if ($readers->length !== 1) {
            throw Transport::unexpected();
        }
        $text = Transport::text($readers->item(0), 12000);
        if (!preg_match('~Читатель\s*:\s*(.*?)\s*Читательский билет\s*№\s*:\s*(\d{1,40})(?:/\d+)?(?!\d)~u', $text, $match)) {
            throw Transport::unexpected();
        }
        return ['name' => self::normalizedName($match[1]), 'barcode' => $match[2]];
    }

    public static function verifiedCard(
        #[\SensitiveParameter] string $body,
        #[\SensitiveParameter] string $enteredBarcode,
        #[\SensitiveParameter] string $expectedName,
    ): array {
        $xp = self::page($body);
        $identity = self::identity($xp) ?? throw Transport::unexpected();
        if (ltrim($identity['barcode'], '0') !== ltrim($enteredBarcode, '0')) {
            throw self::mismatch('ticket_number');
        }
        if ($identity['name'] !== self::normalizedName($expectedName)) {
            throw self::mismatch('reader_name');
        }
        return [
            'hash' => Crypto::hash('ntb:' . $identity['barcode']),
            'current' => self::currentSections($xp),
        ];
    }

    private static function mismatch(string $reason): ApiError
    {
        return new ApiError(403, 'NTB_READER_MISMATCH', 'Данные читателя в OPAC не совпадают с подключением.',
            logContext: ['reason' => $reason]);
    }

    private static function checkHash(array $identity, string $hash): void
    {
        if (!hash_equals($hash, Crypto::hash('ntb:' . $identity['barcode']))) {
            throw self::mismatch('ticket_number');
        }
    }

    public static function current(
        #[\SensitiveParameter] string $body,
        #[\SensitiveParameter] string $ticketHash,
        #[\SensitiveParameter] ?string $expectedName = null,
        ?DateTimeImmutable $today = null,
    ): array {
        $xp = self::page($body);
        $identity = self::identity($xp) ?? throw Transport::unexpected();
        self::checkHash($identity, $ticketHash);
        if ($expectedName !== null && $identity['name'] !== self::normalizedName($expectedName)) {
            throw self::mismatch('reader_name');
        }
        return self::currentSections($xp, $today);
    }

    private static function currentSections(\DOMXPath $xp, ?DateTimeImmutable $today = null): array
    {
        $today ??= self::today();
        $sections = [
            'loans' => self::section($xp, 'currentLoan', $today),
            'orders' => self::section($xp, 'currentOrder', $today),
        ];
        $debt = preg_match('/Задолженность\s*:\s*(\d+(?:[.,]\d{1,2})?\s*руб\.?)/ui',
            Transport::text($xp->query('//body')->item(0), 12000), $match) ? $match[1] : null;
        return self::response($sections, $today) + ['debt' => $debt];
    }

    public static function history(
        #[\SensitiveParameter] string $body,
        #[\SensitiveParameter] string $ticketHash,
        bool $verifiedCookie,
        #[\SensitiveParameter] ?string $expectedName = null,
    ): array {
        $xp = self::page($body);
        $identity = self::identity($xp);
        if ($identity) {
            self::checkHash($identity, $ticketHash);
            if ($expectedName !== null && $identity['name'] !== self::normalizedName($expectedName)) {
                throw self::mismatch('reader_name');
            }
        } elseif (!$verifiedCookie) {
            throw Transport::unexpected();
        }
        $today = self::today();
        $sections = [
            'loans' => self::section($xp, 'pastLoan', $today),
            'orders' => self::section($xp, 'pastOrder', $today),
        ];
        if ($sections['loans']['state'] === 'format' && $sections['orders']['state'] === 'format') {
            throw Transport::unexpected();
        }
        return self::response($sections, $today);
    }

    private static function today(): DateTimeImmutable
    {
        return new DateTimeImmutable('today', new DateTimeZone('Europe/Moscow'));
    }

    private static function response(array $sections, DateTimeImmutable $today): array
    {
        return [
            'sections' => $sections,
            'loans' => $sections['loans']['state'] === 'format' ? null : $sections['loans']['items'],
            'orders' => $sections['orders']['state'] === 'format' ? null : $sections['orders']['items'],
            'today' => $today->format('Y-m-d'),
            'observedAt' => gmdate(DATE_ATOM),
        ];
    }
}
