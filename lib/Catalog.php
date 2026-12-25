<?php
declare(strict_types=1);

namespace StudPulse\Ntb;

use StudPulse\Http\ApiError;

final class Catalog
{
    public const FIELDS = [
        '200_A'=>'Название', '200_F'=>'Автор', '010_A'=>'ISBN', '210_C'=>'Издательство',
        'SUJET'=>'Дисциплина или рубрика', 'THESAURUS'=>'Тезаурус', '225_A'=>'Серия', '225_I'=>'Подсерия',
        '207_A'=>'Выпуск', '675_A'=>'УДК', '902_A'=>'ББК', '901_A'=>'УДК без таблицы',
        'COTE'=>'Полочный индекс', 'CODBARE'=>'Штрихкод', 'INVENTAIRE'=>'Инвентарный номер',
        '101_A'=>'Язык', '210_A'=>'Место издания', 'RGNR_A'=>'Жанр', '327_A'=>'Примечание',
        'SECTION'=>'Секция',
    ];
    public const TYPES = [
        1=>'Книга', 4=>'Периодика', 5=>'Выпуск', 6=>'Статья', 7=>'Книга (аналитическое описание)',
        9=>'Многотомник', 10=>'Смешанный комплект', 30=>'Электронный ресурс',
        31=>'Электронный ресурс (аналитическое описание)', 35=>'Автореферат', 40=>'Отчёт', 44=>'Диссертация',
    ];
    public const BRANCHES = [
        9=>'Учебный абонемент', 11=>'Учебный читальный зал', 3=>'Научный абонемент',
        4=>'Научный читальный зал', 5=>'Книгохранение', 14=>'Зал периодики',
        1=>'НТБ МЭИ', 13=>'Метод.', 12=>'ОНО', 6=>'ОНТИ', 8=>'ООПЛ', 7=>'СБО', 10=>'Ха',
    ];

    public static function id(mixed $id): string
    {
        if (!is_string($id) || !preg_match('/^[1-9]\d{0,11}$/D', $id)) {
            throw new ApiError(422, 'NTB_ID', 'Некорректный номер записи.');
        }
        return $id;
    }

    public static function form(array $params): array
    {
        $conditions = $params['conditions'] ?? null;
        $invalid = new ApiError(422, 'NTB_QUERY', 'Проверьте условия поиска. Можно задать от одного до пяти условий.');
        if (!is_array($conditions) || !array_is_list($conditions) || !$conditions || count($conditions) > 5) {
            throw $invalid;
        }
        $data = [];
        foreach ($conditions as $n => $row) {
            $value = $row['value'] ?? null;
            $field = $row['field'] ?? null;
            $operator = $row['oper'] ?? 'AND';
            if (!is_string($field) || !isset(self::FIELDS[$field]) || !is_string($value)
                || !preg_match('/[\p{L}\d]/u', $value) || mb_strlen($value) > 180 || preg_match('/[\x00-\x1f]/', $value)
                || !in_array($operator, ['AND','OR','NOT'], true)) {
                throw $invalid;
            }
            $data[$n + 1] = ['oper'=>$n ? $operator : 'AND', 'field'=>$field, 'value'=>trim($value)];
        }
        $start = $params['start'] ?? '';
        $end = $params['end'] ?? '';
        foreach ([$start,$end] as $year) {
            if (!is_string($year) || ($year !== '' && !preg_match('/^[1-9]\d{3}$/D', $year))) {
                throw new ApiError(422, 'NTB_YEAR', 'Укажите год четырьмя цифрами.');
            }
        }
        if ($start !== '' || $end !== '') {
            if ($end !== '' && $start !== '' && $end < $start) {
                throw new ApiError(422, 'NTB_YEAR', 'Год начала периода позже года окончания.');
            }
            $data['between']['210_D'] = compact('start','end');
        }
        if (($params['electronic'] ?? false) === true) {
            $data['exist']['856_U'] = 1;
        }
        $select = static function (mixed $value, array $choices) use ($invalid): array {
            if ($value === '') {
                return ['all'=>1];
            }
            if (!is_string($value) || !isset($choices[$value])) {
                throw $invalid;
            }
            return ['all'=>0, $value=>1];
        };
        $data['Notice']['Categ'] = $select($params['type'] ?? '', self::TYPES);
        $data['libs']['default'] = $select($params['branch'] ?? '', self::BRANCHES);
        return ['_method'=>'POST', 'data'=>$data];
    }

    public static function records(string $xml): array
    {
        return self::searchResult($xml, PHP_INT_MAX)['items'];
    }

    public static function searchResult(string $xml, int $limit = PHP_INT_MAX): array
    {
        if (strlen($xml) > 4194304) {
            throw new ApiError(422, 'NTB_SIZE', 'Слишком большой ответ. Уточните запрос.');
        }
        if (stripos($xml, '<!DOCTYPE') !== false || stripos($xml, '<!ENTITY') !== false || str_contains($xml, "\0")
            || trim($xml) === '') {
            throw Transport::unexpected();
        }
        $dom = new \DOMDocument();
        if (!$dom->loadXML($xml, LIBXML_NONET | LIBXML_NOERROR | LIBXML_NOWARNING) || $dom->doctype) {
            throw Transport::unexpected();
        }
        $root = $dom->documentElement;
        if ($root->tagName === 'error') {
            if (Transport::text($root) === 'По заданному критерию ничего не найдено') {
                return ['items' => [], 'state' => 'empty', 'skipped' => 0, 'unsupportedSources' => 0, 'conflicts' => 0, 'limited' => false];
            }
            throw new ApiError(422, 'NTB_SEARCH', 'Каталог не смог выполнить поиск. Уточните запрос.');
        }
        if ($root->tagName !== 'Notices') {
            throw Transport::unexpected();
        }
        $xp = new \DOMXPath($dom);
        $sources = $xp->query('/Notices/source[@name="default"]');
        $unsupported = $xp->query('/Notices/source[@name and @name!="default"]')->length;
        if (!$sources->length && $unsupported) {
            throw new ApiError(502, 'NTB_SOURCE', 'Каталог вернул записи другого источника. Откройте поиск в OPAC.');
        }
        if (!$sources->length && $root->childElementCount) {
            throw Transport::unexpected();
        }
        $items = $conflicts = [];
        $skipped = $xp->query('/Notices/*[not(self::source[@name="default"])]')->length
            + $xp->query('/Notices/source[@name="default"]/*[not(self::notice)]')->length;
        $limited = false;
        foreach ($xp->query('/Notices/source[@name="default"]/notice') as $node) {
            $get = static fn(string $key): string => trim($node->getAttribute($key));
            $id = $get('IdNotice');
            if (!preg_match('/^[1-9]\d{0,11}$/D', $id) || $get('Titre') === '') {
                $skipped++;
                continue;
            }
            if (!isset($items[$id]) && count($items) >= $limit) {
                $limited = true;
                continue;
            }
            $book = [
                'id' => $id, 'title' => mb_substr($get('Titre'), 0, 1000), 'author' => mb_substr($get('Auteur'), 0, 400),
                'publisher' => mb_substr($get('Editeur'), 0, 250), 'year' => mb_substr($get('Date'), 0, 24),
                'isbn' => mb_substr($get('ISBN'), 0, 64), 'shelf' => mb_substr($get('Cote'), 0, 100),
                'type' => mb_substr($get('Libelle'), 0, 100) ?: (self::TYPES[$get('Categ')] ?? ''),
                'doc' => Elib::document($get('URL')), 'linked' => $get('URL') !== '',
                'total' => self::count($get('total')), 'available' => self::count($get('availible')),
            ];
            if (!isset($items[$id])) {
                $items[$id] = $book;
                continue;
            }
            foreach ($book as $field => $value) {
                if ($field === 'linked') {
                    $items[$id][$field] = $items[$id][$field] || $value;
                } elseif (!isset($conflicts[$id][$field]) && $value !== null && $value !== '') {
                    $previous = $items[$id][$field];
                    if ($previous === null || $previous === '') {
                        $items[$id][$field] = $value;
                    } elseif ($previous !== $value) {
                        $conflicts[$id][$field] = true;
                        if (in_array($field, ['doc', 'total', 'available'], true)) {
                            $items[$id][$field] = null;
                        }
                    }
                }
            }
        }
        foreach ($conflicts as $id => $fields) {
            if (isset($fields['title'])) {
                $items[$id]['doc'] = $items[$id]['total'] = $items[$id]['available'] = null;
            }
        }
        if (!$items && $skipped) {
            throw Transport::unexpected();
        }
        return [
            'items' => array_values($items),
            'state' => $skipped || $conflicts || $limited ? 'partial' : ($items ? 'ok' : 'empty'),
            'skipped' => $skipped, 'unsupportedSources' => $unsupported, 'conflicts' => count($conflicts), 'limited' => $limited,
        ];
    }

    private static function count(string $value): ?int
    {
        return ctype_digit($value) && strlen($value) <= 9 ? (int)$value : null;
    }

    public static function details(string $html, string $id): array
    {
        $xp = Transport::html($html);
        $get = static fn(string $path) => Transport::text($xp->query($path)->item(0), 1000);
        $base = '//div[contains(concat(" ", normalize-space(@class), " "), " bookdetails ")]';
        $title = $get($base . '//a[@class="big1"]');
        if (!$title) {
            throw Transport::unexpected();
        }
        $description = $get($base . '//small');
        preg_match('/\b(\d{4})\s*г\./u', $description, $year);
        preg_match('/ISBN\s*:?\s*([\d\-–Xx]+)/u', $description, $isbn);
        $linked = false;
        $docs = [];
        $pattern = '~/notices/doRedirect/IdNotice:' . self::id($id) . '/(?:source:default/)?DetailPageURL:(.+)$~iD';
        foreach ($xp->query($base . '//a/@href') as $href) {
            if (preg_match($pattern, $href->value, $match)) {
                $doc = Elib::document(rawurldecode($match[1]));
            } elseif (preg_match('~^https?://elib\.mpei\.ru/~i', $href->value)) {
                $doc = Elib::document($href->value);
            } else {
                continue;
            }
            $linked = true;
            if ($doc !== null) {
                $docs[$doc] = $doc;
            }
        }
        $count = $get('//span[@class="exmpcount"]');
        preg_match('/(\d+)\s+из\s+(\d+)/u', $count, $copies);
        return [
            'id' => $id, 'title' => $title, 'author' => $get($base . '//a[contains(@href,"/auteurs/")]'),
            'publisher' => $get($base . '//a[contains(@href,"/editeurs/")]'), 'year' => $year[1] ?? '',
            'isbn' => $isbn[1] ?? '', 'type' => $get($base . '/b'),
            'shelf' => $get('//*[@id="ISBD"]/b[1]/following-sibling::text()[normalize-space()][1]'),
            'doc' => count($docs) === 1 ? reset($docs) : null, 'linked' => $linked,
            'total' => isset($copies[2]) ? self::count($copies[2]) : null,
            'available' => isset($copies[1]) ? self::count($copies[1]) : null,
        ];
    }

    public static function copies(string $html, string $id): array
    {
        $xp = Transport::html($html);
        $table = '//table[@id="ExempTable"]';
        $head = $xp->query($table . '//th');
        $labels = [];
        foreach ($head as $cell) {
            $labels[] = mb_strtolower(Transport::text($cell));
        }
        if ($labels !== ['филиал', 'фонд', 'всего', 'доступно для брони', 'доступно для выдачи', 'бронирование']) {
            throw Transport::unexpected();
        }
        $list = [];
        foreach ($xp->query($table . '//tr[td]') as $row) {
            $cells = $xp->query('./td', $row);
            if ($cells->length !== count($labels)) {
                throw Transport::unexpected();
            }
            $href = $xp->query('.//a/@href', $cells[5])->item(0)?->nodeValue ?? '';
            $reserve = self::count(Transport::text($cells[3]));
            $path = '/OpacUnicode/index.php?url=/books/reserve/' . self::id($id);
            $valid = $reserve > 0 && preg_match('~^' . preg_quote($path, '~') . '/IdAnnexe:([1-9]\d{0,7})/IdFonds:([1-9]\d{0,7})$~D', $href, $match);
            $branch = Transport::text($cells[0]);
            $list[] = [
                'branch' => $branch, 'fund' => Transport::text($cells[1]), 'department' => Directory::fund($branch),
                'total' => self::count(Transport::text($cells[2])), 'reserve' => $reserve,
                'issue' => self::count(Transport::text($cells[4])),
                'order' => $valid ? ['branch' => $match[1], 'fund' => $match[2]] : null,
            ];
        }
        return $list;
    }
}
