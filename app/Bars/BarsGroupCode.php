<?php
declare(strict_types=1);
namespace StudPulse\Bars;
/**
 * Приводит обозначения учебных групп из разных источников к сопоставимому виду.
 */
final class BarsGroupCode
{
    public static function key(string $code): string
    {
        return mb_strtoupper(preg_replace('/[\s\-‐‑–—]+/u', '', $code) ?? $code);
    }
    public static function label(string $text): bool
    {
        return in_array(
            trim(mb_strtolower($text), " :"),
            ['группа', 'учебная группа', 'шифр группы', 'код группы'],
            true
        );
    }
    public static function from(string $text): string
    {
        $text = preg_replace('/[\x{200B}-\x{200F}\x{FEFF}]/u', '', $text) ?? '';
        $text = trim(preg_replace('/[\p{Z}\s]+/u', ' ', $text) ?? '');
        $text = preg_replace('/\s*[\p{Pd}\x{2212}]\s*/u', '-', $text) ?? '';
        if (
            mb_strlen($text) > 40
            || !preg_match('/^(?=.*\p{L})(?=.*\p{N})[\p{L}\p{N}]+(?:[-. ][\p{L}\p{N}]+)*$/uD', $text)
        ) {
            return '';
        }
        return mb_strtoupper($text);
    }
}
