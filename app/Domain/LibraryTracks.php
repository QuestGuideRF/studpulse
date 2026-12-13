<?php
declare(strict_types=1);
namespace StudPulse\Domain;
use StudPulse\Database\DB;
use StudPulse\Http\ApiError;
use StudPulse\Integrations\{MpeiSchedule, ScheduleSubgroups};
/**
 * Нормализует предметы, преподавателей и варианты подгрупп для групповой библиотеки.
 */
final class LibraryTracks
{
    public static function selection(string $user, string $code): array
    {
        $selected = ScheduleSubgroups::selection($user);
        return ($selected['group'] ?? '') === ScheduleSubgroups::groupKey($code) ? $selected : [];
    }
    public static function catalog(string $code, ?array $term = null): array
    {
        $monday = new \DateTimeImmutable('monday this week', new \DateTimeZone('Europe/Moscow'));
        $utc = new \DateTimeZone('UTC');
        $from = $term ? new \DateTimeImmutable($term['begins_at'], $monday->getTimezone()) : $monday->modify('-14 days');
        $to = $term ? (new \DateTimeImmutable($term['ends_at'], $monday->getTimezone()))->modify('+1 day') : $monday->modify('+28 days');
        $schedule = MpeiSchedule::forGroup(
            $code,
            $from->setTimezone($utc)->format('Y-m-d H:i:s'),
            $to->setTimezone($utc)->format('Y-m-d H:i:s')
        );
        $options = ScheduleSubgroups::options($schedule);
        $options['subjects'] = array_values(array_unique(array_column($schedule->items, 'subject_title')));
        return $options;
    }
    public static function subjectTitles(string $group, string $term, ?bool &$scheduleLoaded = null): array
    {
        $rows = DB::all(
            'SELECT g.canonical_code,t.begins_at,t.ends_at,s.title FROM academic_groups g
             JOIN terms t ON t.id=?
             LEFT JOIN subjects s ON s.group_id=g.id AND s.term_id=t.id AND s.archived_at IS NULL
             WHERE g.id=?',
            [$term, $group]
        );
        $scheduleLoaded = false;
        if (!$rows) {
            return [];
        }
        $titles = array_column($rows, 'title');
        $period = $rows[0];
        try {
            array_push($titles, ...self::catalog($period['canonical_code'], $period)['subjects']);
            $scheduleLoaded = true;
        } catch (ApiError) {
        }
        $unique = [];
        foreach ($titles as $title) {
            $title = trim($title ?? '');
            if ($title !== '') {
                $unique[mb_strtolower($title)] ??= $title;
            }
        }
        return array_values($unique);
    }
    public static function forSubject(string $user, string $code, string $title, string $requested = ''): ?array
    {
        $key = ScheduleSubgroups::subject(mb_strtolower($title), 'лабораторная');
        $selected = self::selection($user, $code)[$key] ?? '';
        if (
            $requested !== ''
            && ($key === null || !preg_match('/^[a-f0-9]{64}$/D', $requested) || $selected !== '' && $selected !== $requested)
        ) {
            throw new ApiError(422, 'LIBRARY_SUBGROUP', 'Выберите доступную подгруппу предмета');
        }
        $variant = $requested !== '' ? $requested : $selected;
        if ($variant === '') {
            return null;
        }
        $teacher = '';
        try {
            foreach (self::catalog($code)['items'] as $item) {
                if ($item['id'] !== $key) {
                    continue;
                }
                foreach ($item['choices'] as $choice) {
                    if ($choice['id'] === $variant) {
                        $teacher = ScheduleSubgroups::folderLabel($choice['label'], $choice['teachers']);
                    }
                }
            }
        } catch (ApiError) {
        }
        if ($teacher === '' && $requested !== '' && $requested !== $selected) {
            throw new ApiError(422, 'LIBRARY_SUBGROUP', 'Обновите расписание и выберите подгруппу снова');
        }
        return ['subject' => $key, 'variant' => $variant, 'teacher' => $teacher];
    }
    public static function canUse(string $user, string $code, array $track): bool
    {
        $selected = self::selection($user, $code)[$track['subject']] ?? '';
        return $selected === '' || $selected === $track['variant'];
    }
}
