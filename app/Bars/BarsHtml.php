<?php
declare(strict_types=1);
namespace StudPulse\Bars;
use StudPulse\Http\ApiError;
/**
 * Преобразует HTML-ответы БАРС в структурированные данные, пригодные для отображения в StudPulse.
 */
final class BarsHtml
{
    public static function document(string $html): \DOMXPath
    {
        $doc = new \DOMDocument();
        $previous = libxml_use_internal_errors(true);
        try {
            $doc->loadHTML(
                '<?xml encoding="UTF-8">' . ($html ?: '<html></html>'),
                LIBXML_NONET | LIBXML_NOERROR | LIBXML_NOWARNING
            );
        } finally {
            libxml_clear_errors();
            libxml_use_internal_errors($previous);
        }
        return new \DOMXPath($doc);
    }
    public static function text(\DOMNode $node): string
    {
        return trim(preg_replace('/\s+/u', ' ', str_replace("\u{00a0}", ' ', $node->textContent)) ?? '');
    }
    public static function authState(string $html, ?\DOMXPath $xpath = null): array
    {
        $xpath ??= self::document($html);
        if ($xpath->query('//table[@id="tbl__PartialListStudent"]')->length) {
            return ['stage' => 'profiles'];
        }
        $codeInputs = $xpath->query('//input[translate(@name,"ABCDEFGHIJKLMNOPQRSTUVWXYZ","abcdefghijklmnopqrstuvwxyz")="af2_code" or translate(@id,"ABCDEFGHIJKLMNOPQRSTUVWXYZ","abcdefghijklmnopqrstuvwxyz")="af2_code"]');
        $activeCode = false;
        $codeForm = null;
        foreach ($codeInputs as $input) {
            if (!self::visible($input)) {
                continue;
            }
            $activeCode = true;
            for ($node = $input->parentNode; $node instanceof \DOMElement; $node = $node->parentNode) {
                if (strtolower($node->tagName) === 'form') {
                    $codeForm = $node;
                    break;
                }
            }
            $codeForm ??= $input->parentNode;
            break;
        }
        $passwordForm = false;
        foreach ($xpath->query('//input[translate(@type,"ABCDEFGHIJKLMNOPQRSTUVWXYZ","abcdefghijklmnopqrstuvwxyz")="password" or translate(@name,"ABCDEFGHIJKLMNOPQRSTUVWXYZ","abcdefghijklmnopqrstuvwxyz")="password"]') as $input) {
            if (
                strtolower($input->getAttribute('name')) !== 'af2_code'
                && strtolower($input->getAttribute('id')) !== 'af2_code'
                && self::visible($input)
            ) {
                $passwordForm = true;
            }
        }
        if (
            $passwordForm
            && (!$activeCode || !$codeForm instanceof \DOMElement || stripos($codeForm->getAttribute('action'), '/Auth/LoginCode') === false)
        ) {
            return ['stage' => 'password'];
        }
        $providers = [];
        $default = null;
        $scriptDefault = null;
        $labels = ['1' => 'Telegram', '2' => 'ВКонтакте', '3' => 'MAX'];
        $pattern = '~\baf2_code_send\s*\(\s*[^,\r\n]{1,160}?\s*,\s*(?<q>[\x22\x27])(?<url>[^\x22\x27]*/Auth/JSON_SendAF2_Code(?:\?[^\x22\x27]*)?)\k<q>\s*,\s*(?:(?<vq>[\x22\x27])(?<id>[123])\k<vq>|(?<bare>[123])\b|(?<variable>[a-zA-Z_$][a-zA-Z0-9_$]*))\s*(?=,|\))~i';
        $inline = '';
        foreach ($xpath->query('//script[not(@src)]') as $script) {
            $inline .= "\n" . $script->textContent;
        }
        foreach ($xpath->query('//*[@onclick or @href or @onchange or @data-bind or @data-click] | //script[not(@src)]') as $node) {
            $script = $node->nodeName === 'script' ? $node->textContent : '';
            if ($node->nodeName !== 'script') {
                foreach ($node->attributes as $attribute) {
                    if (stripos($attribute->value, 'af2_code_send') !== false) {
                        $script .= "\n" . $attribute->value;
                    }
                }
            }
            $script = html_entity_decode($script, ENT_QUOTES | ENT_HTML5, 'UTF-8');
            if (!preg_match_all($pattern, $script, $matches, PREG_SET_ORDER)) {
                continue;
            }
            foreach ($matches as $match) {
                $id = $match['id'] ?? '' ?: $match['bare'] ?? '';
                if ($id === '' && !empty($match['variable'])) {
                    $assignment = '~(?<![a-zA-Z0-9_$])' . preg_quote($match['variable'], '~') . '\s*=\s*([\x22\x27]?)([123])\1\s*(?=[,;\r\n]|$)~';
                    preg_match_all($assignment, $inline, $values);
                    $ids = array_values(array_unique($values[2] ?? []));
                    if (count($ids) === 1) {
                        $id = $ids[0];
                    }
                }
                if (!isset($labels[$id])) {
                    continue;
                }
                $providers[$id] = ['id' => $id, 'name' => $labels[$id]];
                if ($node->nodeName === 'script' && $scriptDefault === null) {
                    $scriptDefault = $id;
                }
            }
        }
        if ($activeCode && $codeForm) {
            foreach ($xpath->query('.//input | .//select', $codeForm) as $field) {
                $name = strtolower(str_replace(['_', '-'], '', $field->getAttribute('name') ?: $field->getAttribute('id')));
                if (
                    !in_array(
                        $name,
                        [
                            'tid',
                            'af2tid',
                            'af2provider',
                            'af2providerid',
                            'provider',
                            'providerid',
                            'af2type',
                            'af2typeid',
                            'typeaf2',
                        ],
                        true
                    )
                ) {
                    continue;
                }
                $id = $field->tagName === 'select' ? $xpath->query('./option[@selected]', $field)->item(0)?->getAttribute('value') ?? '' : $field->getAttribute('value');
                if (isset($labels[$id])) {
                    $default = $id;
                    $providers[$id] = ['id' => $id, 'name' => $labels[$id]];
                }
            }
            $hints = [];
            foreach ($xpath->query('//p | //label | //span | //small | //div | //input[@placeholder]') as $element) {
                $text = $element->tagName === 'input' ? $element->getAttribute('placeholder') : self::text($element);
                if (
                    mb_strlen($text) > 300
                    || !preg_match(
                        '/(?:код.{0,80}(?:отправ|выслан|прид[её]т|получ|через|из\s)|(?:отправ|получ).{0,80}код)/ui',
                        $text
                    )
                ) {
                    continue;
                }
                preg_match_all(
                    '/(?<!\p{L})(?:max|макс|вконтакте|вк|vk|telegram|телеграм(?:е|а)?|тг)(?!\p{L})/ui',
                    $text,
                    $names
                );
                $lineIds = [];
                foreach ($names[0] as $name) {
                    $id = match (mb_strtolower($name)) {
                        'max', 'макс' => '3',
                        'вконтакте', 'вк', 'vk' => '2',
                        default => '1',
                    };
                    $lineIds[$id] = $id;
                }
                if (count($lineIds) === 1) {
                    $hints += $lineIds;
                }
            }
            if (count($hints) === 1) {
                $id = (string) reset($hints);
                $default ??= $id;
                $providers[$id] = ['id' => $id, 'name' => $labels[$id]];
            }
        }
        if ($activeCode || $providers) {
            $providers = array_values($providers);
            return [
                'stage' => 'two_factor',
                'codeInput' => $activeCode,
                'providers' => $providers,
                'provider' => $default ?? $scriptDefault ?? $providers[0]['id'] ?? null,
            ];
        }
        return ['stage' => 'unknown'];
    }
    public static function visible(\DOMElement $element): bool
    {
        if (strtolower($element->getAttribute('type')) === 'hidden') {
            return false;
        }
        for ($node = $element; $node instanceof \DOMElement; $node = $node->parentNode) {
            if (in_array(strtolower($node->tagName), ['template', 'noscript', 'script', 'style'], true)) {
                return false;
            }
            if (
                preg_match('/(?:^|\s)collapse(?:\s|$)/', $node->getAttribute('class'))
                && !preg_match('/(?:^|\s)(?:show|in)(?:\s|$)/', $node->getAttribute('class'))
            ) {
                return false;
            }
            if (
                $node->hasAttribute('hidden')
                || strtolower($node->getAttribute('aria-hidden')) === 'true'
                || preg_match(
                    '/(?:display\s*:\s*none|visibility\s*:\s*hidden)/i',
                    $node->getAttribute('style')
                )
                || preg_match('/(?:^|\s)(?:d-none|hidden|hide)(?:\s|$)/', $node->getAttribute('class'))
            ) {
                return false;
            }
        }
        return true;
    }
    private const PROFILE_HEADINGS = './thead/tr[1]/*[self::th or self::td] | ./tr[1]/th | ./tbody/tr[1]/th';
    /** Только на странице списка студентов допускаем другое имя таблицы. */
    private static function profileTable(\DOMXPath $xpath): ?\DOMElement
    {
        $table = $xpath->query('//table[@id="tbl__PartialListStudent"]')->item(0);
        if ($table) {
            return $table;
        }
        $candidate = null;
        foreach ($xpath->query('//table') as $table) {
            $headings = $xpath->query(self::PROFILE_HEADINGS, $table);
            if ($headings->length < 6
                || !preg_match('/^Ф\.?\s*И\.?\s*О\.?$/uiD', self::text($headings->item(0)))
                || !preg_match('/^Зач[её]тная книжка$/uiD', self::text($headings->item(1)))
                || !BarsGroupCode::label(self::text($headings->item(3)))) {
                continue;
            }
            if ($candidate !== null) {
                return null;
            }
            $candidate = $table;
        }
        return $candidate;
    }
    public static function profiles(string|\DOMXPath $html): array
    {
        $xpath = is_string($html) ? self::document($html) : $html;
        $table = self::profileTable($xpath);
        if (!$table) {
            throw new ApiError(502, 'BARS_PROFILE_FORMAT', 'Не удалось распознать список студентов БАРС. Повторите вход позже.');
        }
        $groupIndex = null;
        $headings = $xpath->query(self::PROFILE_HEADINGS, $table);
        foreach ($headings as $index => $heading) {
            if (BarsGroupCode::label(self::text($heading))) {
                $groupIndex = $index;
                break;
            }
        }
        $profiles = [];
        $unreadable = false;
        foreach ($xpath->query('./tbody/tr | ./tr', $table) as $row) {
            $cells = $xpath->query('./td', $row);
            if ($cells->length < 6) {
                $unreadable = $unreadable || $cells->length > 1;
                continue;
            }
            $id = null;
            foreach ($xpath->query('.//a[@href]', $cells->item(0)) as $link) {
                $url = parse_url($link->getAttribute('href'));
                if ($table->getAttribute('id') !== 'tbl__PartialListStudent'
                    && (strcasecmp($url['host'] ?? 'bars.mpei.ru', 'bars.mpei.ru') !== 0
                        || !preg_match('~^(?:/bars_web/ST/Student/)?Main/?$~iD', $url['path'] ?? ''))) {
                    continue;
                }
                parse_str($url['query'] ?? '', $query);
                $candidate = array_change_key_case($query, CASE_LOWER)['studentid'] ?? null;
                if (is_string($candidate) && preg_match('/^[a-zA-Z0-9_-]{1,191}$/D', $candidate)) {
                    $id = $candidate;
                    break;
                }
            }
            $name = self::text($cells->item(0));
            if ($id === null || $name === '') {
                $unreadable = true;
                continue;
            }
            $profile = [
                'id' => $id,
                'name' => mb_substr($name, 0, 120),
                'group' => $groupIndex === null && $headings->length > 0 || !($groupCell = $cells->item($groupIndex ?? 3)) ? '' : BarsGroupCode::from(self::text($groupCell)),
            ];
            if ($cells->length >= 7) {
                $profile += [
                    'recordBook' => self::text($cells->item(1)),
                    'status' => self::text($cells->item(2)),
                    'department' => self::text($cells->item(4)),
                    'institute' => self::text($cells->item(5)),
                    'organization' => self::text($cells->item(6)),
                ];
            } else {
                $profile += [
                    'course' => self::text($cells->item(2)),
                    'status' => self::text($cells->item(5)),
                ];
            }
            $profiles[$id] = $profile;
        }
        if (!$profiles && $unreadable) {
            throw new ApiError(502, 'BARS_PROFILE_FORMAT', 'Не удалось прочитать данные профиля БАРС. Повторите вход позже.');
        }
        if (!$profiles) {
            throw new ApiError(
                403,
                'BARS_NO_STUDENT',
                'В этой учётной записи БАРС нет доступного профиля студента.'
            );
        }
        return array_values($profiles);
    }
    public static function gradebook(
        string|\DOMXPath $html,
        string $studentId,
        ?array &$forms = null,
        array $recheck = [],
    ): array
    {
        $xpath = is_string($html) ? self::document($html) : $html;
        $container = $xpath->query('//*[@id="div-Student_SemesterSheet__Mark"]')->item(0);
        if (!$container) {
            throw new ApiError(
                502,
                'BARS_MARKS_FORMAT',
                'Не удалось прочитать ведомость БАРС: формат страницы изменился.'
            );
        }
        $semester = self::semester($xpath);
        $divs = $xpath->query('./div', $container);
        $items = [];
        $subjects = [];
        $forms = [];
        foreach ($divs as $i => $div) {
            if ($i === 0 || !preg_match('/(?:^|\s)collapse(?:\s|$)/', $div->getAttribute('class'))) {
                continue;
            }
            $heading = $divs->item($i - 1);
            $subject = self::subject(self::text($heading), $studentId, $semester);
            $examCells = [];
            $table = $xpath->query('.//table', $div)->item(0);
            if (!$table || $subject['title'] === '') {
                throw new ApiError(502, 'BARS_MARKS_FORMAT', 'Не удалось прочитать предмет в ведомости БАРС.');
            }
            $columns = self::gradeColumns($xpath, $table);
            foreach ($xpath->query('./tbody/tr | ./tfoot/tr | ./tr', $table) as $rowIndex => $row) {
                if (preg_match('/(?:^|\s)collapse(?:\s|$)/', $row->getAttribute('class'))) {
                    continue;
                }
                $cells = iterator_to_array($xpath->query('./td', $row), false);
                $count = count($cells);
                if ($count < 2) {
                    continue;
                }
                $values = array_map(self::text(...), $cells);
                // Итоговые строки часто сокращены до двух ячеек независимо от шапки таблицы.
                $titleColumn = $count === 2 ? 0 : ($columns['title'] ?? 0);
                $title = preg_replace('/\s*\(критерии\)$/ui', '', $values[$titleColumn] ?? '');
                if (
                    $title === ''
                    || preg_match('/^(?:КМ|Контрольное мероприятие|Наименование(?: КМ)?)$/uiD', $title)
                ) {
                    continue;
                }
                $kind = self::gradeKind($title);
                $namedScore = $count > 2 && isset($columns['score'], $values[$columns['score']]);
                $scoreColumn = $namedScore ? $columns['score'] : $count - 1;
                $weight = $maximum = '';
                if ($kind === 'control_week' && $count >= 3) {
                    $maximum = $scoreColumn === 1 ? '' : $values[1];
                } elseif ($count === 4 || $namedScore) {
                    $legacyColumns = $count === 4 && $scoreColumn === 3 && !isset($columns['eventDate'])
                        && !isset($columns['markedAt']) && !isset($columns['ordinal'])
                        && !isset($columns['controlNumber']) && !isset($columns['period']);
                    $weight = $values[$columns['weight'] ?? ($legacyColumns ? 1 : -1)] ?? '';
                    $maximum = $values[$columns['maximum'] ?? ($legacyColumns ? 2 : -1)] ?? '';
                } elseif ($kind === 'assessment' && $count !== 2) {
                    continue;
                }
                $scoreCell = $cells[$scoreColumn];
                $score = $values[$scoreColumn] ?? '';
                if ($kind === 'exam' && $xpath->query('.//a[@data-ss-exam-auto-id]', $scoreCell)->length) {
                    // Подпись решения БАРС не является оценкой за ПА.
                    $copy = $scoreCell->cloneNode(true);
                    foreach ($xpath->query('.//a[@data-ss-exam-auto-id]', $copy) as $link) {
                        $link->parentNode->removeChild($link);
                    }
                    $score = self::text($copy);
                }
                [$mark, $markedAt] = self::score($score);
                if ($kind === 'exam') {
                    $examCells[] = $scoreCell;
                }
                $hints = BarsSections::gradeHints($xpath, $scoreCell);
                $graded = $hints['graded'] ?? null;
                $rowStatus = mb_strtolower(trim($row->getAttribute('data-status')));
                if ($graded === null) {
                    $graded = match (strtolower($row->getAttribute('data-graded'))) {
                        '1', 'true' => true,
                        '0', 'false' => false,
                        default => match ($rowStatus) {
                            'graded', 'выставлена', 'выставлено' => true,
                            'ungraded', 'pending', 'ожидается', 'не выставлена' => false,
                            default => null,
                        },
                    };
                }
                $sourceTime = $scoreCell->getAttribute('data-marked-at') ?: $row->getAttribute('data-marked-at')
                    ?: $xpath->query('.//time[@datetime]', $scoreCell)->item(0)?->getAttribute('datetime')
                        ?? $hints['marked_at'] ?? $values[$columns['markedAt'] ?? -1] ?? '';
                $markedAt = self::isoDate($sourceTime) ?? $markedAt;
                $markedTime = null;
                if (
                    $markedAt
                    && preg_match(
                        '/^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d)?(?:Z|[+-][0-2]\d:[0-5]\d)?$/D',
                        $sourceTime
                    )
                ) {
                    try {
                        $markedTime = (new \DateTimeImmutable($sourceTime, new \DateTimeZone('Europe/Moscow')))->format('c');
                    } catch (\Exception) {
                    }
                }
                $period = self::assessmentPeriod($maximum);
                $timing = self::assessmentTiming($row, $values, $columns, $kind, $period, $title)
                    + array_intersect_key($hints, ['week_start' => true, 'week_end' => true]);
                $control = $kind === 'assessment' ? self::controlEvent($row, $values, $columns, $title, $timing) : null;
                if (!empty($control['cancelled']) || preg_match('/^(?:cancelled|canceled|отмен[её]н[ао]?)$/iuD', $rowStatus)) {
                    $graded = false;
                }
                $state = self::gradeState($kind, $mark, $markedAt, $graded);
                if ($state === 'credit') {
                    $mark = 'К';
                } elseif ($state !== 'recorded') {
                    $mark = null;
                }
                if (in_array($kind, ['current', 'final', 'exam'], true)) {
                    $subject[$kind . '_score'] = $mark;
                }
                $explicitId = $row->getAttribute('data-assessment-id');
                $items[] = [
                    'assessment_id' => hash('sha256', $studentId . ':' . $i . ':' . $rowIndex . ':' . $title),
                    'source_assessment_id' => $explicitId !== '' ? $explicitId : null,
                    'subject_id' => null,
                    'course_id' => $subject['id'],
                    'subject_title' => $subject['title'],
                    'assessment_title' => $title,
                    'kind' => $kind,
                    'weight' => self::number(rtrim($weight, '%')),
                    'max_score' => $period || $kind === 'control_week' && isset($timing['week']) ? null : self::number($maximum),
                    'raw_score' => $mark === null ? null : self::number($mark),
                    'grade_state' => $state,
                    'graded' => $graded,
                    'control_closed' => !empty($hints['closed']) || !empty($control['cancelled']) || !empty($control['completed'])
                        || (bool) preg_match('/^(?:cancelled|canceled|completed|отмен[её]н[ао]?|заверш[её]н[ао]?)$/iuD', $rowStatus),
                    'display_score' => $mark,
                    'marked_at' => $markedAt,
                    'marked_time' => $markedTime,
                    'source_score' => $score,
                    'source_weight' => $weight,
                    'source_maximum' => $maximum,
                    'snapshot_time' => gmdate('Y-m-d H:i:s'),
                    'course_due_date' => $subject['due_date'],
                    ...($control === null ? [] : ['control_event' => $control]),
                    ...$timing,
                ];
            }
            if ($semester !== null && count($examCells) === 1 && $subject['assessment_type'] !== 'Защита КП/КР') {
                $auto = BarsExamAuto::inspect($xpath, $heading, $examCells[0], $subject, $forms, $recheck);
                if ($auto !== null) {
                    $subject['exam_auto'] = $auto;
                }
            }
            $subjects[] = $subject;
        }
        if ($forms) {
            $counts = array_count_values(array_column($subjects, 'id'));
            $sheetCounts = array_count_values($forms);
            foreach ($subjects as &$course) {
                if ($counts[$course['id']] > 1 || ($sheetCounts[$forms[$course['id']] ?? ''] ?? 0) > 1) {
                    unset($course['exam_auto'], $forms[$course['id']]);
                }
            }
            unset($course);
        }
        return [
            'items' => $items,
            'subjects' => $subjects,
            'semester' => $semester,
            'profile' => self::profileFields($xpath),
            'ratings' => self::ratings($xpath),
        ];
    }
    private static function gradeState(string $kind, string $mark, ?string $date, ?bool $graded): string
    {
        if ($graded === false || preg_match('/^(?:[-–—−]+|нет оценки|не выставлен[ао]?|не оцен[её]н[ао]?|ожидается|pending|ungraded)?$/iuD', trim($mark))) {
            return 'missing';
        }
        if (preg_match('/^(?:К|зач[её]т|зачтено)$/iuD', trim($mark))) {
            return 'credit';
        }
        if (in_array($kind, ['assessment', 'control_week'], true) && !$date && !$graded
            && preg_match('/^0+(?:[.,]0+)?$/D', trim($mark))) {
            return 'unconfirmed';
        }
        return 'recorded';
    }
    /** Старый снимок остаётся неизменным в хранилище. Сохраняем исходный текст спорных значений. */
    public static function gradeItems(array $items): array
    {
        foreach ($items as &$item) {
            if (!is_array($item) || array_key_exists('graded', $item) && isset($item['grade_state'])) {
                continue;
            }
            $source = $item['source_score'] ?? $item['display_score'] ?? $item['raw_score'] ?? '';
            [$mark, $date] = self::score((string) $source);
            $date = self::isoDate((string) ($item['marked_at'] ?? ''))
                ?? self::isoDate((string) ($item['marked_time'] ?? '')) ?? $date;
            $graded = is_bool($item['graded'] ?? null) ? $item['graded'] : null;
            $state = self::gradeState(
                $item['kind'] ?? 'assessment',
                $mark,
                $date,
                !empty($item['control_event']['cancelled']) ? false : $graded
            );
            // В v123 подтверждённые нули у привязанных КМ уже прошли проверку парсера.
            if (($item['grade_state'] ?? null) === 'recorded' && $state === 'unconfirmed'
                && (($item['kind'] ?? '') === 'control_week' || isset($item['week']) || isset($item['week_start'])
                    || isset($item['week_end']) || isset($item['control_event']['number']))) {
                $state = 'recorded';
            }
            if (($item['grade_state'] ?? null) === 'missing' && $state !== 'credit') {
                $state = 'missing';
            }
            $item['grade_state'] = $state;
            if ($state !== 'recorded') {
                $item['source_score'] ??= $source;
                $item['raw_score'] = null;
                $item['display_score'] = $state === 'credit' ? 'К' : null;
            }
        }
        unset($item);
        return $items;
    }
    private static function gradeColumns(\DOMXPath $xpath, \DOMElement $table): array
    {
        $columns = [];
        $occupied = [];
        foreach ($xpath->query('./thead/tr | ./tbody/tr[th] | ./tr[th]', $table) as $rowIndex => $row) {
            $index = 0;
            foreach ($xpath->query('./th | ./td', $row) as $cell) {
                $label = mb_strtolower(str_replace('ё', 'е', self::text($cell)));
                while (($occupied[$index] ?? 0) > $rowIndex) {
                    ++$index;
                }
                $key = match (true) {
                    preg_match(
                        '/^(?:(?:крайний\s+)?срок|плановая\s+дата)\s+(?:сдачи|выставления|окончания)|^дедлайн$/u',
                        $label
                    ) === 1 => 'deadline',
                    preg_match('/^дата\s+выставления(?:\s+оценки)?$/u', $label) === 1 => 'markedAt',
                    preg_match('/^(?:плановая\s+)?дата\s+проведения(?:\s+км)?$/uD', $label) === 1 => 'eventDate',
                    preg_match('/^(?:№|номер)\s*(?:км|контрольного\s+мероприятия)$/uD', $label) === 1 => 'controlNumber',
                    preg_match('/^(?:№\s*(?:п\/?п)?|номер)$/uD', $label) === 1 => 'ordinal',
                    preg_match('/^(?:км|(?:(?:наименование|название|тема|вид)\s+)?контрольн\p{L}+\s+мероприяти\p{L}*|(?:наименование|название|тема)\s+км)$/uD', $label) === 1 => 'controlTitle',
                    preg_match('/^(?:наименование|название|тема)$/uD', $label) === 1 => 'title',
                    preg_match('/^(?:учебная\s+)?группа$/uD', $label) === 1 => 'eventGroup',
                    preg_match('/^подгруппа$/uD', $label) === 1 => 'eventSubgroup',
                    preg_match('/^(?:тип|вид)\s+занятия$/uD', $label) === 1 => 'eventType',
                    preg_match('/^преподаватель$/uD', $label) === 1 => 'eventTeacher',
                    preg_match('/^статус\s+(?:проведения|км)$/uD', $label) === 1 => 'eventStatus',
                    preg_match('/^(?:(?:контрольная|учебная)\s+)?(?:неделя|период)(?:\s|$)/u', $label) === 1 => 'period',
                    preg_match('/^(?:вес|коэффициент)/u', $label) === 1 => 'weight',
                    preg_match('/^(?:макс|полный балл)/u', $label) === 1 => 'maximum',
                    preg_match('/^(?:оценка|баллы?|результат)(?:\b|\s|$)/u', $label) === 1 => 'score',
                    default => null,
                };
                if ($key !== null) {
                    $columns[$key] = $index;
                    if ($key === 'controlTitle') {
                        $columns['title'] = $index;
                    }
                }
                $end = $index + max(1, (int) $cell->getAttribute('colspan'));
                while ($index < $end) {
                    $occupied[$index++] = $rowIndex + max(1, (int) $cell->getAttribute('rowspan'));
                }
            }
        }
        return $columns;
    }
    private static function controlEvent(\DOMElement $row, array $values, array $columns, string $title, array $timing): ?array
    {
        $field = static fn(string $attribute, string $column): string =>
            trim($row->getAttribute($attribute) ?: ($values[$columns[$column] ?? -1] ?? ''));
        $planned = isset($timing['week']) || isset($timing['week_start'], $timing['week_end']);
        $numberedAssessment = isset($columns['controlTitle'], $columns['title']) || $planned;
        $number = self::controlNumber($field('data-km-number', 'controlNumber'), true)
            ?? self::controlNumber($title, numberedAssessment: $numberedAssessment);
        $fromOrdinal = $number === null && $numberedAssessment && self::assessmentTitle($title);
        if ($fromOrdinal) {
            $number = self::controlNumber($values[$columns['ordinal'] ?? -1] ?? '', true);
        }
        if ($number === null) {
            return null;
        }
        $date = $field('data-event-date', 'eventDate') ?: $row->getAttribute('data-scheduled-date');
        if (preg_match('/^(\d{4}-\d{2}-\d{2}|\d{1,2}\.\d{1,2}\.\d{2,4})\s+[0-2]?\d:[0-5]\d$/D', $date, $match)) {
            $date = $match[1];
        }
        $day = self::isoDate($date);
        if (preg_match('/^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d)?(?:Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)?$/D', $date)) {
            $moscow = new \DateTimeZone('Europe/Moscow');
            $instant = (new \DateTimeImmutable($date, $moscow))->setTimezone($moscow);
            $day = $instant->format('Y-m-d');
        }
        $status = mb_strtolower($field('data-status', 'eventStatus'));
        return [
            'number' => $number,
            ...($fromOrdinal ? ['from_ordinal' => true] : []),
            'day' => $day,
            'group' => mb_substr($field('data-group', 'eventGroup'), 0, 40),
            'subgroup' => mb_substr($field('data-subgroup', 'eventSubgroup'), 0, 120),
            'type' => mb_substr($field('data-lesson-type', 'eventType'), 0, 80),
            'teacher' => mb_substr($field('data-teacher', 'eventTeacher'), 0, 120),
            'cancelled' => (bool) preg_match('/^(?:cancelled|canceled|отмен[её]н[ао]?)$/iuD', $status),
            'completed' => (bool) preg_match('/^(?:completed|провед[её]н[ао]?|заверш[её]н[ао]?)$/iuD', $status),
        ];
    }
    public static function controlNumber(string $value, bool $numberField = false, bool $numberedAssessment = false): ?int
    {
        $value = trim($value);
        if (preg_match('/^(?:[КK][МM]|Контрольное\s+мероприятие)\s*[-–—№#.]?\s*0*([1-9]\d?)(?=$|[\s:.)\-–—])(?![.,]\d)/ui', $value, $match)
            || $numberField && preg_match('/^0*([1-9]\d?)$/D', $value, $match)) {
            return (int) $match[1];
        }
        if ($numberedAssessment && preg_match('/^0*([1-9]\d?)[.)]\s+(.+)$/uD', $value, $match)
            && self::assessmentTitle($match[2])) {
            return (int) $match[1];
        }
        return null;
    }
    private static function assessmentTitle(string $title): bool
    {
        $title = preg_replace('/^\d+[.)]\s+/u', '', $title);
        return preg_match('/\p{L}/u', $title) === 1 && self::gradeKind($title) === 'assessment'
            && !preg_match('/^(?:итого|экзамен|зач[её]т|аттестация|оценка|балл(?:ы)?|(?:учебная\s+)?неделя|пересдача)(?:\s|[.:]|$)/ui', $title);
    }
    private static function assessmentTiming(\DOMElement $row, array $values, array $columns, string $kind, array $period, string $title): array
    {
        // В сокращённой строке «Контрольная неделя №1 | 4 | 5» номер среза и оценка
        // не задают учебную неделю. Заголовок таблицы рассчитан на полные строки КМ.
        $checkpoint = $kind === 'control_week';
        $periodValue = $checkpoint && count($values) <= 3
            ? (count($values) === 3 ? $values[1] : '')
            : ($values[$columns['period'] ?? -1] ?? '');
        $period = self::assessmentPeriod($periodValue) + $period;
        if (!$period && $checkpoint) {
            foreach (array_slice($values, 1, -1) as $value) {
                $period = self::assessmentPeriod($value);
                if ($period) {
                    break;
                }
            }
            if (!$period) {
                $period = self::assessmentPeriod($title);
                unset($period['week']);
            }
        }
        $start = self::isoDate($row->getAttribute('data-week-start')) ?? $period['week_start'] ?? null;
        $end = self::isoDate($row->getAttribute('data-week-end')) ?? $period['week_end'] ?? null;
        $week = $period['week'] ?? null;
        if ($week === null && preg_match('/^[1-9]\d?$/D', $row->getAttribute('data-week') ?: $periodValue)) {
            $week = (int) ($row->getAttribute('data-week') ?: $periodValue);
        }
        if ($week === null && !$checkpoint && preg_match('/(?:(?:контрольная|учебная)\s+неделя|КН)\s*№?\s*(\d{1,2})/ui', $title . ' ' . $periodValue, $match)) {
            $week = (int) $match[1];
        }
        if ($week === null && preg_match('/(?<!\d)(\d{1,2})(?:\s*-?\s*(?:я|ой))?\s+(?:учебн\p{L}+\s+)?недел\p{L}*/ui', $title . ' ' . $periodValue, $match)) {
            $week = (int) $match[1];
        }
        $dueLabel = $values[$columns['deadline'] ?? -1] ?? '';
        $deadline = self::isoDate($row->getAttribute('data-deadline')) ?? self::isoDate($dueLabel);
        if (
            $deadline === null
            && preg_match(
                '/(?:сдать\s+до|срок\s+(?:сдачи|выставления(?:\s+оценки)?)\s*:?)\s*(\d{1,2}\.\d{1,2}\.\d{2,4}|\d{4}-\d{2}-\d{2})/ui',
                $title . ' ' . $dueLabel,
                $match
            )
        ) {
            $deadline = self::isoDate($match[1]);
        }
        return array_filter(
            [
                'week' => $week,
                'week_start' => $start,
                'week_end' => $end,
                'deadline' => $deadline,
            ],
            static fn($value): bool => $value !== null
        );
    }
    private static function subject(string $heading, string $studentId, ?string $semester): array
    {
        $title = $heading;
        $teacher = '';
        $type = '';
        if (
            preg_match(
                '/,\s*(экзамен|зач[её]т\s+с\s+оценкой|зач[её]т\s*\(без\s+оценки\)|зач[её]т\s+без\s+оценки|зач[её]т|защита\s+КП\/КР)(?=[\s,(]|$)/ui',
                $heading,
                $match,
                PREG_OFFSET_CAPTURE
            )
        ) {
            $prefix = trim(substr($heading, 0, $match[0][1]));
            $separator = strrpos($prefix, ',');
            if ($separator === false) {
                $title = $prefix;
            } else {
                $title = trim(substr($prefix, 0, $separator));
                $teacher = trim(substr($prefix, $separator + 1));
            }
            $type = match (true) {
                mb_strtolower($match[1][0]) === 'экзамен' => 'Экзамен',
                preg_match('/с\s+оценкой/ui', $match[1][0]) === 1 => 'Зачёт с оценкой',
                str_starts_with(mb_strtolower($match[1][0]), 'защита') => 'Защита КП/КР',
                default => 'Зачёт без оценки',
            };
        }
        preg_match('/сдать\s+до\s+(\d{1,2}\.\d{1,2}\.\d{2,4}|\d{4}-\d{2}-\d{2})/ui', $heading, $due);
        if (isset($due[0]) && str_contains($title, $due[0])) {
            $title = trim(
                preg_replace('/\s*\(?\s*' . preg_quote($due[0], '/') . '\s*\)?/u', '', $title),
                ' ,'
            );
        }
        preg_match('/(\d+(?:[.,]\d+)?)\s*ЗЕ(?=[\s,]|$)/ui', $heading, $credits);
        return [
            'id' => hash(
                'sha256',
                implode(
                    '|',
                    [
                        $studentId,
                        $semester,
                        $title,
                        $teacher,
                        $type,
                    ]
                )
            ),
            'title' => $title,
            'teacher' => $teacher,
            'assessment_type' => $type,
            'due_date' => self::isoDate($due[1] ?? ''),
            'credits' => $credits[1] ?? null,
            'current_score' => null,
            'final_score' => null,
            'exam_score' => null,
        ];
    }
    public static function assessmentPeriod(string $value): array
    {
        $date = '(?:\d{1,2}\.\d{1,2}\.\d{2,4}|\d{4}-\d{2}-\d{2})';
        $label = '(?:(?:(?:контрольная|учебная)\s+)?неделя|КН)\s*№?\s*';
        if (preg_match('/^' . $label . '(\d{1,2})$/uiD', $value, $match)
            || preg_match('/^(\d{1,2})(?:\s*-?\s*(?:я|ой))?\s+(?:учебн\p{L}+\s+)?недел\p{L}+$/uiD', $value, $match)) {
            return ['week' => (int) $match[1]];
        }
        if (
            !preg_match(
                '~^(?:' . $label . ')?(?:(\d{1,2})(?:\s+|(?=\()))?\(?\s*(' . $date
                . ')\s*[-–—]\s*('
                . $date
                . ')\s*\)?$~uiD',
                $value,
                $match
            )
        ) {
            return [];
        }
        $start = self::isoDate($match[2]);
        $end = self::isoDate($match[3]);
        if ($start === null || $end === null || $end < $start) {
            return [];
        }
        return ['week_start' => $start, 'week_end' => $end] + ($match[1] !== '' ? ['week' => (int) $match[1]] : []);
    }
    public static function gradeKind(string $title): string
    {
        if (preg_match('/^(?:Баллы?\s+текущего|Текущий\s+балл)\b/ui', $title)) {
            return 'current';
        }
        if (preg_match('/^Итоговая\s+оценка/ui', $title)) {
            return 'final';
        }
        if (preg_match('/^(?:Оценка\s+ПА|Промежуточная\s+аттестация)/ui', $title)) {
            return 'exam';
        }
        if (preg_match('/^(?:Контрольная\s+неделя|КН)(?=\s|№|[-–—:.]|\d|$)/ui', trim($title))) {
            return 'control_week';
        }
        return 'assessment';
    }
    public static function score(string $source): array
    {
        $current = preg_split('/\s*(?:пересдан[ао]?|пересдача)\s*:\s*/ui', $source, 2)[0];
        if (preg_match('/^(-?\d+(?:[.,]\d+)?|К|зач[её]т|зачтено)(?:\s*\(\s*|\s+)(\d{1,2}\.\d{1,2}\.\d{2,4})\)?\s*$/iuD', $current, $match)) {
            $date = self::isoDate($match[2]);
            return [$match[1], $date];
        }
        return [$current, null];
    }
    public static function isoDate(string $value): ?string
    {
        $value = trim($value);
        if (preg_match('/^(\d{4}-\d{2}-\d{2})(?:T\d{2}:\d{2}.*)?$/D', $value, $match)) {
            $format = 'Y-m-d';
            $value = $match[1];
        } elseif (preg_match('/^(\d{1,2})\.(\d{1,2})\.(\d{2}|\d{4})$/D', $value, $match)) {
            $format = strlen($match[3]) === 2 ? 'd.m.y' : 'd.m.Y';
            $value = sprintf('%02d.%02d.%s', $match[1], $match[2], $match[3]);
        } else {
            return null;
        }
        $date = \DateTimeImmutable::createFromFormat('!' . $format, $value);
        return $date && $date->format($format) === $value ? $date->format('Y-m-d') : null;
    }
    public const SEMESTER_PATTERN = '~\b(\d{4})\s*[/\p{Pd}]\s*(\d{4})(?:\s+уч(?:ебный)?\.?\s*(?:г\.|год))?[\s,;:–—-]*(осенний|осень|весенний|весна)(?:\s+семестр)?\b~iu';
    public const SEMESTER_REVERSED_PATTERN = '~\b(осенний|осень|весенний|весна)(?:\s+семестр)?[\s,;:–—-]+(\d{4})\s*[/\p{Pd}]\s*(\d{4})\b~iu';
    public static function semester(\DOMXPath $xpath): ?string
    {
        foreach ($xpath->query('//option[@selected] | //*[contains(concat(" ",normalize-space(@class)," ")," filter-option-inner-inner ")] | //h1 | //h2 | //h3 | //h4') as $node) {
            $label = self::text($node);
            if (preg_match(self::SEMESTER_PATTERN, $label, $match) || preg_match(self::SEMESTER_REVERSED_PATTERN, $label, $match)) {
                return $match[0];
            }
        }
        return null;
    }
    public static function profileFields(\DOMXPath $xpath): array
    {
        $labels = [
            'почта' => 'email',
            'курс' => 'course',
            'уровень образования' => 'education',
            'направление' => 'program',
            'направление/специальность' => 'program',
            'опоп' => 'curriculum',
            'образовательная программа' => 'curriculum',
            'форма обучения' => 'studyMode',
            'статус обучения' => 'status',
            'институт' => 'institute',
            'кафедра' => 'department',
            'организация' => 'organization',
            'семестр обучения' => 'studySemester',
            'вид оплаты' => 'funding',
            'длительность обучения (мес.)' => 'studyDuration',
            'степень' => 'degree',
            'зачётная книжка' => 'recordBook',
            'зачетная книжка' => 'recordBook',
            'окончание теоретического обучения' => 'studyEnds',
        ];
        $profile = [];
        $header = $xpath->query('//*[@id="div-FormHeader"]')->item(0);
        foreach ($xpath->query('.//li | .//p | .//td | .//div[not(div)]', $header) as $node) {
            $text = self::text($node);
            if (mb_strlen($text) > 160 || !preg_match('/^([^:]+):\s*(.+)$/uD', $text, $match)) {
                continue;
            }
            $key = BarsGroupCode::label($match[1]) ? 'group' : $labels[mb_strtolower(trim($match[1]))] ?? null;
            if ($key !== null && ($key !== 'group' || $header)) {
                $profile[$key] = preg_replace('/^→\s*/u', '', $match[2]);
            }
        }
        if ($header && !isset($profile['group'])) {
            foreach ($xpath->query('.//dt | .//th | .//label', $header) as $node) {
                if (BarsGroupCode::label(self::text($node)) && $next = $node->nextElementSibling) {
                    $profile['group'] = self::text($next);
                    break;
                }
            }
        }
        return $profile;
    }
    public static function ratings(\DOMXPath $xpath): array
    {
        $items = [];
        foreach ($xpath->query('//li | //p | //td | //span | //div[not(div)]') as $node) {
            $text = self::text($node);
            if (
                preg_match(
                    '/^(Учебная деятельность|Учебный(?: рейтинг| за семестр)?|Средний балл КМ|Учеба, прочее(?: за семестр)?|Комплексный(?: рейтинг| за семестр)?|(?:Научно-инновационный|Общественный|Культурно-творческий|Спортивный|Дисциплинарный) рейтинг)\s*:?\s*([0-9]+(?:[,.][0-9]+)?)$/uiD',
                    $text,
                    $match
                )
            ) {
                $items[$match[1]] = ['label' => $match[1], 'value' => $match[2]];
            }
        }
        return array_values($items);
    }
    private static function number(string $text): ?string
    {
        $number = str_replace(',', '.', trim($text));
        return preg_match('/^-?\d+(?:\.\d+)?$/D', $number) ? $number : null;
    }
}
