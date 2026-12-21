<?php
declare(strict_types=1);
namespace StudPulse\Bars;

use DOMElement;
use DOMXPath;

/** Связывает форму согласия с ведомостью. Реквизиты POST никогда не входят в публичный снимок. */
final class BarsExamAuto
{
    private const PATH = '/bars_web/ST_Study/Student_SemesterSheet/ModalEditSemesterExamAuto';
    private const FIELD = 'SemesterExamAutoTypeID';
    private const OPTIONS = ['accept' => '1', 'decline' => '2'];

    public static function path(string $sheet): string
    {
        if (!preg_match('/^[1-9]\d{0,18}$/D', $sheet)) {
            throw new \InvalidArgumentException('Invalid semester sheet');
        }
        return self::PATH . '?uip=27&ssID=' . $sheet;
    }

    public static function inspect(
        DOMXPath $xpath,
        DOMElement $heading,
        DOMElement $examCell,
        array $subject,
        array &$sheets,
        array $recheck = [],
    ): ?array {
        $links = $xpath->query('.//a[@data-ss-exam-auto-id]', $examCell);
        $badges = $xpath->query('.//span[@data-ss-exam-auto-id]', $heading);
        if ($links->length !== 1 || $badges->length > 1) {
            return null;
        }
        $link = $links->item(0);
        $sheet = $link->getAttribute('data-ss-exam-auto-id');
        $badge = $badges->item(0);
        if (!preg_match('/^[1-9]\d{0,18}$/D', $sheet) || $badge && $badge->getAttribute('data-ss-exam-auto-id') !== $sheet) {
            return null;
        }
        $ref = self::reference($sheet);
        $label = str_replace('ё', 'е', mb_strtolower(BarsHtml::text($link)));
        if ($label === 'предоставлено согласие на получение оценки за па с учетом добросовестности изучения дисциплины'
            || $badge && mb_strtolower(BarsHtml::text($badge)) === 'автомат принят') {
            return ['status' => 'accepted', 'ref' => $ref];
        }
        // У большинства дисциплин есть пустая ссылка ПА без предложения.
        $verifyOnly = isset($recheck[$ref]);
        if ((!$verifyOnly && !$badge && $label === '') || ($badge && !BarsHtml::visible($badge))
            || $subject['final_score'] !== null || $subject['exam_score'] !== null) {
            return null;
        }
        $sheets[$subject['id']] = $sheet;
        if ($verifyOnly) {
            return ['status' => 'unknown', 'ref' => $ref];
        }
        $offered = $badge && $label === '' && mb_strtolower(BarsHtml::text($badge)) === 'получить оценку па';
        return ['status' => $offered ? 'notice' : 'unavailable', 'ref' => $ref];
    }

    private static function reference(string $sheet): string
    {
        // Смена ФИО в заголовке дисциплины не открывает повторную запись в ту же ведомость.
        return hash('sha256', 'semester-sheet:' . $sheet);
    }

    /** У select после инициализации Select2 бывает aria-hidden. Доступность определяет исходная форма. */
    public static function modal(DOMXPath $page, string $course, string $sheet): ?array
    {
        $forms = $page->query('//form[.//select[@name="SemesterExamAutoTypeID"]]');
        $form = $forms->item(0);
        if ($forms->length !== 1 || $form->getAttribute('action') !== self::path($sheet)
            || strtolower($form->getAttribute('method')) !== 'post') {
            return null;
        }
        $fields = [];
        foreach (['Student_SemesterSheetID', 'UIPath', '__RequestVerificationToken'] as $key) {
            $inputs = $page->query('.//input[@name="' . $key . '" and @type="hidden" and not(@disabled)]', $form);
            if ($inputs->length !== 1) {
                return null;
            }
            $fields[$key] = $inputs->item(0)->getAttribute('value');
        }
        if ($fields['Student_SemesterSheetID'] !== $sheet || $fields['UIPath'] !== '27'
            || trim($fields['__RequestVerificationToken']) === '') {
            return null;
        }
        $selects = $page->query('.//select[@name="' . self::FIELD . '"]', $form);
        if ($selects->length !== 1 || $page->query('.//*[@name]', $form)->length !== 4) {
            return null;
        }
        $select = $selects->item(0);
        $selected = $options = [];
        foreach ($page->query('./option', $select) as $option) {
            $value = $option->getAttribute('value');
            if (isset($options[$value]) || $option->hasAttribute('disabled') && $value !== '') {
                return null;
            }
            $options[$value] = mb_strtolower(BarsHtml::text($option));
            if ($option->hasAttribute('selected')) {
                $selected[] = $value;
            }
        }
        if (($options['1'] ?? '') !== 'согласен' || ($options['2'] ?? '') !== 'не согласен' || count($selected) > 1) {
            return null;
        }
        $ref = self::reference($sheet);
        $text = BarsHtml::text($form);
        $empty = str_contains($text, 'Согласие не предоставлено');
        $choice = $selected[0] ?? '';
        if ($choice !== '') {
            if ($empty || !in_array($choice, self::OPTIONS, true)) {
                return null;
            }
            return ['public' => ['ref' => $ref, 'status' => $choice === '1' ? 'accepted' : 'declined']];
        }
        $save = $page->query('.//button[@type="submit" and not(@disabled) and not(@aria-disabled="true")]', $form);
        if (!$empty || !isset($options['']) || count($options) !== 3
            || !in_array(strtolower($form->getAttribute('enctype')), ['', 'application/x-www-form-urlencoded'], true)
            || $select->hasAttribute('multiple') || $select->hasAttribute('disabled')
            || $select->hasAttribute('hidden') || $select->getAttribute('aria-disabled') === 'true'
            || $page->query('.//fieldset[@disabled] | .//*[@formaction or @formmethod]', $form)->length
            || $save->length !== 1 || !self::visibleInForm($save->item(0), $form) || BarsHtml::text($save->item(0)) !== 'Сохранить'
            || $page->query('.//tbody//i[contains(concat(" ",normalize-space(@class)," ")," fa-bad ")]', $form)->length
            || !str_contains($text, 'Условия для предоставления согласия выполнены.')
            || !preg_match('/Согласие может быть предоставлено до (\d{2}\.\d{2}\.\d{4}) включительно/u', $text, $until)
            || !preg_match('/может быть проставлена оценка ([2-5])\b/u', $text, $mark)) {
            return null;
        }
        $zone = new \DateTimeZone('Europe/Moscow');
        $deadline = \DateTimeImmutable::createFromFormat('!d.m.Y', $until[1], $zone);
        if (!$deadline || $deadline->format('d.m.Y') !== $until[1] || $deadline < new \DateTimeImmutable('today', $zone)) {
            return null;
        }
        $public = [
            'ref' => $ref, 'status' => 'available', 'grade' => $mark[1], 'until' => $until[1],
            'offer' => hash('sha256', $course . '|' . $ref . '|' . $text),
        ];
        return compact('public', 'fields', 'sheet');
    }

    /** Контейнер Bootstrap бывает скрыт после закрытия окна. Проверяем элементы внутри формы. */
    private static function visibleInForm(DOMElement $button, DOMElement $form): bool
    {
        for ($node = $button; $node instanceof DOMElement; $node = $node->parentNode) {
            if (!BarsHtml::visible($node->cloneNode(false))) {
                return false;
            }
            if ($node === $form) {
                return true;
            }
        }
        return false;
    }

    public static function submission(#[\SensitiveParameter] array $form, string $decision): array
    {
        if (!isset(self::OPTIONS[$decision], $form['fields'], $form['sheet'])) {
            throw new \InvalidArgumentException('Invalid exam decision');
        }
        return $form['fields'] + [self::FIELD => self::OPTIONS[$decision]];
    }
}
