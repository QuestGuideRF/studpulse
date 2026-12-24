<?php
declare(strict_types=1);
namespace StudPulse\Domain;
use StudPulse\Http\ApiError;
use StudPulse\Integrations\ScheduleSubgroups;
/**
 * Нормализует настройки пользователя перед сохранением и выдачей в приложении.
 */
final class Preferences
{
    public const NAV = [
        'schedule',
        'grades',
        'bars',
        'homework',
        'library',
        'market',
        'notes',
        'attendance',
        'rating',
        'map',
        'notifications',
        'headman',
        'mail',
        'settings',
    ];
    private const LESSON_COLOR_TYPES = [
        'lecture',
        'practice',
        'laboratory',
        'consultation',
        'assessment',
        'control',
        'other',
    ];
    public static function defaults(): array
    {
        return [
            'theme' => 'dark',
            'accent' => 'indigo',
            'neon' => false,
            'lessonColors' => [],
            'drawPens' => [],
            'timezone' => 'Europe/Moscow',
            'menu' => self::NAV,
            'hiddenMenu' => [],
            'favorites' => [],
            'notifications' => [
                'homework' => true,
                'announcements' => true,
                'reminders' => true,
                'academicUpdates' => true,
                'pushDetails' => true,
                'barsThanks' => true,
                'barsOrders' => true,
                'barsDiscipline' => true,
                'barsEvents' => true,
                'barsStatus' => true,
                'barsOther' => true,
                'newGrades' => true,
                'retakes' => true,
                'gradeChanges' => true,
                'assessments' => true,
                'absences' => true,
                'scheduleChanges' => true,
                'controlReminders' => true,
                'mail' => true,
                'materials' => true,
                'marketNewTasks' => false,
            ],
            'subgroups' => ['group' => '', ...array_fill_keys(array_keys(ScheduleSubgroups::SUBJECTS), '')],
            'subgroupPromptGroup' => '',
            'libraryGroupId' => '',
        ];
    }
    public static function sanitizeStored(array $stored): array
    {
        $defaults = self::defaults();
        $stored = array_intersect_key($stored, $defaults);
        foreach (['menu', 'hiddenMenu'] as $key) {
            if (!is_array($stored[$key] ?? null)) {
                continue;
            }
            $stored[$key] = array_values(
                array_unique(
                    array_filter(
                        $stored[$key],
                        static fn($item): bool => is_string($item) && in_array($item, self::NAV, true)
                    )
                )
            );
        }
        if (isset($stored['menu']) && is_array($stored['menu']) && !in_array('market', $stored['menu'], true)) {
            $stored['menu'][] = 'market';
        }
        if (is_array($stored['notifications'] ?? null)) {
            $stored['notifications'] = self::notificationSettings($stored['notifications']);
        } else {
            unset($stored['notifications']);
        }
        return array_replace($defaults, $stored);
    }
    public static function notificationSettings(array $stored): array
    {
        $defaults = self::defaults()['notifications'];
        $stored = array_intersect_key($stored, $defaults);
        if (($stored['academicUpdates'] ?? true) === false) {
            foreach (
                [
                    'barsThanks',
                    'barsOrders',
                    'barsDiscipline',
                    'barsEvents',
                    'barsStatus',
                    'barsOther',
                    'newGrades',
                    'retakes',
                    'gradeChanges',
                    'assessments',
                    'absences',
                ] as $name
            ) {
                $defaults[$name] = false;
            }
        }
        return array_replace($defaults, $stored);
    }
    public static function validate(array $p): array
    {
        if (array_diff(array_keys($p), array_keys(self::defaults()))) {
            throw new ApiError(422, 'VALIDATION', 'Неизвестная настройка');
        }
        $d = array_replace(self::defaults(), $p);
        if (
            !is_array($d['lessonColors'])
            || array_diff(array_keys($d['lessonColors']), self::LESSON_COLOR_TYPES)
        ) {
            throw new ApiError(422, 'VALIDATION', 'Неизвестный вид занятия');
        }
        foreach ($d['lessonColors'] as $type => $color) {
            if (!is_string($color) || !preg_match('/^#[0-9a-f]{6}$/iD', $color)) {
                throw new ApiError(422, 'VALIDATION', 'Некорректный цвет занятия');
            }
            $d['lessonColors'][$type] = strtolower($color);
        }
        $d['libraryGroupId'] = strtolower(Input::id($d['libraryGroupId']) ?? '');
        if (
            !is_string($d['subgroupPromptGroup'])
            || !preg_match('/^(?:[a-f0-9]{64})?$/D', $d['subgroupPromptGroup'])
        ) {
            throw new ApiError(422, 'VALIDATION', 'Некорректная группа расписания');
        }
        $subgroupDefaults = self::defaults()['subgroups'];
        if (!is_array($d['subgroups']) || array_diff_key($d['subgroups'], $subgroupDefaults)) {
            throw new ApiError(422, 'VALIDATION', 'Проверьте выбор подгрупп.');
        }
        foreach ($d['subgroups'] as $value) {
            if (!is_string($value) || $value !== '' && !preg_match('/^[a-f0-9]{64}$/D', $value)) {
                throw new ApiError(422, 'VALIDATION', 'Проверьте выбор подгрупп.');
            }
        }
        $d['subgroups'] = array_replace($subgroupDefaults, $d['subgroups']);
        foreach (
            [
                'theme' => ['light', 'dark', 'system'],
                'accent' => [
                    'indigo',
                    'teal',
                    'blue',
                    'violet',
                    'rose',
                    'amber',
                    'emerald',
                    'sky',
                ],
                'timezone' => ['Europe/Moscow'],
            ] as $key => $values
        ) {
            if (!in_array($d[$key], $values, true)) {
                throw new ApiError(422, 'VALIDATION', 'Проверьте настройку ' . $key);
            }
        }
        if (!is_bool($d['neon'])) {
            throw new ApiError(422, 'VALIDATION', 'Проверьте настройку «Неон».');
        }
        foreach (['menu', 'hiddenMenu', 'favorites'] as $key) {
            if (!is_array($d[$key]) || count($d[$key]) > 30 || array_filter($d[$key], fn($v) => !is_string($v))) {
                throw new ApiError(422, 'VALIDATION', 'Некорректный список настроек');
            }
            $d[$key] = array_values(array_unique($d[$key]));
        }
        foreach (['menu', 'hiddenMenu'] as $key) {
            $d[$key] = array_values(array_diff($d[$key], ['ntb']));
            if (array_diff($d[$key], self::NAV)) {
                throw new ApiError(422, 'VALIDATION', 'Неизвестный пункт меню');
            }
        }
        if (
            !is_array($d['notifications'])
            || array_diff(array_keys($d['notifications']), array_keys(self::defaults()['notifications']))
        ) {
            throw new ApiError(422, 'VALIDATION', 'Некорректные уведомления');
        }
        foreach ($d['notifications'] as $value) {
            if (!is_bool($value)) {
                throw new ApiError(422, 'VALIDATION', 'Некорректные уведомления');
            }
        }
        $d['notifications'] = self::notificationSettings($d['notifications']);
        if (
            !is_array($d['drawPens'])
            || array_diff(array_keys($d['drawPens']), ['ball', 'fountain', 'dashed', 'dashdot'])
        ) {
            throw new ApiError(422, 'VALIDATION', 'Проверьте типы ручек Draw.');
        }
        foreach ($d['drawPens'] as $kind => &$pen) {
            if (
                !is_array($pen)
                || array_diff(
                    array_keys($pen),
                    [
                        'kind',
                        'color',
                        'width',
                        'opacity',
                        'stabilize',
                    ]
                )
                || ($pen['kind'] ?? null) !== $kind
                || !is_string($pen['color'] ?? null)
                || !preg_match('/^#[0-9a-f]{6}$/iD', $pen['color'])
                || !is_numeric($pen['width'] ?? null)
                || $pen['width'] < 1
                || $pen['width'] > 40
                || !is_numeric($pen['opacity'] ?? null)
                || $pen['opacity'] < 0.05
                || $pen['opacity'] > 1
                || !is_int($pen['stabilize'] ?? null)
                || $pen['stabilize'] < 0
                || $pen['stabilize'] > 3
            ) {
                throw new ApiError(422, 'VALIDATION', 'Проверьте настройки ручки Draw.');
            }
            $pen = [
                'kind' => $kind,
                'color' => strtolower($pen['color']),
                'width' => (float) $pen['width'],
                'opacity' => (float) $pen['opacity'],
                'stabilize' => $pen['stabilize'],
            ];
        }
        unset($pen);
        return $d;
    }
}
