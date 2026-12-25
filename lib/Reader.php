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
        $logouts = $xp->query('//a[contains(@href,"logout")]/@href');
        foreach ($logouts as $link) {
            if (Transport::isOpacAction($link->value, '/users/logout')) {
                return $xp;
            }
        }
        throw Transport::unexpected();
    }

    public static function date(string $value): ?DateTimeImmutable
    {
        $value = trim($value);
        $time = '(?:[ T](?:[01]?\d|2[0-3]):[0-5]\d(?::[0-5]\d)?)?';
        if (preg_match('/^(\d{4})-(\d{2})-(\d{2})' . $time . '$/D', $value, $match)) {
            [, $year, $month, $day] = $match;
        } elseif (preg_match('/^(\d{1,2})\.(\d{1,2})\.(\d{4})' . $time . '$/D', $value, $match)) {
            [, $day, $month, $year] = $match;
        } else {
            return null;
        }
        if (!checkdate((int)$month, (int)$day, (int)$year)) return null;
        return DateTimeImmutable::createFromFormat('!j.n.Y', "$day.$month.$year", new DateTimeZone('Europe/Moscow')) ?: null;
    }

    private static function label(string $text): string
    {
        return mb_strtolower(trim(preg_replace('/[\s\x{00a0}]+/u', ' ', $text), " \t.:"));
    }

    private static function column(string $label): string
    {
        $label = self::label($label);
        return match ($label) {
            'название', 'название книги', 'наименование' => 'заглавие',
            'год издания' => 'год',
            'выдано', 'выдана', 'дата получения' => 'дата выдачи',
            'возвращено', 'возвращена', 'дата сдачи' => 'дата возврата',
            'вернуть до', 'сдать до' => 'срок возврата',
            'бронь кончается', 'бронь до' => 'срок бронирования',
            'состояние', 'статус заказа' => 'статус',
            'номер выдачи' => '№ выдачи',
            'номер заказа' => '№ заказа',
            'номер экземпляра' => '№ экземпляра',
            'инв. номер', 'инвентарный №' => 'инвентарный номер',
            'штрихкод', 'штрих-код экземпляра', 'штрихкод экземпляра' => 'штрих-код',
            default => $label,
        };
    }

    // These are opaque, domain-separated equality keys. Never expose a raw barcode.
    private static function key(array $fields, string $kind, string ...$labels): ?string
    {
        foreach ($labels as $label) {
            $value = $fields[$label] ?? '';
            if (preg_match('~^[\pL\d][\pL\d./_-]{0,79}$~uD', $value)) {
                return substr(Crypto::hash("ntb:$kind:$label:$value"), 0, 32);
            }
        }
        return null;
    }

    private static function section(\DOMXPath $xp, string $kind, DateTimeImmutable $day): array
    {
        [$label, $messages] = self::SECTIONS[$kind];
        $loan = str_ends_with($kind, 'Loan');
        $active = str_starts_with($kind, 'current');
        $unknown = ['state' => 'format', 'items' => []];
        $empty = ['state' => 'empty', 'items' => []];
        $table = null;
        $messages = array_map(self::label(...), $messages);
        foreach ($xp->query('//h2|//h3|//h4|//h5|//caption') as $heading) {
            if (!str_starts_with(self::label(Transport::text($heading)), self::label($label))) continue;
            if ($heading->nodeName === 'caption') {
                $table = $heading->parentNode;
                break;
            }
            // Some pages put the heading in its own wrapper.
            $next = $xp->query('following::*[self::table or self::h2 or self::h3 or self::h4 or self::h5][1]', $heading)->item(0);
            for ($n = $heading; $n && !in_array($n->nodeName, ['body','html'], true); $n = $n->parentNode) {
                for ($node = $n->nextSibling; $node; $node = $node->nextSibling) {
                    if ($node === $next || ($node instanceof \DOMElement && $xp->query('.//table|.//h2|.//h3|.//h4|.//h5', $node)->length)) break 2;
                    if (in_array(self::label(rtrim(Transport::text($node), '!')), $messages, true)) return $empty;
                }
            }
            if ($next?->nodeName === 'table') $table = $next;
            break;
        }
        if (!$table) return $unknown;
        $rows = $xp->query('./tr|./thead/tr|./tbody/tr', $table);
        $names = $items = [];
        $skipped = $invalidDates = 0;
        foreach ($rows as $row) {
            $cells = $xp->query('./th|./td', $row);
            if (!$cells->length) continue;
            if ($cells->length === 1 && in_array(self::label(rtrim(Transport::text($cells[0]), '!')), $messages, true)) {
                if (!$items && !$skipped && $row->isSameNode($rows[$rows->length-1])) return $empty;
                return $unknown;
            }
            if (!$names || ($xp->query('./th', $row)->length && !$xp->query('./td', $row)->length)) {
                $headers = [];
                foreach ($cells as $i => $cell) {
                    $name = self::column(Transport::text($cell, 100));
                    $headers[] = in_array($name, ['', '№', 'действия'], true) ? "#$i" : $name;
                }
                $signature = $loan ? ['дата выдачи', $active ? 'срок возврата' : 'дата возврата']
                    : ['статус','место получения','дата заказа','дата бронирования','дата выдачи','дата возврата','срок бронирования'];
                if (!in_array('заглавие', $headers, true) || !array_intersect($headers, $signature)
                    || count($headers) !== count(array_unique($headers))) {
                    if ($names) {
                        $skipped++;
                        continue;
                    }
                    return $unknown;
                }
                $names = $headers;
                continue;
            }
            if ($cells->length !== count($names)) {
                if (!$xp->query('.//a[contains(@href,"/user_card/history")]', $row)->length) $skipped++;
                continue;
            }
            $v = [];
            foreach ($cells as $index => $cell) $v[$names[$index]] = Transport::text($cell, 1000);
            if ($v['заглавие'] === '') {
                $skipped++;
                continue;
            }
            $id = null;
            foreach ($xp->query('.//a/@href', $cells[array_search('заглавие', $names, true)]) as $href) {
                if (preg_match('~/notices/index/(?:Source:default/)?IdNotice:([1-9]\d{0,11})(?:/Source:default)?/?(?:[&#].*)?$~iD',
                    rawurldecode($href->value), $m)) {
                    $id = $m[1];
                    break;
                }
            }
            $dates = [];
            foreach ($v as $label => $text) {
                if ($text !== '' && preg_match('/^(дата|срок)\s/u', $label)) $dates[$label] = $text;
            }
            $parse = static function (string $field) use ($v, &$invalidDates) {
                $text = $v[$field] ?? '';
                if (in_array($text, ['', '-', '—', '–'], true)) return null;
                $date = self::date($text);
                if (!$date) $invalidDates++;
                return $date;
            };
            $badBefore = $invalidDates;
            $issued = $loan ? $parse('дата выдачи') : null;
            $due = $loan && $active ? $parse('срок возврата') : null;
            $returned = $loan ? $parse('дата возврата') : null;
            $ordered = $loan ? null : $parse(isset($dates['дата заказа']) ? 'дата заказа' : 'дата бронирования');
            $reservedUntil = $loan ? null : $parse('срок бронирования');
            $extended = $loan ? $parse('дата продления') : null;
            $order = self::key($v, 'order', '№ заказа','№ бронирования','id заказа');
            $entry = [
                'kind' => $kind, 'source' => 'default', 'id' => $id,
                'title' => $v['заглавие'], 'author' => $v['автор'] ?? '', 'year' => $v['год'] ?? '',
                'issuedAt' => $issued?->format('Y-m-d'), 'returnedAt' => $returned?->format('Y-m-d'),
                'dueAt' => $due?->format('Y-m-d'), 'dates' => $dates,
                'issued' => $issued?->format('d.m.Y') ?? '', 'returned' => $returned?->format('d.m.Y') ?? '',
                'due' => $due?->format('d.m.Y'), 'days' => $due ? (int)$day->diff($due)->format('%r%a') : null,
                'place' => $v['место возврата'] ?? $v['место получения'] ?? $v['филиал'] ?? '',
                'status' => $v['статус'] ?? '', 'type' => $v['тип'] ?? '',
            ];
            $entry += array_filter([
                'invalidDate' => $invalidDates !== $badBefore,
                'copyKey' => self::key($v, 'copy', 'штрих-код','инвентарный номер','№ экземпляра','id экземпляра'),
                'loanKey' => $loan ? self::key($v, 'loan','№ выдачи','id выдачи') : null,
                $loan ? 'orderRef' : 'orderKey' => $order,
                'eventKey' => self::key($v, 'event','№ операции','id операции'),
                'orderedAt' => $ordered?->format('Y-m-d'),
                'reservedUntil' => $reservedUntil?->format('Y-m-d'),
                'renewedAt' => $extended?->format('Y-m-d'),
                'renewed' => $extended || preg_match('/^[1-9]\d*$/D', $v['продлений'] ?? $v['количество продлений'] ?? ''),
                'issuedInstant' => $issued && preg_match('/[ T](\d\d:\d\d:\d\d)$/D', $v['дата выдачи'], $m)
                    ? $issued->format('Y-m-d') . 'T' . $m[1] . '+03:00' : null,
            ]);
            $items[] = $entry;
        }
        if (!$items) return $unknown;
        return ['state' => $skipped ? 'partial' : 'ok', 'items' => $items,
            'skipped' => $skipped, 'invalidDates' => $invalidDates];
    }

    private static function historyLinks(\DOMXPath $xp): array
    {
        $links = [];
        $unsupported = false;
        foreach ($xp->query('//a[@href]') as $link) {
            $href = $link->getAttribute('href');
            if (str_starts_with($href, '?url=')) $href = '/OpacUnicode/index.php' . $href;
            if (!preg_match('~^(?:(?:https?:)?//opac\.mpei\.ru)?/OpacUnicode/index\.php\?url=/user_card/history(.*)$~iD', $href, $match)) continue;
            $suffix = $match[1];
            if ($suffix === '' || $suffix === '/' || str_starts_with($suffix, '#')) continue;
            try {
                Transport::historyPath($suffix);
                $links[$suffix] = true;
            } catch (ApiError) {
                $unsupported = true;
            }
        }
        return ['pages' => array_keys($links), 'unsupportedPage' => $unsupported];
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
        // Do not infer the absence of an order from a paginated, incomplete current card.
        if ($xp->query('//a[contains(@href,"/user_card/page:") or contains(@href,"/user_card&page=")]')->length) {
            foreach ($sections as &$part) if ($part['state'] !== 'format') $part['state'] = 'partial';
            unset($part);
        }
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
        return self::response($sections, $today) + self::historyLinks($xp);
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
