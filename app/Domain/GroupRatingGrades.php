<?php
declare(strict_types=1);
namespace StudPulse\Domain;
use StudPulse\Bars\ProviderResult;
/**
 * Извлекает и нормализует оценки из данных, используемых в групповом рейтинге.
 */
final class GroupRatingGrades
{
    public static function summarize(ProviderResult $result): array
    {
        $metadata = $result->details['subjects'] ?? [];
        $metadata = is_array($metadata) ? $metadata : [];
        $courseIds = [];
        foreach ($metadata as $subject) {
            if (!is_array($subject)) {
                continue;
            }
            self::indexCourse(
                $courseIds,
                self::text($subject['title'] ?? null),
                self::identifier($subject['id'] ?? null)
            );
        }
        foreach ($result->items as $item) {
            if (!is_array($item)) {
                continue;
            }
            self::indexCourse($courseIds, self::text($item['subject_title'] ?? null), self::itemCourseId($item));
        }
        $subjects = [];
        foreach ($metadata as $data) {
            if (!is_array($data) || ($title = self::text($data['title'] ?? null)) === null) {
                continue;
            }
            $course = self::courseKey($courseIds, $title, self::identifier($data['id'] ?? null));
            $subject = self::subject($title, $data);
            if (!isset($subjects[$course])) {
                $subjects[$course] = $subject;
                continue;
            }
            foreach (['current', 'exam', 'final'] as $field) {
                $subjects[$course][$field] ??= $subject[$field];
            }
        }
        $seen = [];
        foreach ($result->items as $item) {
            if (!is_array($item) || ($title = self::text($item['subject_title'] ?? null)) === null) {
                continue;
            }
            $kind = $item['kind'] ?? null;
            if (
                !in_array(
                    $kind,
                    [
                        'current',
                        'exam',
                        'final',
                        'assessment',
                        'control_week',
                    ],
                    true
                )
            ) {
                continue;
            }
            [$mark, $retake, $attempts] = self::itemObservations($item);
            $course = self::courseKey($courseIds, $title, self::itemCourseId($item));
            $summary = in_array($kind, ['current', 'exam', 'final'], true);
            if ($summary && $mark === null && $retake === null) {
                if (isset($subjects[$course]) && ($item['grade_state'] ?? null) === 'missing') {
                    $subjects[$course][$kind] = null;
                }
                continue;
            }
            $subjects[$course] ??= self::subject($title, []);
            if ($summary) {
                $score = $kind === 'current' ? self::current($mark) : $mark;
                if ($score !== null) {
                    $subjects[$course][$kind] = $score;
                }
                if ($kind !== 'current' && $attempts !== []) {
                    $subjects[$course][$kind . 'Retake'] = $retake;
                    $subjects[$course][$kind . 'Attempts'] = $attempts;
                }
                if ($kind !== 'current') {
                    $subjects[$course][$kind . 'Title'] ??= self::text($item['assessment_title'] ?? null);
                }
                continue;
            }
            $name = self::text($item['assessment_title'] ?? null);
            if ($name === null) {
                continue;
            }
            $id = self::identifier($item['source_assessment_id'] ?? null) ?? self::identifier($item['assessment_id'] ?? null);
            $key = $id !== null ? 'id:' . $id : 'title:' . $name . "\0" . (self::identifier($item['week'] ?? null) ?? '');
            if (isset($seen[$course][$kind][$key])) {
                continue;
            }
            $seen[$course][$kind][$key] = true;
            $subjects[$course]['assessments'][] = [
                'title' => mb_substr($name, 0, 200),
                'kind' => $kind,
                'mark' => $mark,
                'retake' => $retake,
                'attempts' => $attempts,
            ];
        }
        $scores = self::assessmentScores($subjects);
        $subjects = array_values(
            array_filter(
                $subjects,
                static fn(array $subject): bool => isset($subject['current']) || isset($subject['exam'])
                    || isset($subject['final']) || isset($subject['examRetake']) || isset($subject['finalRetake'])
                    || $subject['assessments'] !== []
            )
        );
        return ['average' => self::average($scores), 'count' => count($scores), 'subjects' => $subjects];
    }
    private static function subject(string $title, array $data): array
    {
        return [
            'title' => $title,
            'current' => self::current(self::marks($data['current_score'] ?? null)[0]),
            'exam' => self::marks($data['exam_score'] ?? null)[0],
            'examTitle' => self::text($data['assessment_type'] ?? null),
            'final' => self::marks($data['final_score'] ?? null)[0],
            'assessments' => [],
        ];
    }
    private static function indexCourse(array &$courseIds, ?string $title, ?string $id): void
    {
        if ($title !== null && $id !== null) {
            $courseIds[$title]['id:' . $id] = true;
        }
    }
    private static function courseKey(array $courseIds, string $title, ?string $id): string
    {
        if ($id !== null) {
            return 'id:' . $id;
        }
        $matches = $courseIds[$title] ?? [];
        return count($matches) === 1 ? array_key_first($matches) : 'title:' . $title;
    }
    private static function itemCourseId(array $item): ?string
    {
        return self::identifier($item['course_id'] ?? null) ?? self::identifier($item['subject_id'] ?? null);
    }
    private static function identifier(mixed $value): ?string
    {
        return self::text(is_int($value) ? (string) $value : $value);
    }
    private static function text(mixed $value): ?string
    {
        return is_string($value) && mb_check_encoding($value, 'UTF-8') && trim($value) !== '' ? trim($value) : null;
    }
    public static function itemMarks(array $item): array
    {
        return array_slice(self::itemObservations($item), 0, 2);
    }
    public static function itemObservations(array $item): array
    {
        if (in_array($item['grade_state'] ?? null, ['missing', 'unconfirmed', 'pending'], true)
            || ($item['graded'] ?? null) === false || !empty($item['control_event']['cancelled'])) {
            return [null, null, []];
        }
        foreach (['source_score', 'display_score', 'raw_score'] as $field) {
            $marks = self::observations($item[$field] ?? null);
            if ($marks[0] !== null || $marks[1] !== null) {
                return $marks;
            }
        }
        return [null, null, []];
    }
    /** Сопоставляет одноимённые работы по порядку, сохраняя отдельные работы с одинаковыми названиями. */
    public static function mergeMarks(
        array $primary,
        array $secondary,
        bool $preserveAmbiguous = false,
        bool $fillMissing = false,
        bool $preferPrimaryAssessments = false
    ): array {
        foreach (['current', 'exam', 'final'] as $kind) {
            $primary[$kind] ??= $secondary[$kind] ?? null;
            if ($kind !== 'current' && $primary[$kind] === ($secondary[$kind] ?? null)) {
                $primary[$kind . 'Title'] ??= $secondary[$kind . 'Title'] ?? null;
                $primary[$kind . 'Retake'] ??= $secondary[$kind . 'Retake'] ?? null;
                if (empty($primary[$kind . 'Attempts']) && !empty($secondary[$kind . 'Attempts'])) {
                    $primary[$kind . 'Attempts'] = $secondary[$kind . 'Attempts'];
                }
            }
        }
        $assessments = is_array($primary['assessments'] ?? null) ? $primary['assessments'] : [];
        $label = static fn(string $title): string => str_replace(
            'ё',
            'е',
            mb_strtolower(trim(preg_replace('/[^\p{L}\p{N}]+/u', ' ', $title) ?? $title))
        );
        $positions = [];
        // Названия КМ в личной и групповой ведомостях могут различаться.
        $hasPrimaryAssessments = false;
        foreach ($assessments as $index => $entry) {
            if (is_string($entry['title'] ?? null)) {
                $positions[$label($entry['title'])][] = $index;
            }
            if ($preferPrimaryAssessments && self::isAssessment($entry)) {
                $hasPrimaryAssessments = true;
            }
        }
        $previous = is_array($secondary['assessments'] ?? null) ? $secondary['assessments'] : [];
        if ($preserveAmbiguous) {
            $previousCounts = array_count_values(array_map($label, array_column($previous, 'title')));
            foreach ($positions as $key => $indexes) {
                if (isset($previousCounts[$key]) && count($indexes) < $previousCounts[$key]) {
                    // При неполной выгрузке пропущенную одноимённую работу нельзя определить по порядку.
                    foreach ($indexes as $index) {
                        unset($assessments[$index]);
                    }
                    unset($positions[$key]);
                }
            }
        }
        $seen = [];
        foreach ($previous as $entry) {
            if (!is_string($entry['title'] ?? null)) {
                continue;
            }
            $key = $label($entry['title']);
            $number = $seen[$key] ?? 0;
            $seen[$key] = $number + 1;
            $index = $positions[$key][$number] ?? null;
            if ($index === null) {
                if (!$hasPrimaryAssessments || !self::isAssessment($entry)) {
                    $assessments[] = $entry;
                }
            } elseif ($fillMissing && !isset($assessments[$index]['mark']) && !isset($assessments[$index]['retake'])) {
                $assessments[$index] = $entry;
            } elseif (($assessments[$index]['mark'] ?? null) === ($entry['mark'] ?? null)) {
                $assessments[$index]['retake'] ??= $entry['retake'] ?? null;
                if (empty($assessments[$index]['attempts']) && !empty($entry['attempts'])) {
                    $assessments[$index]['attempts'] = $entry['attempts'];
                }
            }
        }
        $primary['assessments'] = array_values($assessments);
        return $primary;
    }
    public static function subjectPlaces(array $subjects, array $cohort): array
    {
        $subjects = array_values(array_filter($subjects, 'is_array'));
        $ownKeys = [];
        foreach ($subjects as $subject) {
            $id = self::comparisonKey($subject);
            if ($id !== null) {
                $ownKeys[$id] = ($ownKeys[$id] ?? 0) + 1;
            }
        }
        $histogram = [];
        foreach ($cohort as $list) {
            if (!is_array($list)) {
                continue;
            }
            foreach (self::subjectScores($list) as $id => $value) {
                if ($value !== null) {
                    $histogram[$id][] = $value;
                }
            }
        }
        foreach ($subjects as &$subject) {
            $id = self::comparisonKey($subject);
            $value = self::current($subject['current'] ?? null);
            $scores = $id === null ? [] : $histogram[$id] ?? [];
            $subject['place'] = count($scores) < 2 || $value === null || ($ownKeys[$id] ?? 0) !== 1 ? null : 1 + count(array_filter($scores, static fn(float $candidate): bool => $candidate > $value));
            $subject = self::publicSubject($subject);
        }
        unset($subject);
        return $subjects;
    }
    public static function subjectScores(array $subjects): array
    {
        $scores = [];
        foreach ($subjects as $subject) {
            if (!is_array($subject) || ($key = self::comparisonKey($subject)) === null) {
                continue;
            }
            // Несколько строк одного предмета у студента не дают однозначного балла.
            $scores[$key] = array_key_exists($key, $scores) ? null : self::current($subject['current'] ?? null);
        }
        return $scores;
    }
    public static function comparisonKey(array $subject): ?string
    {
        if (($id = self::identifier($subject['subjectId'] ?? null)) !== null) {
            return 'id:' . $id;
        }
        $key = self::text($subject['comparisonKey'] ?? null);
        return $key === null ? null : 'title:' . $key;
    }
    public static function assessmentAverage(array $subjects): ?float
    {
        return self::average(self::assessmentScores($subjects));
    }
    public static function reportCurrentAverage(array $subjects): ?float
    {
        $scores = [];
        foreach ($subjects as $subject) {
            $score = self::current($subject['current'] ?? null);
            // Без КМ ноль в сводке нельзя отличить от отсутствующего балла.
            if ($score !== null && $score > 0) {
                $scores[] = $score;
            }
        }
        return self::average($scores);
    }
    /**
     * Распознаёт сводные строки групповой ведомости и снимков, сохранённых до добавления поля kind.
     */
    public static function assessmentKind(string $title): string
    {
        return match (true) {
            preg_match('/^(?:Контрольная\s+неделя|КН)(?=\s|№|[-–—:.]|\d|$)/iu', trim($title)) === 1 => 'control_week',
            preg_match('/^(?:ТБ|(?:Баллы?\s+текущего|Текущий\s+балл)(?:\s.*)?)$/iu', $title) === 1 => 'current',
            preg_match('~^(?:ПА|Оценка ПА|Промежуточная аттестация|Экзамен|Зач[её]т(?:\s+(?:с оценкой|без оценки))?|Защита\s+К[ПР](?:/КР)?)$~iu', $title) === 1 => 'exam',
            preg_match('/^(?:ИБ|Итогов(?:ый балл|ая оценка)(?:\s*\(ИБ\))?)$/iu', $title) === 1 => 'final',
            default => 'assessment',
        };
    }
    private static function assessmentScores(array $subjects): array
    {
        $scores = [];
        foreach ($subjects as $subject) {
            foreach ($subject['assessments'] ?? [] as $assessment) {
                $mark = self::current($assessment['mark'] ?? null);
                if (self::isAssessment($assessment) && $mark !== null) {
                    $scores[] = $mark;
                }
            }
        }
        return $scores;
    }
    private static function isAssessment(array $assessment): bool
    {
        return ($assessment['kind'] ?? 'assessment') === 'assessment'
            && self::assessmentKind((string) ($assessment['title'] ?? '')) === 'assessment';
    }
    public static function publicSubject(array $subject): array
    {
        unset($subject['subjectId'], $subject['rankKey'], $subject['reportSubject'], $subject['comparisonKey']);
        $subject['assessments'] = array_values(array_filter(
            $subject['assessments'] ?? [],
            static fn(array $item): bool => isset($item['mark']) || isset($item['retake'])
        ));
        return $subject;
    }
    private static function average(array $scores): ?float
    {
        if (!$scores) {
            return null;
        }
        sort($scores, SORT_NUMERIC);
        return round(array_sum($scores) / count($scores), 2);
    }
    public static function current(mixed $mark): ?float
    {
        if (is_string($mark)) {
            $mark = str_replace(',', '.', trim($mark));
        }
        if (!is_numeric($mark)) {
            return null;
        }
        $value = (float) $mark;
        return $value >= 0 && $value <= 5 ? $value : null;
    }
    public static function marks(mixed $source): array
    {
        return array_slice(self::observations($source), 0, 2);
    }
    /**
     * БАРС указывает действующий балл первым, предыдущие — после отметок о пересдаче.
     * Первые два значения сохраняют контракт истории и уведомлений, цепочка идёт от ранних к поздним.
     */
    public static function observations(mixed $source): array
    {
        $value = self::text(is_int($source) || is_float($source) ? (string) $source : $source);
        if ($value === null) {
            return [null, null, []];
        }
        $parts = array_map(self::mark(...), preg_split('/\s*(?:пересдан[ао]?|пересдача)\s*:\s*/iu', $value));
        $previous = array_values(array_filter(array_slice($parts, 1), static fn(?string $mark): bool => $mark !== null));
        $current = $parts[0] ?? null;
        $attempts = $previous ? [...array_reverse($previous), $current] : (count($parts) > 1 && $current !== null ? [$current, null] : []);
        return [$current, $previous[0] ?? null, $attempts];
    }
    private static function mark(string $value): ?string
    {
        $value = trim(preg_replace('/\s+/u', ' ', $value) ?? '');
        $value = trim(preg_replace('/(?:\s*\(\s*|\s+)\d{1,2}\.\d{1,2}\.\d{2,4}\)?$/uD', '', $value) ?? '');
        if (preg_match('/^\d{1,4}(?:[.,]\d{1,8})?$/D', $value)) {
            $score = str_replace(',', '.', $value);
            return str_contains($score, '.') ? rtrim(rtrim($score, '0'), '.') : $score;
        }
        return match (str_replace('ё', 'е', mb_strtolower($value))) {
            'к', 'зачет', 'зачтено' => 'Зачёт',
            'не зачет', 'незачет', 'не зачтено' => 'Незачёт',
            default => null,
        };
    }
}
