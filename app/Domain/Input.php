<?php
declare(strict_types=1);
namespace StudPulse\Domain;
use StudPulse\Http\ApiError;
/**
 * Разбирает и проверяет общие входные параметры API, сохраняя единые форматы ошибок.
 */
final class Input
{
    public static function text(array $data, string $key, int $max = 180, bool $required = true, ?int $maxBytes = null): string
    {
        if (isset($data[$key]) && !is_string($data[$key])) {
            throw new ApiError(422, 'VALIDATION', 'Некорректное поле: ' . $key);
        }
        $s = trim($data[$key] ?? '');
        if ($required && $s === '' || mb_strlen($s) > $max || str_contains($s, "\0")) {
            throw new ApiError(422, 'VALIDATION', 'Проверьте поле: ' . $key);
        }
        if ($maxBytes !== null && strlen($s) > $maxBytes) {
            throw new ApiError(422, 'VALIDATION', 'Слишком большой объём текста. Сократите описание.');
        }
        return $s;
    }
    public static function id(mixed $value): ?string
    {
        if ($value === null || $value === '') {
            return null;
        }
        if (!is_string($value) || !preg_match('/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i', $value)) {
            throw new ApiError(422, 'VALIDATION', 'Некорректный идентификатор');
        }
        return $value;
    }
    public static function revision(array $data): int
    {
        if (!isset($data['revision']) || !is_int($data['revision']) || $data['revision'] < 1) {
            throw new ApiError(422, 'REVISION_REQUIRED', 'Укажите актуальную версию');
        }
        return $data['revision'];
    }
    public static function date(mixed $s): ?string
    {
        if ($s === null || $s === '') {
            return null;
        }
        if (
            !is_string($s)
            || !preg_match('/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2})?(?:Z|[+-]\d{2}:\d{2})$/', $s)
        ) {
            throw new ApiError(422, 'VALIDATION', 'Дата должна содержать часовой пояс');
        }
        try {
            $d = new \DateTimeImmutable($s);
        } catch (\Exception) {
            throw new ApiError(422, 'VALIDATION', 'Некорректная дата');
        }
        $errors = \DateTimeImmutable::getLastErrors();
        if ($errors && ($errors['warning_count'] || $errors['error_count'])) {
            throw new ApiError(422, 'VALIDATION', 'Некорректная календарная дата');
        }
        if ($d->format('Y') < '2000' || $d->format('Y') > '2100') {
            throw new ApiError(422, 'VALIDATION', 'Дата вне диапазона');
        }
        return $d->setTimezone(new \DateTimeZone('UTC'))->format('Y-m-d H:i:s');
    }
    public static function day(mixed $value): \DateTimeImmutable
    {
        if (!is_string($value) || !preg_match('/^20\d{2}-\d{2}-\d{2}$/D', $value)) {
            throw new ApiError(422, 'INVALID_DATE', 'Укажите дату в формате ГГГГ-ММ-ДД.');
        }
        $day = \DateTimeImmutable::createFromFormat('!Y-m-d', $value, new \DateTimeZone('Europe/Moscow'));
        if (!$day || $day->format('Y-m-d') !== $value) {
            throw new ApiError(422, 'INVALID_DATE', 'Некорректная календарная дата.');
        }
        return $day;
    }
    public static function lessonId(mixed $value): string
    {
        if (!is_string($value) || !preg_match('/^[0-9a-f]{64}$/D', $value)) {
            throw new ApiError(422, 'INVALID_LESSON', 'Укажите идентификатор занятия из расписания.');
        }
        return $value;
    }
    public static function page(): array
    {
        $limit = max(1, min(50, (int) ($_GET['limit'] ?? 30)));
        $cursor = $_GET['cursor'] ?? null;
        if ($cursor !== null && (!is_string($cursor) || !preg_match('/^[0-9a-f-]{36}$/i', $cursor))) {
            throw new ApiError(422, 'INVALID_CURSOR', 'Некорректный cursor');
        }
        return [$limit, $cursor];
    }
}
