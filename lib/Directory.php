<?php
declare(strict_types=1);

namespace StudPulse\Ntb;

use DateTimeImmutable;
use DateTimeZone;
use StudPulse\Http\ApiError;

final class Directory
{
    private const KNOWN_UNITS = [443, 414, 445, 444, 446, 448, 452, 453, 412, 2322];
    private const MONTHS = ['января', 'февраля', 'марта', 'апреля', 'мая', 'июня', 'июля',
        'августа', 'сентября', 'октября', 'ноября', 'декабря'];
    private const WEEK = ['пн' => 1, 'вт' => 2, 'ср' => 3, 'чт' => 4, 'пт' => 5, 'сб' => 6, 'вс' => 7];
    private const TIME = '([01]?\d|2[0-3])[.:-]([0-5]\d)';
    private const PERIOD = self::TIME . '\s*[-–—]\s*' . self::TIME;

    /** A collection can have a different location from its pickup desk. */
    public static function fund(string $branch): ?int
    {
        return match (mb_strtolower($branch)) {
            'кх' => 2322, 'учз' => 444, 'науч. аб.', 'науч.аб.' => 445,
            'науч. чит. зал', 'науч.чит.зал' => 446,
            default => null,
        };
    }

    public static function units(string $html): array
    {
        $xp = Transport::html($html);
        $result = [];
        $partial = false;
        foreach ($xp->query('//table[contains(@class,"data-table")]//tr[td/a or td//a]') as $row) {
            $cells = $xp->query('./td', $row);
            $link = $xp->query('./td[1]//a[@href]', $row)->item(0);
            if (!$link || count($cells) < 3 || !preg_match(
                '~^(?:https://ntb\.mpei\.ru)?(?:/?about/structure/|/)?unit\.php\?ID=([1-9]\d{0,7})$~D',
                $link->getAttribute('href'), $match
            )) {
                $partial = true;
                continue;
            }
            $id = (int)$match[1];
            $name = Transport::text($link);
            $parts = [];
            foreach ($cells[1]->childNodes as $part) {
                $parts[] = Transport::text($part);
            }
            $hours = mb_substr(trim(implode(' ', array_filter($parts))), 0, 500);
            if (isset($result[$id]) || $name === '' || $hours === '') {
                $partial = true;
                continue;
            }
            if ($id === 445) {
                $name = preg_replace('/^Абонемент/u', 'Научный абонемент', $name);
            }
            $name = preg_replace('/(?<=\S)\(/u', ' (', $name);
            $contact = Transport::text($cells[2]);
            // Only published desk phone numbers belong in the directory.
            $phone = preg_match('/(?:\(495\)\s*\d{3}-\d{2}-\d{2};\s*)?внутр\.\s*\d{2}-\d{2}(?:;\s*\d{2}-\d{2})*|\(495\)\s*\d{3}-\d{2}-\d{2}/ui', $contact, $number)
                ? $number[0] : '';
            $result[$id] = compact('id', 'name', 'phone', 'hours') + ['open' => null];
        }
        if (!$result) {
            throw Transport::unexpected();
        }
        $partial = $partial || (bool)array_diff(self::KNOWN_UNITS, array_keys($result))
            || (bool)array_diff(array_keys($result), self::KNOWN_UNITS);
        return ['units' => array_values($result), 'partial' => $partial];
    }

    public static function announcements(string $html): array
    {
        $xp = Transport::html($html);
        $items = $xp->query('//div[@class="news-item"]');
        if (!$items->length) {
            throw Transport::unexpected();
        }
        $list = [];
        foreach ($items as $item) {
            $text = mb_strtolower(Transport::text($item, 2000));
            if (!preg_match('/режим работы|график работы|библиотека (?:не )?работает|санитарный день/u', $text)) {
                continue;
            }
            $stamp = Transport::text($xp->query('.//span[@class="news-date-time"]', $item)->item(0));
            $list[] = ['text' => $text, 'stamp' => $stamp];
        }
        return $list;
    }

    public static function exception(array $items, DateTimeImmutable $day): ?string
    {
        $date = '(?<!\d)0?' . $day->format('j') . '\s+' . self::MONTHS[(int)$day->format('n') - 1] . '\s+' . $day->format('Y');
        foreach ($items as ['text' => $text, 'stamp' => $stamp]) {
            if (preg_match('/' . $date . '\s*(?:г\.?)?\s*библиотека (не работает|работает с\s*' . self::PERIOD . ')/u', $text, $match)) {
                return str_contains($match[1], 'не работает') ? 'closed' : trim(substr($match[1], strlen('работает с')));
            }
            if (preg_match('/' . $date . '/u', $text) || !preg_match('/\d{2}-\d{2}-\d{4}/', $stamp, $parsed)) {
                return null;
            }
            $published = DateTimeImmutable::createFromFormat('!d-m-Y', $parsed[0], $day->getTimezone());
            if (!$published || $published->format('d-m-Y') !== $parsed[0] || $published >= $day->modify('-35 days')) {
                return null;
            }
        }
        return preg_match('/^(01-0\d|02-2[2-4]|03-0[789]|05-(0[1-9]|10)|06-1[123]|11-0[345]|12-3[01])$/D', $day->format('m-d'))
            ? null : '';
    }

    private static function periods(string $text): array
    {
        preg_match_all('/' . self::PERIOD . '/u', $text, $matches, PREG_SET_ORDER);
        $ranges = [];
        foreach ($matches as $match) {
            $from = (int)$match[1] * 60 + (int)$match[2];
            $to = (int)$match[3] * 60 + (int)$match[4];
            if ($from >= $to) {
                return [];
            }
            $ranges[] = [$from, $to];
        }
        return $ranges;
    }

    private static function schedule(string $hours, int $weekday): ?array
    {
        $days = implode('|', array_keys(self::WEEK));
        preg_match_all('/(?<!\p{L})(' . $days . ')\.(?:\s*[-–—]\s*(' . $days . ')\.)?/u',
            mb_strtolower($hours), $groups, PREG_SET_ORDER | PREG_OFFSET_CAPTURE);
        if (!$groups || trim(substr($hours, 0, $groups[0][0][1])) !== '') {
            return null;
        }
        $hours = mb_strtolower($hours);
        $calendar = [];
        foreach ($groups as $index => $group) {
            $start = $group[0][1] + strlen($group[0][0]);
            $length = ($groups[$index + 1][0][1] ?? strlen($hours)) - $start;
            $range = trim(substr($hours, $start, $length), " \t,;");
            $first = self::WEEK[$group[1][0]];
            $last = isset($group[2]) ? self::WEEK[$group[2][0]] : $first;
            $parts = explode('перерыв', $range, 2);
            $working = self::periods($parts[0]);
            $breaks = isset($parts[1]) ? self::periods($parts[1]) : [];
            if ($first > $last || (!$working && !preg_match('/^выходн(?:ой|ые)\.?$/uD', $range))
                || (isset($parts[1]) && !$breaks)) {
                return null;
            }
            for ($day = $first; $day <= $last; $day++) {
                if (isset($calendar[$day])) {
                    return null;
                }
                $calendar[$day] = [$working, $breaks];
            }
        }
        return $calendar[$weekday] ?? [[], []];
    }

    public static function status(string $hours, ?string $override, DateTimeImmutable $now): ?bool
    {
        if ($override === null) {
            return null;
        }
        if ($override === 'closed') {
            return false;
        }
        $schedule = self::schedule($hours, (int)$now->format('N'));
        if ($schedule === null) {
            return null;
        }
        [$ranges, $breaks] = $schedule;
        $minute = (int)$now->format('G') * 60 + (int)$now->format('i');
        $inside = static fn(array $range): bool => $range[0] <= $minute && $minute < $range[1];
        $onSchedule = (bool)array_filter($ranges, $inside);
        if ($override !== '') {
            $special = self::periods($override);
            if (!$special) {
                return null;
            }
            if (!array_filter($special, $inside)) {
                return false;
            }
            if (!$onSchedule) {
                return null;
            }
        }
        return $onSchedule && !array_filter($breaks, $inside);
    }

    public static function get(Transport $client, string $part = ''): array
    {
        if (!in_array($part, ['', 'units', 'hours'], true)) {
            throw new ApiError(422, 'NTB_INFO_PART', 'Выберите раздел сведений о библиотеке.');
        }
        $news = null;
        $error = null;
        // The new client starts the independent news and directory requests together.
        if ($part === 'hours') {
            $news = self::news($client);
        }
        $directory = PublicCache::get('units', '', static function () use ($client): array {
            $html = $client->read('departments', timeout: 7);
            return Metrics::measure('parse', static fn() => self::units($html));
        });
        if ($part === '') {
            try {
                $news = self::news($client);
            } catch (ApiError $failure) {
                $error = $failure->errorCode;
            }
        }

        $now = new DateTimeImmutable('now', new DateTimeZone('Europe/Moscow'));
        $override = $news === null || $news['stale'] || $directory['stale'] ? null : self::exception($news['data'], $now);
        $result = $directory['data'];
        $statuses = [];
        foreach ($result['units'] as &$unit) {
            $unit['open'] = self::status($unit['hours'], $override, $now);
            $statuses[$unit['id']] = $unit['open'];
        }
        unset($unit);
        $info = [
            'time' => $now->format('d.m.Y H:i'),
            'checkedAt' => gmdate(DATE_ATOM, $directory['checkedAt']),
            'stale' => $directory['stale'], 'exception' => $override, 'hoursError' => $error,
        ];
        return $info + ($part === 'hours' ? ['statuses' => $statuses] : $result);
    }

    private static function news(Transport $client): array
    {
        return PublicCache::get('news', '', static function () use ($client): array {
            $html = $client->read('hours', timeout: 5);
            return Metrics::measure('parse', static fn() => self::announcements($html));
        });
    }
}
