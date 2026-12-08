<?php

declare(strict_types=1);

namespace StudPulse\Draw;

/**
 * Проверяет профиль резервного PDF, который создаёт Draw. Содержимое графических потоков здесь не декодируется.
 */
final class BackupPdfStructure
{
    private const SPACE = '[\x00\x09\x0a\x0c\x0d\x20]';
    private const MAX_OBJECTS = 250000;
    private const MAX_DICTIONARY = 524288;

    private array $offsets = [];
    private array $generations = [];
    private int $xrefOffset;

    private function __construct(private $file, private int $size)
    {
    }

    /** @param list<array{0: float, 1: float}> $pages Размеры листов в порядке манифеста Draw. */
    public static function matches($file, array $pages, string $stamp, string $archiveSha): bool
    {
        $size = fstat($file)['size'] ?? 0;
        try {
            $reader = new self($file, $size);
            $catalog = $reader->catalog();
            if (
                ($catalog['/SPDrawStamp'] ?? null) !== '(' . $stamp . ')'
                || ($catalog['/SPDrawArchive'] ?? null) !== '(' . $archiveSha . ')'
            ) {
                return false;
            }

            return $reader->pagesMatch($catalog['/Pages'] ?? null, $pages);
        } catch (\UnexpectedValueException) {
            return false;
        } finally {
            rewind($file);
        }
    }

    private static function invalid(): never
    {
        throw new \UnexpectedValueException('Некорректная структура резервного PDF Draw.');
    }

    private function read(int $offset, int $length): string
    {
        if ($offset < 0 || $length < 0 || $offset > $this->size || fseek($this->file, $offset) !== 0) {
            self::invalid();
        }
        $bytes = stream_get_contents($this->file, min($length, $this->size - $offset));
        if ($bytes === false) {
            self::invalid();
        }
        return $bytes;
    }

    private function catalog(): array
    {
        if ($this->size < 64 || !preg_match('/^%PDF-1\.[4-7](?:\r\n|\n|\r)/', $this->read(0, 16))) {
            self::invalid();
        }
        $tailOffset = max(0, $this->size - 4096);
        $tail = $this->read($tailOffset, 4096);
        $space = self::SPACE;
        if (!preg_match("~(?:^|[\r\n])startxref{$space}+([0-9]{1,10}){$space}+%%EOF{$space}*$~D", $tail, $end, PREG_OFFSET_CAPTURE)) {
            self::invalid();
        }
        $this->xrefOffset = (int) $end[1][0];
        $trailerEnd = $tailOffset + $end[0][1];
        if ($this->xrefOffset < 9 || $this->xrefOffset >= $trailerEnd || fseek($this->file, $this->xrefOffset) !== 0) {
            self::invalid();
        }
        if (!preg_match('/^xref[ \t]*\r?\n$/D', fgets($this->file, 64) ?: '')) {
            self::invalid();
        }

        $lastNumber = -1;
        $objects = 0;
        while (($line = fgets($this->file, 64)) !== false) {
            if (trim($line) === 'trailer') {
                break;
            }
            if (trim($line) === '' && ftell($this->file) < $trailerEnd) {
                continue;
            }
            if (!preg_match('/^([0-9]{1,7})[ \t]+([0-9]{1,7})[ \t]*\r?\n$/D', $line, $range)) {
                self::invalid();
            }
            $number = (int) $range[1];
            $count = (int) $range[2];
            if ($number <= $lastNumber || $count < 1 || ($objects += $count) > self::MAX_OBJECTS) {
                self::invalid();
            }
            for ($remaining = $count; $remaining > 0; --$remaining, ++$number) {
                $entry = fgets($this->file, 32) ?: '';
                if (!preg_match('/^([0-9]{10}) ([0-9]{5}) ([nf]) ?\r?\n$/D', $entry, $match)) {
                    self::invalid();
                }
                if ($match[3] === 'n') {
                    $offset = (int) $match[1];
                    if ($number === 0 || $offset < 9 || $offset >= $this->xrefOffset || (int) $match[2] > 65534) {
                        self::invalid();
                    }
                    $this->offsets[$number] = $offset;
                    $this->generations[$number] = (int) $match[2];
                }
            }
            $lastNumber = $number - 1;
        }
        $position = ftell($this->file);
        if ($line === false || $position === false || $trailerEnd <= $position || $trailerEnd - $position > 4096) {
            self::invalid();
        }
        $trailer = $this->read($position, $trailerEnd - $position);
        $cursor = 0;
        $dictionary = self::value($trailer, $cursor);
        if (
            !is_array($dictionary)
            || ($dictionary['/Size'] ?? null) !== $lastNumber + 1
            || array_intersect(['/Prev', '/XRefStm', '/Encrypt'], array_keys($dictionary))
            || trim(substr($trailer, $cursor)) !== ''
        ) {
            self::invalid();
        }

        // Проверяем адреса всех объектов, включая ресурсы, отсутствующие в дереве страниц.
        asort($this->offsets, SORT_NUMERIC);
        foreach ($this->offsets as $number => $offset) {
            $this->objectHeader($number, $offset, 64);
        }
        [$catalog] = $this->dictionary($dictionary['/Root'] ?? null);
        if (($catalog['/Type'] ?? null) !== '/Catalog') {
            self::invalid();
        }
        return $catalog;
    }

    private function objectHeader(int $number, int $offset, int $limit): array
    {
        $source = $this->read($offset, min($limit, $this->xrefOffset - $offset));
        $space = self::SPACE;
        $generation = $this->generations[$number];
        if (!preg_match("~^{$number}{$space}+{$generation}{$space}+obj(?={$space}|[<\[/])~", $source, $header)) {
            self::invalid();
        }
        return [$source, strlen($header[0])];
    }

    /** @return array{0:array,1:string,2:int,3:int} Словарь, буфер, позиция после словаря, адрес объекта. */
    private function dictionary(mixed $reference): array
    {
        if (!is_array($reference) || !isset($reference['ref'])) {
            self::invalid();
        }
        [$number, $generation] = $reference['ref'];
        if (!isset($this->offsets[$number]) || $this->generations[$number] !== $generation) {
            self::invalid();
        }
        $offset = $this->offsets[$number];
        for ($length = 4096; ; $length = min(self::MAX_DICTIONARY, $length * 4)) {
            [$source, $cursor] = $this->objectHeader($number, $offset, $length);
            try {
                if (!str_starts_with(ltrim(substr($source, $cursor), "\x00\t\n\f\r "), '<<')) {
                    self::invalid();
                }
                $values = self::value($source, $cursor);
                if (!is_array($values)) {
                    self::invalid();
                }
                return [$values, $source, $cursor, $offset];
            } catch (\UnexpectedValueException) {
                if (strlen($source) < $length || $length >= self::MAX_DICTIONARY) {
                    self::invalid();
                }
            }
        }
    }

    private static function value(string $source, int &$cursor, int $depth = 0): mixed
    {
        if ($depth > 20) {
            self::invalid();
        }
        $space = self::SPACE;
        if (preg_match("~\G(?:{$space}+|%[^\r\n]*)+~", $source, $skip, 0, $cursor)) {
            $cursor += strlen($skip[0]);
        }
        if (!preg_match(
            '~\G(?:<<|>>|\[|\]|/[^\x00\x09\x0a\x0c\x0d\x20()<>\[\]{}/%]+|<[\da-fA-F\s]*>'
                . '|\((?:[^()\\\\]|\\\\[\s\S])*\)|[+-]?(?:\d+\.\d*|\.\d+|\d+)|true|false|null)~',
            $source,
            $match,
            0,
            $cursor
        )) {
            self::invalid();
        }
        $token = $match[0];
        $cursor += strlen($token);
        if ($token === '[' || $token === '<<') {
            $dictionary = $token === '<<';
            $end = $dictionary ? '>>' : ']';
            $values = [];
            while (true) {
                $value = self::value($source, $cursor, $depth + 1);
                if ($value === $end) {
                    return $values;
                }
                if ($dictionary) {
                    if (!is_string($value) || !str_starts_with($value, '/') || array_key_exists($value, $values)) {
                        self::invalid();
                    }
                    $values[$value] = self::value($source, $cursor, $depth + 1);
                } else {
                    if ($value === '>>') {
                        self::invalid();
                    }
                    $values[] = $value;
                }
            }
        }
        if (is_numeric($token)) {
            if (
                ctype_digit($token)
                && preg_match("~\G{$space}+([0-9]{1,5}){$space}+R(?={$space}|[\]/>])~", $source, $ref, 0, $cursor)
            ) {
                $cursor += strlen($ref[0]);
                return ['ref' => [(int) $token, (int) $ref[1]]];
            }
            return str_contains($token, '.') ? (float) $token : (int) $token;
        }
        return $token;
    }

    private function pagesMatch(mixed $root, array $expected): bool
    {
        $visited = [];
        $index = 0;
        $walk = function (mixed $reference, mixed $parent, int $depth) use (&$walk, &$visited, &$index, $expected): int {
            $number = is_array($reference) ? $reference['ref'][0] ?? null : null;
            if ($number === null || isset($visited[$number]) || $depth > 32) {
                self::invalid();
            }
            $visited[$number] = true;
            [$page] = $this->dictionary($reference);
            if (
                ($page['/Parent'] ?? null) !== $parent
                || array_intersect(['/CropBox', '/Rotate', '/UserUnit'], array_keys($page))
            ) {
                self::invalid();
            }
            if (($page['/Type'] ?? null) === '/Pages') {
                $children = $page['/Kids'] ?? null;
                if (!is_array($children) || !array_is_list($children) || !$children) {
                    self::invalid();
                }
                $count = 0;
                foreach ($children as $child) {
                    $count += $walk($child, $reference, $depth + 1);
                }
                if (($page['/Count'] ?? null) !== $count) {
                    self::invalid();
                }
                return $count;
            }

            $box = $page['/MediaBox'] ?? null;
            if (
                ($page['/Type'] ?? null) !== '/Page' || $parent === null || !isset($expected[$index])
                || !is_array($box) || !array_is_list($box) || count($box) !== 4
                || count(array_filter($box, static fn (mixed $value): bool => is_numeric($value) && is_finite((float) $value))) !== 4
                || abs(($box[2] - $box[0]) - $expected[$index][0]) > 0.1
                || abs(($box[3] - $box[1]) - $expected[$index][1]) > 0.1
            ) {
                self::invalid();
            }
            $contents = $page['/Contents'] ?? null;
            $contents = is_array($contents) && array_is_list($contents) ? $contents : [$contents];
            if (!$contents) {
                self::invalid();
            }
            foreach ($contents as $stream) {
                $this->checkStream($stream);
            }
            $images = $page['/Resources']['/XObject'] ?? null;
            if (!is_array($images) || !$images) {
                self::invalid();
            }
            foreach ($images as $stream) {
                $image = $this->checkStream($stream);
                if (($image['/Subtype'] ?? null) !== '/Image') {
                    self::invalid();
                }
                if (isset($image['/SMask'])) {
                    $this->checkStream($image['/SMask']);
                }
            }
            ++$index;
            return 1;
        };
        return $walk($root, null, 0) === count($expected);
    }

    private function checkStream(mixed $reference): array
    {
        [$dictionary, $source, $cursor, $offset] = $this->dictionary($reference);
        $length = $dictionary['/Length'] ?? null;
        $space = self::SPACE;
        if (
            !is_int($length) || $length < 0 || $length > $this->xrefOffset
            || !preg_match("~\G{$space}*stream(?:\r\n|\n)~", $source, $start, 0, $cursor)
        ) {
            self::invalid();
        }
        $end = $offset + $cursor + strlen($start[0]) + $length;
        if ($end >= $this->xrefOffset || !preg_match("~^{$space}*endstream{$space}+endobj(?={$space}|$)~", $this->read($end, 96))) {
            self::invalid();
        }
        return $dictionary;
    }
}
