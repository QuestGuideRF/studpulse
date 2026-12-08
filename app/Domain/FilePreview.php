<?php

declare(strict_types=1);

namespace StudPulse\Domain;

use DOMDocument;
use DOMXPath;
use ZipArchive;

/**
 * Извлекает содержимое и метаданные файлов для предпросмотра в библиотеке.
 */
final class FilePreview
{
    private const TEXT_LIMIT = 262144;
    private const XML_LIMIT = 2097152;

    public static function mediaKind(string $mime): ?string
    {
        return match ($mime) {
            'image/png', 'image/jpeg', 'image/webp', 'image/gif', 'image/bmp', 'image/x-ms-bmp', 'image/avif', 'image/heic', 'image/heif', 'image/tiff' => 'image',
            'application/pdf' => 'pdf',
            'audio/mpeg', 'audio/wav', 'audio/x-wav', 'audio/ogg', 'audio/flac', 'audio/mp4', 'audio/x-m4a' => 'audio',
            'video/mp4', 'video/webm', 'video/ogg', 'video/quicktime' => 'video',
            default => null,
        };
    }

    public static function mime(string $path): string
    {
        return (new \finfo(FILEINFO_MIME_TYPE))->file($path) ?: 'application/octet-stream';
    }

    public static function read(string $path, string $name): array
    {
        $mime = self::mime($path);
        $kind = self::mediaKind($mime);
        if ($kind !== null) {
            return ['kind' => $kind];
        }

        $extension = strtolower(pathinfo($name, PATHINFO_EXTENSION));
        if (in_array($extension, ['docx', 'xlsx', 'pptx', 'zip'], true)) {
            return self::archive($path, $extension);
        }

        $text = file_get_contents($path, false, null, 0, self::TEXT_LIMIT + 1);
        if ($text === false) {
            return ['kind' => 'unsupported'];
        }

        $partial = strlen($text) > self::TEXT_LIMIT;
        if (str_starts_with($text, "\xFF\xFE") || str_starts_with($text, "\xFE\xFF")) {
            $text = mb_convert_encoding(
                substr($text, 2, self::TEXT_LIMIT - 2),
                'UTF-8',
                str_starts_with($text, "\xFF\xFE") ? 'UTF-16LE' : 'UTF-16BE'
            );
        } else {
            $text = substr($text, 0, self::TEXT_LIMIT);
            if (str_starts_with($text, "\xEF\xBB\xBF")) {
                $text = substr($text, 3);
            }
            if ($partial && !mb_check_encoding($text, 'UTF-8')) {
                $prefix = preg_replace('/[\xC2-\xF4][\x80-\xBF]{0,2}$/D', '', $text);
                if (mb_check_encoding($prefix, 'UTF-8')) {
                    $text = $prefix;
                }
            }
        }
        if (preg_match('/[\x00-\x08\x0B\x0E-\x1F\x7F]/', $text)) {
            return ['kind' => 'unsupported'];
        }
        if (!mb_check_encoding($text, 'UTF-8')) {
            if (!str_starts_with($mime, 'text/')) {
                return ['kind' => 'unsupported'];
            }

            $text = mb_convert_encoding($text, 'UTF-8', 'Windows-1251');
        }
        return ['kind' => 'text', 'text' => $text, 'partial' => $partial];
    }

    private static function archive(string $path, string $extension): array
    {
        if (filesize($path) > 128 * 1024 * 1024) {
            return ['kind' => 'unsupported'];
        }

        $zip = new ZipArchive();
        if ($zip->open($path, ZipArchive::RDONLY) !== true) {
            return ['kind' => 'unsupported'];
        }

        try {
            return match ($extension) {
                'docx' => self::document($zip),
                'xlsx' => self::spreadsheet($zip),
                'pptx' => self::slides($zip),
                default => [
                    'kind' => 'archive',
                    'entries' => array_map(
                        static fn(int $i): string => $zip->getNameIndex($i) ?: '',
                        array_keys(array_fill(0, min($zip->numFiles, 200), true))
                    ),
                    'partial' => $zip->numFiles > 200,
                ],
            };
        } finally {
            $zip->close();
        }
    }

    private static function xml(ZipArchive $zip, string $entry): ?DOMXPath
    {
        $stat = $zip->statName($entry);
        if (!$stat || $stat['size'] > self::XML_LIMIT) {
            return null;
        }

        $xml = $zip->getFromName($entry, self::XML_LIMIT);
        if (
            $xml === false
            || $xml === ''
            || stripos($xml, '<!DOCTYPE') !== false
            || str_contains($xml, "\0")
            || !mb_check_encoding($xml, 'UTF-8')
        ) {
            return null;
        }

        $document = new DOMDocument();

        return $document->loadXML($xml, LIBXML_NONET | LIBXML_COMPACT | LIBXML_NOERROR | LIBXML_NOWARNING) ? new DOMXPath($document) : null;
    }

    private static function paragraphs(DOMXPath $xml): string
    {
        $text = '';
        foreach ($xml->query('//*[local-name()="p"]') as $paragraph) {
            foreach ($xml->query('.//*[local-name()="t" or local-name()="tab" or local-name()="br"]', $paragraph) as $part) {
                $text .= match ($part->localName) {
                    'tab' => "\t",
                    'br' => "\n",
                    default => $part->textContent,
                };
                if (strlen($text) > self::TEXT_LIMIT) {
                    return $text;
                }
            }

            $text .= "\n";
            if (strlen($text) > self::TEXT_LIMIT) {
                break;
            }
        }

        return $text;
    }

    private static function document(ZipArchive $zip): array
    {
        $xml = self::xml($zip, 'word/document.xml');
        if (!$xml) {
            return ['kind' => 'unsupported'];
        }

        $text = self::paragraphs($xml);

        return [
            'kind' => 'document',
            'text' => mb_strcut($text, 0, self::TEXT_LIMIT),
            'partial' => strlen($text) > self::TEXT_LIMIT,
        ];
    }

    private static function slides(ZipArchive $zip): array
    {
        $slides = [];
        for ($i = 1; $i <= 30 && $xml = self::xml($zip, "ppt/slides/slide$i.xml"); ++$i) {
            $slides[] = mb_strcut(self::paragraphs($xml), 0, 4096);
        }

        return $slides ? ['kind' => 'slides', 'slides' => $slides] : ['kind' => 'unsupported'];
    }

    private static function spreadsheet(ZipArchive $zip): array
    {
        $shared = self::xml($zip, 'xl/sharedStrings.xml');
        $strings = $shared ? $shared->query('/*[local-name()="sst"]/*[local-name()="si"]') : null;
        $sheets = [];
        for ($i = 1; $i <= 8 && $xml = self::xml($zip, "xl/worksheets/sheet$i.xml"); ++$i) {
            $rows = [];
            foreach ($xml->query('//*[local-name()="sheetData"]/*[local-name()="row"][position()<=50]') as $row) {
                $values = [];
                foreach ($xml->query('./*[local-name()="c"]', $row) as $cell) {
                    if (!preg_match('/^([A-T])\d+$/D', $cell->getAttribute('r'), $column)) {
                        continue;
                    }
                    $value = $xml->evaluate('string(./*[local-name()="v"])', $cell);
                    if ($cell->getAttribute('t') === 's' && ctype_digit($value)) {
                        $index = (int) $value;
                        $value = $strings && $index < $strings->length ? $strings->item($index)->textContent : '';
                    } elseif ($cell->getAttribute('t') === 'inlineStr') {
                        $value = $xml->evaluate('string(./*[local-name()="is"])', $cell);
                    }
                    $values[ord($column[1]) - 65] = mb_strcut($value, 0, 256);
                }

                if ($values) {
                    $rows[] = array_replace(array_fill(0, max(array_keys($values)) + 1, ''), $values);
                }
            }

            $sheets[] = $rows;
        }

        return $sheets ? ['kind' => 'spreadsheet', 'sheets' => $sheets] : ['kind' => 'unsupported'];
    }
}
