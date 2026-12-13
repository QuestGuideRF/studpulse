<?php
declare(strict_types=1);
namespace StudPulse\Integrations;
use DateTimeImmutable;
use DateTimeZone;
use StudPulse\Bars\ProviderResult;
use StudPulse\Config;
use StudPulse\Bars\BarsGroupCode;
use StudPulse\Http\ApiError;
/**
 * Получает и разбирает расписание РУЗ, сохраняя единое представление учебных занятий.
 */
final class MpeiSchedule
{
    private const API = 'https://ts.mpei.ru/api';
    private const SOURCE = 'РУЗ МЭИ';
    private const FRESH_SECONDS = 300;
    private const STALE_SECONDS = 86400;
    public static function forGroup(string $group, string $from, string $to): ProviderResult
    {
        $group = trim($group);
        if (!preg_match('/^[\p{L}\p{N} .\-‐‑–—]{2,40}$/uD', $group)) {
            throw new ApiError(403, 'RUZ_GROUP_REQUIRED', 'Для расписания нужна учебная группа из профиля МЭИ.');
        }
        return self::schedule('group', $group, $from, $to);
    }
    public static function forTeacher(string $teacher, string $from, string $to): ProviderResult
    {
        $parts = self::nameParts($teacher);
        if (count($parts) < 2 || count($parts) > 3) {
            throw new ApiError(422, 'RUZ_TEACHER_NAME', 'РУЗ не распознал имя преподавателя.');
        }
        return self::schedule('person', $teacher, $from, $to);
    }
    /**
     * Получает расписание для группы или преподавателя. Кэш ограничивает повторные обращения к РУЗ,
     * а результаты различают свежие данные, данные из кэша и недоступность сервиса.
     */
    private static function schedule(string $type, string $name, string $from, string $to): ProviderResult
    {
        $moscow = new DateTimeZone('Europe/Moscow');
        $utc = new DateTimeZone('UTC');
        $start = new DateTimeImmutable($from, $utc);
        $end = new DateTimeImmutable($to, $utc);
        $first = $start->setTimezone($moscow)->modify('monday this week');
        $last = $end->modify('-1 second')->setTimezone($moscow)->modify('sunday this week');
        $person = $type === 'person';
        $prefix = $person ? 'person:' . implode(' ', self::nameParts($name)) : BarsGroupCode::key($name);
        $now = time();
        $weeks = [];
        for ($week = $first; $week <= $last; $week = $week->modify('+7 days')) {
            $day = $week->format('Y-m-d');
            $key = $prefix . ':' . $day . ':' . $week->modify('+6 days')->format('Y-m-d');
            $weeks[$day] = ['key' => $key, 'data' => self::cache($key)];
        }
        if (self::outdated($weeks, $now)) {
            $weeks = self::refreshWeeks($type, $name, $prefix, $weeks, $moscow, $utc);
        }
        $snapshots = array_column($weeks, 'data');
        $seenAt = $snapshots ? min(array_column($snapshots, 'at')) : $now;
        $items = array_values(
            array_filter(
                array_merge(...array_column($snapshots, 'items')),
                static fn(array $lesson): bool => $lesson['start_at'] >= $from && $lesson['start_at'] < $to
            )
        );
        return new ProviderResult(
            $items,
            self::SOURCE,
            gmdate('c', $seenAt),
            [$person ? 'teacher' : 'group' => $snapshots[0]['label'] ?? $name, 'stale' => $seenAt < $now - self::FRESH_SECONDS]
        );
    }
    private static function outdated(array $weeks, int $now, int $maxAge = self::FRESH_SECONDS): array
    {
        return array_filter($weeks, static fn(array $week): bool => ($week['data']['at'] ?? 0) < $now - $maxAge);
    }
    /**
     * Один запрос обновляет недельный кеш для всех читателей расписания.
     * Пока запрос выполняется, доступная копия выдаётся с прежней отметкой времени.
     */
    private static function refreshWeeks(
        string $type,
        string $name,
        string $prefix,
        array $weeks,
        DateTimeZone $moscow,
        DateTimeZone $utc,
    ): array {
        $directory = Config::storage() . '/ruz';
        if (!is_dir($directory)) {
            @mkdir($directory, 0700, true);
        }
        // Число файлов блокировки остаётся ограниченным независимо от числа групп.
        $path = $directory . '/.refresh-' . substr(hash('sha256', $type . ':' . $prefix), 0, 2) . '.lock';
        $lock = is_link($directory) || is_link($path) ? false : @fopen($path, 'c');
        try {
            $busy = $lock && !flock($lock, LOCK_EX | LOCK_NB);
            if ($lock) {
                foreach (self::outdated($weeks, time()) as $day => $week) {
                    $weeks[$day]['data'] = self::cache($week['key']);
                }
            }
            $now = time();
            if ($busy) {
                if (!self::outdated($weeks, $now, self::STALE_SECONDS)) {
                    return $weeks;
                }
                throw new ApiError(503, 'RUZ_BUSY', 'Расписание уже обновляется. Повторите запрос.', ['retryAfter' => 1]);
            }
            $pending = array_filter(self::outdated($weeks, $now), static fn(array $week): bool =>
                ($week['data']['retryAt'] ?? 0) <= $now || $week['data']['at'] < $now - self::STALE_SECONDS
            );
            if (!$pending) {
                return $weeks;
            }
            try {
                $person = $type === 'person';
                [$id, $label] = $person ? self::teacherId($name) : [self::groupId($name), $name];
                $rows = self::get('/schedule/' . $type . '/' . $id, [
                    'start' => str_replace('-', '.', array_key_first($pending)),
                    'finish' => (new DateTimeImmutable(array_key_last($pending), $moscow))->modify('+6 days')->format('Y.m.d'),
                    'lng' => 1,
                ]);
                $byWeek = [];
                foreach (self::lessons($rows, $label, $person) as $lesson) {
                    $week = (new DateTimeImmutable($lesson['start_at'], $utc))->setTimezone($moscow)->modify('monday this week');
                    $byWeek[$week->format('Y-m-d')][] = $lesson;
                }
                $receivedAt = time();
                foreach ($pending as $day => $week) {
                    $weeks[$day]['data'] = self::cache($week['key'], ['at' => $receivedAt, 'items' => $byWeek[$day] ?? [], 'label' => $label]);
                }
            } catch (ApiError $error) {
                if (self::outdated($weeks, time(), self::STALE_SECONDS)) {
                    throw $error;
                }
                foreach ($pending as $day => $week) {
                    $weeks[$day]['data'] = self::cache($week['key'], array_replace($week['data'], ['retryAt' => time() + 15]));
                }
            }
            return $weeks;
        } finally {
            if ($lock) {
                fclose($lock);
            }
        }
    }
    private static function nameParts(string $name): array
    {
        $name = preg_replace(
            '/^(?:(?:ст\.\s*преп\.|преп\.|доц\.|ассист\.|проф\.|профессор|доцент|ассистент)\s*)+/ui',
            '',
            trim($name)
        );
        preg_match_all('/\p{L}+(?:-\p{L}+)?/u', str_replace('ё', 'е', mb_strtolower($name)), $words);
        return $words[0];
    }
    public static function sameTeacher(string $left, string $right): bool
    {
        $a = self::nameParts($left);
        $b = self::nameParts($right);
        if (count($a) < 2 || count($a) !== count($b) || $a[0] !== $b[0]) {
            return false;
        }
        foreach (array_slice($a, 1, null, true) as $i => $part) {
            if (
                $part !== $b[$i]
                && !((mb_strlen($part) === 1 || mb_strlen($b[$i]) === 1) && mb_substr($part, 0, 1) === mb_substr($b[$i], 0, 1))
            ) {
                return false;
            }
        }
        return true;
    }
    public static function teacherSurname(string $name): string
    {
        return self::nameParts($name)[0] ?? '';
    }
    private static function teacherId(string $name): array
    {
        $wanted = self::nameParts($name);
        $key = 'teacher-id:' . implode(' ', $wanted);
        $cached = self::cache($key);
        if ($cached && time() - $cached['at'] < 86400) {
            return $cached['items'];
        }
        $matches = [];
        foreach (self::get('/search', ['term' => $wanted[0], 'type' => 'person']) as $row) {
            if (!is_array($row) || ($row['type'] ?? 'person') !== 'person' || !is_string($row['label'] ?? null)) {
                continue;
            }
            $candidate = self::nameParts($row['label']);
            $id = filter_var($row['id'] ?? null, FILTER_VALIDATE_INT, ['options' => ['min_range' => 1]]);
            if ($id === false || count($candidate) < count($wanted) || $candidate[0] !== $wanted[0]) {
                continue;
            }
            foreach (array_slice($wanted, 1, null, true) as $i => $part) {
                if (
                    $part !== $candidate[$i]
                    && !((mb_strlen($part) === 1 || mb_strlen($candidate[$i]) === 1) && mb_substr($part, 0, 1) === mb_substr($candidate[$i], 0, 1))
                ) {
                    continue 2;
                }
            }
            $matches[$id] = [$id, $row['label']];
        }
        if (count($matches) !== 1) {
            throw new ApiError(
                422,
                'RUZ_TEACHER_AMBIGUOUS',
                'В РУЗ нет однозначного совпадения для этого преподавателя.'
            );
        }
        $teacher = reset($matches);
        self::cache($key, ['at' => time(), 'items' => $teacher]);
        return $teacher;
    }
    private static function groupId(string $group): int
    {
        $groupKey = BarsGroupCode::key($group);
        $key = 'group:' . $groupKey;
        $cached = self::cache($key);
        if ($cached && time() - $cached['at'] < 86400) {
            return $cached['items'][0];
        }
        $rows = self::get('/search', ['term' => $group, 'type' => 'group']);
        $matches = [];
        foreach ($rows as $row) {
            if (!is_array($row) || ($row['type'] ?? 'group') !== 'group' || !is_string($row['label'] ?? null)) {
                continue;
            }
            $id = filter_var($row['id'] ?? null, FILTER_VALIDATE_INT, ['options' => ['min_range' => 1]]);
            if ($id !== false && BarsGroupCode::key($row['label']) === $groupKey) {
                $matches[$id] = $id;
            }
        }
        if (count($matches) !== 1) {
            throw new ApiError(
                404,
                'RUZ_GROUP_NOT_FOUND',
                'В РУЗ МЭИ не нашлось однозначного расписания для группы '
                    . $group
                    . '.'
            );
        }
        $id = reset($matches);
        self::cache($key, ['at' => time(), 'items' => [$id]]);
        return $id;
    }
    private static function get(string $path, array $query): array
    {
        try {
            $response = HttpClient::request(
                'GET',
                self::API . $path . '?' . http_build_query($query, '', '&', PHP_QUERY_RFC3986),
                ['Accept: application/json']
            );
        } catch (ApiError) {
            throw new ApiError(
                502,
                'RUZ_UNAVAILABLE',
                'РУЗ МЭИ сейчас не ответил. Попробуйте обновить расписание.'
            );
        }
        if (!is_array($response['json']) || !array_is_list($response['json'])) {
            throw new ApiError(502, 'RUZ_FORMAT', 'РУЗ МЭИ вернул расписание в неизвестном формате.');
        }
        return $response['json'];
    }
    /**
     * Преобразует строки РУЗ в занятия. Время разбирается как московское и сохраняется в UTC.
     * Идентификатор строится из реквизитов пары, чтобы одна и та же запись не повторялась.
     */
    public static function lessons(array $rows, string $group, bool $person = false): array
    {
        $moscow = new DateTimeZone('Europe/Moscow');
        $utc = new DateTimeZone('UTC');
        $observedAt = gmdate('Y-m-d H:i:s');
        $items = [];
        foreach ($rows as $row) {
            if (!is_array($row)) {
                continue;
            }
            $date = str_replace('.', '-', self::field($row, 'date'));
            $begin = $date . ' ' . self::field($row, 'beginLesson');
            $finish = $date . ' ' . self::field($row, 'endLesson');
            if (
                !preg_match('/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/D', $begin)
                || !preg_match('/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/D', $finish)
            ) {
                continue;
            }
            $start = DateTimeImmutable::createFromFormat('!Y-m-d H:i', $begin, $moscow);
            $end = DateTimeImmutable::createFromFormat('!Y-m-d H:i', $finish, $moscow);
            $title = self::field($row, 'discipline');
            if (
                !$start
                || !$end
                || $start->format('Y-m-d H:i') !== $begin
                || $end->format('Y-m-d H:i') !== $finish
                || $end <= $start
                || $title === ''
            ) {
                continue;
            }
            $teacher = self::field($row, 'lecturer');
            $room = self::field($row, 'auditorium');
            $type = self::field($row, 'kindOfWork');
            $subgroup = is_int($row['subGroup'] ?? null) ? (string) $row['subGroup'] : self::field($row, 'subGroup');
            $groupName = $person ? self::field($row, 'stream') ?: self::field($row, 'group') : '';
            $parts = [
                BarsGroupCode::key($group),
                $begin,
                $finish,
                $title,
                $type,
                $teacher,
                $room,
                $subgroup,
            ];
            $id = hash('sha256', implode('|', $person ? [...$parts, $groupName] : $parts));
            $items[$id] = [
                'id' => $id,
                ...(!empty($row['lessonId']) && is_scalar($row['lessonId']) ? ['provider_external_id' => (string) $row['lessonId']] : []),
                'subject_id' => null,
                'subject_title' => $title,
                'start_at' => $start->setTimezone($utc)->format('Y-m-d H:i:s'),
                'end_at' => $end->setTimezone($utc)->format('Y-m-d H:i:s'),
                'class_type' => $type,
                'teacher_id' => null,
                'teacher_name' => $teacher,
                'teacher_full_name' => self::field($row, 'lecturer_title'),
                'room_id' => null,
                'official_room_code' => $room,
                'subgroup_id' => null,
                'subgroup_name' => $subgroup,
                'group_name' => $groupName,
                'source' => 'ruz',
                'status' => in_array(self::field($row, 'status'), ['cancelled', 'canceled'], true) ? 'cancelled' : 'scheduled',
                'revision' => 1,
                'last_synced_at' => $observedAt,
            ];
        }
        if ($rows && !$items) {
            throw new ApiError(502, 'RUZ_FORMAT', 'Не удалось прочитать даты и время занятий из РУЗ МЭИ.');
        }
        usort(
            $items,
            static fn(array $left, array $right): int => [$left['start_at'], $left['id']] <=> [$right['start_at'], $right['id']]
        );
        return $items;
    }
    private static function field(array $row, string $key): string
    {
        return is_string($row[$key] ?? null) ? trim($row[$key]) : '';
    }
    private static function cache(string $key, ?array $value = null): ?array
    {
        $directory = Config::storage() . '/ruz';
        $path = $directory . '/' . hash('sha256', 'v2:' . $key) . '.json';
        if ($value !== null) {
            if (!is_dir($directory)) {
                @mkdir($directory, 0700, true);
            }
            $lock = @fopen($directory . '/.cache-lock', 'c');
            if ($lock) {
                try {
                    if (flock($lock, LOCK_EX)) {
                        $temporary = tempnam($directory, 'ruz-');
                        if ($temporary !== false) {
                            try {
                                $bytes = json_encode($value, JSON_UNESCAPED_UNICODE | JSON_THROW_ON_ERROR);
                                if (@file_put_contents($temporary, $bytes) === strlen($bytes)) {
                                    @rename($temporary, $path);
                                }
                            } finally {
                                if (is_file($temporary)) {
                                    @unlink($temporary);
                                }
                            }
                        }
                    }
                } finally {
                    fclose($lock);
                }
            }
            return $value;
        }
        clearstatcache(true, $path);
        $raw = is_file($path) && !is_link($path) ? @file_get_contents($path) : false;
        $data = $raw === false ? null : json_decode($raw, true);
        return isset($data['at']) && is_int($data['at']) && is_array($data['items'] ?? null) ? $data : null;
    }
    public static function collectExpired(float $deadline): int
    {
        $directory = Config::storage() . '/ruz';
        $lock = is_dir($directory) && !is_link($directory) ? @fopen($directory . '/.cache-lock', 'c') : false;
        if (!$lock) {
            return 0;
        }
        $count = 0;
        try {
            if (!flock($lock, LOCK_EX | LOCK_NB)) {
                return 0;
            }
            foreach (new \DirectoryIterator($directory) as $entry) {
                if (microtime(true) >= $deadline || $count >= 200) {
                    break;
                }
                if (
                    preg_match('/^(?:[a-f0-9]{64}\.json|ruz-[a-z0-9.]+)$/iD', $entry->getFilename())
                    && !$entry->isLink() && $entry->isFile() && $entry->getMTime() < time() - 172800
                    && @unlink($entry->getPathname())
                ) {
                    $count++;
                }
            }
        } finally {
            fclose($lock);
        }
        return $count;
    }
}
