<?php

declare(strict_types=1);

namespace StudPulse\Draw;

/**
 * Формирует пользовательскую сводку по подтверждённым версиям. Постоянные идентификаторы
 * страниц остаются в MySQL и служат только для сравнения следующего снимка.
 */
final class BackupHistory
{
    private const MAX_ENTRIES = 40;
    private const MAX_TEXT_BYTES = 65536;

    /** @return array{state: array, markdown: string} */
    public static function build(array $book, array $pageIds, ?array $previous): array
    {
        $entries = $previous['entries'] ?? [];
        if (($previous['stamp'] ?? null) !== $book['stamp']) {
            $known = array_fill_keys($previous['pages'] ?? [], true);
            $added = [];
            foreach ($pageIds as $index => $id) {
                if (!isset($known[$id])) {
                    $added[] = $index + 1;
                }
            }

            // Дата ревизии сохраняется при повторной отправке и даёт тот же текст при потере ответа.
            if ($previous === null || $added) {
                $time = (new \DateTimeImmutable($book['updated_at'], new \DateTimeZone('UTC')))
                    ->setTimezone(new \DateTimeZone('Europe/Moscow'));
                $heading = '## ' . $time->format('d.m.Y, H:i') . " МСК\n\n";
                $description = $previous === null
                    ? 'Начальный снимок для дальнейшего сравнения.'
                    : 'Добавлены страницы: ' . implode(', ', $added) . ".\nКоличество добавленных страниц: " . count($added) . '.';
                array_unshift($entries, $heading . $description . "\nВсего страниц в тетради: " . count($pageIds) . ".\n");
            }
        }

        $title = preg_replace('/[\x00-\x1f\x7f]+/u', ' ', $book['title']) ?? '';
        $title = strtr($title, ['&' => '&amp;', '<' => '&lt;', '>' => '&gt;', '[' => '\[', ']' => '\]', '*' => '\*', '_' => '\_', "\x60" => '`']);
        $header = "# История изменений\n\nТетрадь: $title\n\n";
        $entries = array_slice($entries, 0, self::MAX_ENTRIES);
        while (strlen($header . implode("\n", $entries)) > self::MAX_TEXT_BYTES) {
            array_pop($entries);
        }

        return [
            'state' => ['stamp' => $book['stamp'], 'pages' => $pageIds, 'entries' => $entries],
            'markdown' => $header . implode("\n", $entries),
        ];
    }
}
