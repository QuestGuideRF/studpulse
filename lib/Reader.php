<?php
declare(strict_types=1);

namespace StudPulse\Ntb;

use DateTimeImmutable;
use DateTimeZone;
use StudPulse\Http\ApiError;

final class Reader
{
    public static function ticket(#[\SensitiveParameter] mixed $input): string
    {
        if (!is_string($input) || !preg_match('~^(\d{1,40})(?:/\d{1,12})?$~D', trim($input), $m)) {
            throw new ApiError(422, 'NTB_TICKET', 'Укажите цифры номера билета. Допустима часть после косой черты.');
        }
        return $m[1];
    }

    private static function page(#[\SensitiveParameter] string $body): \DOMXPath
    {
        $xp = Transport::html($body);
        if (!$xp->query('//a[contains(@href,"/users/logout")]')->length
            || $xp->query('//input[@name="data[User][MotPasse]"]')->length) {
            throw Transport::expired();
        }
        return $xp;
    }

    public static function date(string $value): ?DateTimeImmutable
    {
        $d = DateTimeImmutable::createFromFormat('!d.m.Y', $value, new DateTimeZone('Europe/Moscow'));
        return $d && $d->format('d.m.Y') === $value ? $d : null;
    }

    /** Unknown markup is never interpreted as an empty account or an actionable deadline. */
    private static function section(\DOMXPath $xp, string $title, string $empty, string $kind, DateTimeImmutable $day): ?array
    {
        $header = $xp->query('//h4[starts-with(normalize-space(.),"' . $title . '")]')->item(0);
        if (!$header) {
            return null;
        }
        $table = null;
        for ($node = $header->nextSibling; $node; $node = $node->nextSibling) {
            if (in_array($node->nodeName, ['h3','h4'], true)) {
                break;
            }
            if ($empty && str_contains(Transport::text($node), $empty)) {
                return [];
            }
            if (!$node instanceof \DOMElement) {
                continue;
            }
            $table = $node->tagName === 'table' ? $node : $xp->query('.//table', $node)->item(0);
            if ($table) {
                break;
            }
        }
        if (!$table) {
            return null;
        }
        $names = [];
        foreach ($xp->query('.//tr[1]/th', $table) as $cell) {
            $names[] = mb_strtolower(Transport::text($cell));
        }
        $index = array_search('заглавие', $names, true);
        if ($index === false) {
            return null;
        }
        $result = [];
        foreach ($xp->query('.//tr[td]', $table) as $row) {
            $cells = $xp->query('./td', $row);
            if (count($cells) !== count($names)) {
                return null;
            }
            $values = [];
            foreach ($cells as $n=>$cell) {
                $values[$names[$n]] = Transport::text($cell);
            }
            $href = $xp->query('.//a/@href', $cells[$index])->item(0)?->nodeValue ?? '';
            preg_match('~/notices/index/(?:Source:default/)?IdNotice:([1-9]\d{0,11})(?:/Source:default)?/?$~iD', $href, $match);
            $title = $values['заглавие'];
            if ($title === '') {
                return null;
            }
            $due = $kind === 'loans' ? self::date($values['срок возврата'] ?? '') : null;
            $returned = $kind === 'history' ? self::date($values['дата возврата'] ?? '') : null;
            $result[] = [
                'id'=>$match[1] ?? null, 'title'=>$title, 'author'=>$values['автор'] ?? '',
                'year'=>$values['год'] ?? '', 'issued'=>$values['дата выдачи'] ?? '',
                'returned'=>$returned?->format('d.m.Y') ?? '',
                'due'=>$due?->format('d.m.Y'), 'days'=>$due ? (int)$day->diff($due)->format('%r%a') : null,
                'place'=>$values['место возврата'] ?? $values['место получения'] ?? '',
                'status'=>$values['статус'] ?? '', 'type'=>$values['тип'] ?? '',
            ];
        }
        return $result;
    }

    public static function current(#[\SensitiveParameter] string $body, #[\SensitiveParameter] string $ticketHash, ?DateTimeImmutable $today = null): array
    {
        $xp = self::page($body);
        $text = Transport::text($xp->query('//body')->item(0), 12000);
        if (!preg_match('~Читательский билет\s*№\s*:\s*(\d{1,40})(?:/\d+)?(?!\d)~u', $text, $match)
            || !hash_equals($ticketHash, \StudPulse\Security\Crypto::hash('ntb:' . $match[1]))) {
            throw Transport::expired();
        }
        $today ??= new DateTimeImmutable('today', new DateTimeZone('Europe/Moscow'));
        $loans = self::section($xp, 'Текущие выдачи', 'Нет выданных документов', 'loans', $today);
        $orders = self::section($xp, 'Забронированные документы', 'Нет забронированных документов', 'orders', $today);
        if ($loans === null && $orders === null) {
            throw Transport::unexpected();
        }
        $debt = preg_match('/Задолженность\s*:\s*(\d+(?:[.,]\d{1,2})?\s*руб\.?)/ui', $text, $m) ? $m[1] : null;
        return compact('loans','orders','debt');
    }

    public static function history(#[\SensitiveParameter] string $body): array
    {
        $xp = self::page($body);
        $today = new DateTimeImmutable('today', new DateTimeZone('Europe/Moscow'));
        return [
            'loans'=>self::section($xp, 'Ранее взятые книги', '', 'history', $today),
            'orders'=>self::section($xp, 'История бронирований', '', 'history', $today),
        ];
    }
}
