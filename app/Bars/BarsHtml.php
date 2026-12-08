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
        if ($xpath->query('//*[@id="tbl__PartialListStudent"]')->length) {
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

    private static function visible(\DOMElement $element): bool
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

    public static function profiles(string $html): array
    {
        $xpath = self::document($html);
        $table = $xpath->query('//*[@id="tbl__PartialListStudent"]')->item(0);
        if (!$table) {
            throw new ApiError(502, 'BARS_PROFILE_FORMAT', 'БАРС не вернул список профилей студента.');
        }

        $groupIndex = null;
        $headings = $xpath->query('./thead/tr[1]/*[self::th or self::td] | ./tr[1]/th | ./tbody/tr[1]/th', $table);
        foreach ($headings as $index => $heading) {
            if (BarsGroupCode::label(self::text($heading))) {
                $groupIndex = $index;
                break;
            }
        }

        $profiles = [];
        foreach ($xpath->query('./tbody/tr | ./tr', $table) as $row) {
            $cells = $xpath->query('./td', $row);
            if ($cells->length < 6) {
                continue;
            }
            $link = $xpath->query('.//a[@href]', $cells->item(0))->item(0);
            if (!$link) {
                continue;
            }
            parse_str(
                parse_url(html_entity_decode($link->getAttribute('href')), PHP_URL_QUERY) ?: '',
                $query
            );
            $id = $query['studentID'] ?? null;
            $name = self::text($cells->item(0));
            if (!is_string($id) || !preg_match('/^[a-zA-Z0-9_-]{1,191}$/D', $id) || $name === '') {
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

        if (!$profiles) {
            throw new ApiError(
                403,
                'BARS_NO_STUDENT',
                'В этой учётной записи БАРС нет доступного профиля студента.'
            );
        }

        return array_values($profiles);
    }

    public static function gradebook(string|\DOMXPath $html, string $studentId): array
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
        foreach ($divs as $i => $div) {
            if ($i === 0 || !preg_match('/(?:^|\s)collapse(?:\s|$)/', $div->getAttribute('class'))) {
                continue;
            }
            $subject = self::subject(self::text($divs->item($i - 1)), $studentId, $semester);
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
                $title = preg_replace('/\s*\(критерии\)$/ui', '', $values[0]);
                if (
                    $title === ''
                    || preg_match('/^(?:КМ|Контрольное мероприятие|Наименование(?: КМ)?)$/uiD', $title)
                ) {
                    continue;
                }
                $kind = self::gradeKind($title);
                $scoreColumn = $count - 1;
                $weight = $maximum = '';
                if ($kind === 'control_week' && $count >= 3) {
                    $maximum = $values[1];
                    if ($count > 3 && ($columns['score'] ?? 0) >= 2 && isset($values[$columns['score']])) {
                        $scoreColumn = $columns['score'];
                    }
                } elseif (in_array($kind, ['current', 'final', 'exam'], true) && $count !== 4) {
                } elseif ($count === 4 || isset($columns['score'], $values[$columns['score']])) {
                    $scoreColumn = isset($columns['score'], $values[$columns['score']]) ? $columns['score'] : 3;
                    $weight = $values[$columns['weight'] ?? 1] ?? '';
                    $maximum = $values[$columns['maximum'] ?? 2] ?? '';
                } elseif ($count !== 2) {
                    continue;
                }
                $score = $values[$scoreColumn] ?? '';
                [$mark, $markedAt] = self::score($score);
                $scoreCell = $cells[$scoreColumn];
                $sourceTime = $scoreCell->getAttribute('data-marked-at') ?: $xpath->query('.//time[@datetime]', $scoreCell)->item(0)?->getAttribute('datetime') ?? $values[$columns['markedAt'] ?? -1] ?? '';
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
                $timing = self::assessmentTiming($row, $values, $columns, $kind, $period);
                if ($kind === 'control_week' && !isset($timing['week']) && preg_match('/^\d{1,2}$/D', $maximum)) {
                    $timing['week'] = (int) $maximum;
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
                    'raw_score' => self::number($mark),
                    'display_score' => $mark,
                    'marked_at' => $markedAt,
                    'marked_time' => $markedTime,
                    'source_score' => $score,
                    'source_weight' => $weight,
                    'source_maximum' => $maximum,
                    'snapshot_time' => gmdate('Y-m-d H:i:s'),
                    'course_due_date' => $subject['due_date'],
                    ...$timing,
                ];
            }

            $subjects[] = $subject;
        }

        return [
            'items' => $items,
            'subjects' => $subjects,
            'semester' => $semester,
            'profile' => self::profileFields($xpath),
            'ratings' => self::ratings($xpath),
        ];
    }

    private static function gradeColumns(\DOMXPath $xpath, \DOMElement $table): array
    {
        $columns = [];
        foreach ($xpath->query('./thead/tr | ./tbody/tr[th] | ./tr[th]', $table) as $row) {
            $index = 0;
            foreach ($xpath->query('./th | ./td', $row) as $cell) {
                $label = mb_strtolower(str_replace('ё', 'е', self::text($cell)));
                $key = match (true) {
                    preg_match(
                        '/^(?:(?:крайний\s+)?срок|плановая\s+дата)\s+(?:сдачи|выставления|окончания)|^дедлайн$/u',
                        $label
                    ) === 1 => 'deadline',
                    preg_match('/^дата\s+выставления(?:\s+оценки)?$/u', $label) === 1 => 'markedAt',
                    preg_match('/^(?:контрольная\s+)?(?:неделя|период)(?:\b|\s|$)/u', $label) === 1 => 'period',
                    preg_match('/^(?:вес|коэффициент)/u', $label) === 1 => 'weight',
                    preg_match('/^(?:макс|полный балл)/u', $label) === 1 => 'maximum',
                    preg_match('/^(?:оценка|баллы?|результат)(?:\b|\s|$)/u', $label) === 1 => 'score',
                    default => null,
                };
                if ($key !== null) {
                    $columns[$key] = $index;
                }
                $index += max(1, (int) $cell->getAttribute('colspan'));
            }
        }

        return $columns;
    }

    private static function assessmentTiming(\DOMElement $row, array $values, array $columns, string $kind, array $period): array
    {
        $title = $values[0];
        $periodValue = $values[$columns['period'] ?? -1] ?? '';
        $period = $period ?: self::assessmentPeriod($periodValue);
        if (!$period && $kind === 'control_week') {
            foreach (array_slice($values, 0, -1) as $value) {
                $period = self::assessmentPeriod($value);
                if ($period) {
                    break;
                }
            }
        }
        $start = self::isoDate($row->getAttribute('data-week-start')) ?? $period['week_start'] ?? null;
        $end = self::isoDate($row->getAttribute('data-week-end')) ?? $period['week_end'] ?? null;
        $week = $period['week'] ?? null;
        if ($week === null && preg_match('/(?:контрольная\s+неделя|КН)\s*№?\s*(\d{1,2})/ui', $title, $match)) {
            $week = (int) $match[1];
        }
        if ($week === null && preg_match('/^\d{1,2}$/D', $row->getAttribute('data-week') ?: $periodValue)) {
            $week = (int) ($row->getAttribute('data-week') ?: $periodValue);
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
        if (
            !preg_match(
                '~^(?:(?:контрольная\s+неделя|КН)\s*№?\s*)?(?:(\d{1,2})(?:\s+|(?=\()))?\(?\s*(' . $date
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
        if (preg_match('/^Баллы?\s+текущего/ui', $title)) {
            return 'current';
        }
        if (preg_match('/^Итоговая\s+оценка/ui', $title)) {
            return 'final';
        }
        if (preg_match('/^(?:Оценка\s+ПА|Промежуточная\s+аттестация)/ui', $title)) {
            return 'exam';
        }
        if (preg_match('/^Контрольная\s+неделя(?:\s|$)/ui', $title)) {
            return 'control_week';
        }

        return 'assessment';
    }

    private static function score(string $source): array
    {
        $current = preg_split('/\s*пересдан[ао]?\s*:\s*/ui', $source, 2)[0];
        if (preg_match('/^(-?\d+(?:[.,]\d+)?)\s*\(?\s*(\d{2}\.\d{2}\.\d{2,4})\)?\s*$/uD', $current, $match)) {
            $date = self::isoDate($match[2]);
            if ($date !== null) {
                return [$current === $source ? $match[1] : $source, $date];
            }
        }
        return [$source, null];
    }

    private static function isoDate(string $value): ?string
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

    public static function semester(\DOMXPath $xpath): ?string
    {
        foreach ($xpath->query('//option[@selected] | //*[contains(concat(" ",normalize-space(@class)," ")," filter-option-inner-inner ")] | //h1 | //h2 | //h3 | //h4') as $node) {
            if (preg_match(self::SEMESTER_PATTERN, self::text($node), $match)) {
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
