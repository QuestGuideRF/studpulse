<?php
declare(strict_types=1);

namespace StudPulse\Ntb;

use DateTimeImmutable;
use DateTimeZone;

final class Directory
{
    private const UNITS = [443,414,445,444,446,448,452,453,412,2322];
    private const MONTHS = ['января','февраля','марта','апреля','мая','июня','июля','августа','сентября','октября','ноября','декабря'];
    private const TIME = '([01]?\d|2[0-3])[.:-]([0-5]\d)';
    private const PERIOD = self::TIME . '\s*[-–—]\s*' . self::TIME;

    /** Source labels from the copies table. The unit identifies the collection, not the pickup desk. */
    public static function fund(string $branch): ?int
    {
        return match (mb_strtolower($branch)) {
            'кх'=>2322, 'учз'=>444, 'науч. аб.', 'науч.аб.'=>445, 'науч. чит. зал', 'науч.чит.зал'=>446,
            default=>null,
        };
    }

    public static function units(string $html): array
    {
        $xp = Transport::html($html);
        $result = [];
        foreach ($xp->query('//table[contains(@class,"data-table")]//tr[td/a or td//a]') as $row) {
            $cells = $xp->query('./td', $row);
            $link = $xp->query('./td[1]//a[@href]', $row)->item(0);
            if (!$link || count($cells) < 3 || !preg_match('~(?:^|/)unit\.php\?ID=(\d+)$~D', $link->getAttribute('href'), $m)
                || !in_array((int)$m[1], self::UNITS, true)) {
                continue;
            }
            $id = (int)$m[1];
            $name = Transport::text($link);
            if ($id === 445) {
                $name = preg_replace('/^Абонемент/u', 'Научный абонемент', $name);
            }
            $phone = '';
            foreach ($xp->query('.//text()[not(ancestor::a)]', $cells[2]) as $text) {
                $phone .= ' ' . Transport::text($text);
            }
            $phone = trim($phone, " \t\n\r;");
            $hours = Transport::text($cells[1]);
            $name = preg_replace('/(?<=\S)\(/u', ' (', $name);
            $result[] = compact('id','name','phone','hours');
        }
        if (!$result) {
            throw Transport::unexpected();
        }
        return $result;
    }

    /** Return a date-specific override or null if an announcement cannot be interpreted. */
    public static function exception(string $html, DateTimeImmutable $day): ?string
    {
        $xp = Transport::html($html);
        $items = $xp->query('//div[@class="news-item"]');
        if (!$items->length) {
            return null;
        }
        $date = '(?<!\d)0?' . $day->format('j') . '\s+' . self::MONTHS[(int)$day->format('n')-1] . '\s+' . $day->format('Y');
        foreach ($items as $item) {
            $text = mb_strtolower(Transport::text($item, 2000));
            if (!preg_match('/режим работы|график работы|библиотека (?:не )?работает|санитарный день/u', $text)) {
                continue;
            }
            if (preg_match('/' . $date . '\s*(?:г\.?)?\s*библиотека (не работает|работает с\s*' . self::PERIOD . ')/u', $text, $m)) {
                return str_contains($m[1], 'не работает') ? 'closed' : substr($m[1], strlen('работает с'));
            }
            if (preg_match('/' . $date . '/u', $text)) {
                return null;
            }
            $stamp = Transport::text($xp->query('.//span[@class="news-date-time"]', $item)->item(0));
            if (!preg_match('/\d{2}-\d{2}-\d{4}/', $stamp, $parsed)) {
                return null;
            }
            $published = DateTimeImmutable::createFromFormat('!d-m-Y', $parsed[0], $day->getTimezone());
            if (!$published || $published >= $day->modify('-35 days')) {
                return null;
            }
        }
        // Public holidays and adjacent dates may have a different timetable.
        return preg_match('/^(01-0\d|02-2[2-4]|03-0[789]|05-(0[1-9]|10)|06-1[123]|11-0[345]|12-3[01])$/D', $day->format('m-d')) ? null : '';
    }

    private static function periods(string $text): array
    {
        preg_match_all('/' . self::PERIOD . '/u', $text, $ranges, PREG_SET_ORDER);
        $result = [];
        foreach ($ranges as $m) {
            $from = (int)$m[1] * 60 + (int)$m[2];
            $to = (int)$m[3] * 60 + (int)$m[4];
            if ($from >= $to) {
                return [];
            }
            $result[] = [$from, $to];
        }
        return $result;
    }

    public static function status(string $hours, ?string $override, DateTimeImmutable $now): ?bool
    {
        if ($override === null) {
            return null;
        }
        if ($override === 'closed') {
            return false;
        }
        $weekday = (int)$now->format('N');
        $minute = (int)$now->format('G') * 60 + (int)$now->format('i');
        $hours = mb_strtolower($hours);
        if ($override === '' && $weekday >= 6) {
            return false;
        }
        if (!preg_match('/^пн\.\s*[-–]\s*(?:пт|чт)\./u', $hours)) {
            return null;
        }
        if (str_contains($hours, 'чт.')) {
            $split = explode('пт.', $hours);
            $hours = $split[$weekday === 5 ? 1 : 0] ?? '';
        }
        $parts = explode('перерыв', $hours);
        $ranges = self::periods($parts[0]);
        $breaks = isset($parts[1]) ? self::periods($parts[1]) : [];
        if (!$ranges || (isset($parts[1]) && !$breaks)) {
            return null;
        }
        $inside = static fn(array $r): bool => $r[0] <= $minute && $minute < $r[1];
        if ($override !== '') {
            $hoursToday = self::periods($override);
            if (!$hoursToday) {
                return null;
            }
            if (!array_filter($hoursToday, $inside)) {
                return false;
            }
            if ($weekday >= 6 || !array_filter($ranges, $inside)) {
                return null;
            }
        }
        return (bool)array_filter($ranges, $inside) && !array_filter($breaks, $inside);
    }

    public static function get(Transport $client): array
    {
        $units = self::units($client->read('departments', timeout: 7));
        $now = new DateTimeImmutable('now', new DateTimeZone('Europe/Moscow'));
        try {
            $override = self::exception($client->read('hours', timeout: 5), $now);
        } catch (\StudPulse\Http\ApiError) {
            $override = null;
        }
        foreach ($units as &$unit) {
            $unit['open'] = self::status($unit['hours'], $override, $now);
        }
        return ['units'=>$units, 'time'=>$now->format('d.m.Y H:i'), 'exception'=>$override];
    }
}
