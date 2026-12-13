<?php
declare(strict_types=1);
namespace StudPulse\Domain;
use StudPulse\Config;
use StudPulse\Database\DB;
use StudPulse\Http\ApiError;
/**
 * Управляет виджетами StudPulse и выдачей разрешённых данных по ключам доступа.
 */
final class Widgets
{
    public const RENDERER = 2;
    private const UUID_PATTERN = '[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}';
    public static function design(): array
    {
        static $design;
        return $design ??= json_decode(file_get_contents(ROOT . '/config/widget-fields.json'), true, 32, JSON_THROW_ON_ERROR);
    }
    public static function defaults(): array
    {
        $design = self::design();
        $fields = [];
        foreach ($design['types'] as $type => $settings) {
            if (isset($settings['fields'])) {
                $fields[$type] = array_map(static fn(array $field) => $field[1], $settings['fields']);
            }
        }
        return [
            ...$design['defaults'],
            'colors' => array_fill_keys(array_keys($design['colors']), null),
            'fields' => $fields,
        ];
    }
    public static function validate(mixed $input, ?array $previous = null): array
    {
        if (!is_array($input) || $input !== [] && array_is_list($input)) {
            throw new ApiError(422, 'WIDGET_CONFIG', 'Проверьте настройки виджета.');
        }
        unset($input['showBrand'], $input['showLogo']);
        $defaults = self::defaults();
        $base = $previous ?? $defaults;
        if (array_diff_key($input, $defaults)) {
            throw new ApiError(422, 'WIDGET_CONFIG', 'В настройках есть неподдерживаемые поля.');
        }
        $raw = array_replace($base, $input);
        $design = self::design();
        $types = $design['types'];
        $blocks = array_diff(array_keys($types), ['combined']);
        if (
            !is_string($raw['type'])
            || !isset($types[$raw['type']])
            || !is_string($raw['family'])
            || !isset($design['families'][$raw['family']])
            || !in_array($raw['theme'], ['system', 'light', 'dark'], true)
        ) {
            throw new ApiError(422, 'WIDGET_CONFIG', 'Выберите поддерживаемый тип, размер и тему.');
        }
        if ($previous === null && !array_key_exists('name', $input) && $raw['type'] !== $defaults['type']) {
            $raw['name'] = $types[$raw['type']]['name'];
        }
        $name = $raw['name'];
        if (
            !is_string($name)
            || trim($name) === ''
            || mb_strlen($name) > 80
            || preg_match('/[\x00-\x1F\x7F]/u', $name)
        ) {
            throw new ApiError(422, 'WIDGET_NAME', 'Название должно содержать от 1 до 80 символов.');
        }
        $raw['name'] = trim($name);
        if (!is_int($raw['fontSize']) || $raw['fontSize'] < 10 || $raw['fontSize'] > 22) {
            throw new ApiError(422, 'WIDGET_CONFIG', 'Размер текста должен быть от 10 до 22.');
        }
        $raw['colors'] = self::colors($raw['colors'], $base['colors']);
        $raw['fields'] = self::fields($raw['fields'], $base['fields']);
        if (
            !is_array($raw['blocks'])
            || !array_is_list($raw['blocks'])
            || count($raw['blocks']) > count($blocks)
            || array_filter($raw['blocks'], static fn($block) => !in_array($block, $blocks, true))
        ) {
            throw new ApiError(422, 'WIDGET_BLOCKS', 'Проверьте порядок блоков виджета.');
        }
        $raw['blocks'] = $raw['type'] === 'combined' ? array_values(array_unique($raw['blocks'])) : [$raw['type']];
        if (!$raw['blocks']) {
            throw new ApiError(422, 'WIDGET_BLOCKS', 'Добавьте хотя бы один блок.');
        }
        $raw['background'] = self::background($raw['background']);
        return $raw;
    }
    private static function colors(mixed $colors, array $base): array
    {
        if (
            !is_array($colors)
            || array_diff(array_keys($colors), [...array_keys($base), 'accent', 'title', 'muted'])
        ) {
            throw new ApiError(422, 'WIDGET_CONFIG', 'Проверьте цвета виджета.');
        }
        foreach ($colors as $color) {
            if ($color !== null && (!is_string($color) || !preg_match('/^#[0-9a-f]{6}$/iD', $color))) {
                throw new ApiError(422, 'WIDGET_COLOR', 'Проверьте выбранный цвет.');
            }
        }
        if (isset($colors['accent']) && strtolower($colors['primary'] ?? '#536dfe') === '#536dfe') {
            $colors['primary'] = $colors['accent'];
        }
        if (isset($colors['title']) && strtolower($colors['text'] ?? '#d7dbeb') === '#d7dbeb') {
            $colors['text'] = $colors['title'];
        }
        if (array_intersect(array_keys($colors), ['accent', 'title', 'muted'])) {
            foreach (self::design()['colors'] as $key => [, $standard]) {
                if (strtolower($colors[$key] ?? '') === $standard) {
                    $colors[$key] = null;
                }
            }
        }
        return array_map(
            static fn($color) => $color === null ? null : strtolower($color),
            array_replace($base, array_intersect_key($colors, $base))
        );
    }
    private static function fields(mixed $input, array $base): array
    {
        if (!is_array($input)) {
            throw new ApiError(422, 'WIDGET_FIELDS', 'Проверьте отображаемые сведения.');
        }
        $types = self::design()['types'];
        $legacy = [];
        foreach ($types as $type => $settings) {
            foreach ($settings['fields'] ?? [] as $key => $field) {
                if (isset($field[2])) {
                    $legacy[$field[2]][] = [$type, $key];
                }
            }
        }
        foreach ($input as $key => $value) {
            if (isset($legacy[$key]) && is_bool($value)) {
                foreach ($legacy[$key] as [$type, $field]) {
                    $base[$type][$field] = $value;
                }
            } elseif (
                !is_array($value)
                || !isset($base[$key])
                || array_diff_key($value, $base[$key])
                || array_filter($value, static fn($enabled) => !is_bool($enabled))
            ) {
                throw new ApiError(422, 'WIDGET_FIELDS', 'Проверьте отображаемые сведения.');
            }
        }
        foreach ($input as $type => $flags) {
            if (is_array($flags)) {
                $base[$type] = array_replace($base[$type], $flags);
            }
        }
        return $base;
    }
    public static function legacyConfig(array $config): array
    {
        $fields = [];
        $schema = self::design()['types'];
        foreach ($config['blocks'] as $block) {
            foreach ($schema[$block]['fields'] as $key => $field) {
                if (isset($field[2])) {
                    $fields[$field[2]] ??= $config['fields'][$block][$key];
                }
            }
        }
        $config['fields'] = $fields + [
            'time' => false,
            'room' => false,
            'teacher' => false,
            'classType' => false,
            'date' => false,
            'average' => false,
            'absences' => false,
            'notificationBody' => false,
        ];
        $colors = $config['colors'];
        $config['colors'] = [
            'primary' => $colors['primary'] ?? '#536dfe',
            'accent' => $colors['primary'] ?? '#7c8cff',
            'title' => $colors['text'] ?? '#f7f8ff',
            'text' => $colors['text'] ?? '#d7dbeb',
            'muted' => $colors['text'] ?? '#a6adc3',
            'background' => $colors['background'] ?? '#171a25',
        ];
        return $config;
    }
    private static function background(mixed $image): ?array
    {
        if ($image === null) {
            return null;
        }
        if (
            !is_array($image)
            || array_diff(
                array_keys($image),
                [
                    'version',
                    'mime',
                    'bytes',
                    'sha256',
                    'focusX',
                    'focusY',
                    'overlay',
                    'overlayMode',
                ]
            )
            || !is_string($image['version'] ?? null)
            || !preg_match('/^[a-f0-9-]{36}$/iD', $image['version'])
            || !in_array($image['mime'] ?? null, ['image/jpeg', 'image/png', 'image/webp'], true)
            || !is_int($image['bytes'] ?? null)
            || $image['bytes'] < 1
            || !is_string($image['sha256'] ?? null)
            || !preg_match('/^[a-f0-9]{64}$/D', $image['sha256'])
            || !is_numeric($image['focusX'] ?? null)
            || $image['focusX'] < 0
            || $image['focusX'] > 1
            || !is_numeric($image['focusY'] ?? null)
            || $image['focusY'] < 0
            || $image['focusY'] > 1
            || !is_numeric($image['overlay'] ?? null)
            || $image['overlay'] < 0
            || $image['overlay'] > 0.75
            || !in_array($image['overlayMode'] ?? null, ['dark', 'light'], true)
        ) {
            throw new ApiError(422, 'WIDGET_BACKGROUND', 'Проверьте параметры фотографии.');
        }
        foreach (['focusX', 'focusY', 'overlay'] as $key) {
            $image[$key] = (float) $image[$key];
        }
        return $image;
    }
    public static function imagePath(string $user, string $widget, ?string $version = null): string
    {
        $suffix = $version !== null && preg_match('/^[a-f0-9-]{36}$/iD', $version) ? '-' . $version : '';
        return Config::storage() . '/widgets/' . $user . '/' . $widget . $suffix . '.img';
    }
    public static function removeImage(string $user, string $widget, ?array $background = null): void
    {
        $path = self::imagePath($user, $widget, $background['version'] ?? null);
        if (is_file($path)) {
            @unlink($path);
        }
    }
    public static function collectImages(float $deadline, bool &$complete): int
    {
        $complete = true;
        $root = Config::storage() . '/widgets';
        if (!is_dir($root) || is_link($root)) {
            return 0;
        }
        $cursorPath = $root . '/.cleanup-cursor';
        if (is_link($cursorPath)) {
            throw new \RuntimeException('Widget cleanup cursor is invalid');
        }
        $cursor = is_file($cursorPath) ? file_get_contents($cursorPath, false, null, 36) : '';
        $users = scandir($root);
        if ($cursor === false || $users === false) {
            throw new \RuntimeException('Widget storage unavailable for cleanup');
        }
        $last = $cursor;
        $limit = 100;
        $removed = 0;
        $cutoff = time() - 86400;
        foreach ($users as $user) {
            if (strcmp($user, $cursor) <= 0 || !preg_match('/^' . self::UUID_PATTERN . '$/iD', $user)) {
                continue;
            }
            $directory = $root . '/' . $user;
            if (!is_dir($directory) || is_link($directory)) {
                continue;
            }
            $active = null;
            foreach (new \DirectoryIterator($directory) as $file) {
                if (microtime(true) >= $deadline || $removed >= $limit) {
                    $complete = false;
                    break 2;
                }
                $name = $file->getFilename();
                if (!preg_match('/^' . self::UUID_PATTERN . '(?:-' . self::UUID_PATTERN . ')?\.img(?:\.[a-f0-9]{12}\.tmp)?$/iD', $name)
                    || $file->isLink() || !$file->isFile() || $file->getMTime() >= $cutoff) {
                    continue;
                }
                if ($active === null) {
                    $active = [];
                    foreach (DB::all(
                        "SELECT id,config->>'$.background.version' AS version FROM scriptable_widgets
                        WHERE user_id=? AND disabled_at IS NULL AND JSON_TYPE(config->'$.background')='OBJECT'",
                        [$user]
                    ) as $widget) {
                        $active[basename(self::imagePath($user, $widget['id'], $widget['version']))] = true;
                    }
                }
                // Uploads and copies use unique paths. A day of grace protects in-flight writes.
                if (!isset($active[$name]) && @unlink($file->getPathname())) {
                    $removed++;
                }
            }
            $last = $user;
        }
        $next = $complete ? '' : $last;
        if ($next !== $cursor && file_put_contents($cursorPath, $next, LOCK_EX) === false) {
            throw new \RuntimeException('Widget cleanup cursor unavailable');
        }
        return $removed;
    }
    public static function purgeUserFiles(string $user): bool
    {
        if (!preg_match('/^[a-f0-9-]{36}$/iD', $user)) {
            return false;
        }
        $directory = Config::storage() . '/widgets/' . $user;
        if (!is_dir($directory)) {
            return true;
        }
        foreach (glob($directory . '/*', GLOB_NOSORT) ?: [] as $path) {
            if (is_dir($path) && !is_link($path)) {
                return false;
            }
            if (!@unlink($path)) {
                return false;
            }
        }
        return @rmdir($directory) || !is_dir($directory);
    }
}
