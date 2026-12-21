<?php
declare(strict_types=1);
namespace StudPulse\Bars;

use DOMElement;
use DOMXPath;

/** Граница между разметкой БАРС и карточкой. Реквизиты формы живут только в текущем запросе PHP. */
final class BarsExamAuto
{
    // В сохранённых страницах есть метка и пустая ссылка, но нет обработчика нажатия.
    // После проверки настоящей формы указать здесь точный путь без хоста и параметров.
    // Пустая строка запрещает отправку даже при совпадении текста кнопки.
    public const VERIFIED_PATH = '';

    public static function inspect(
        DOMXPath $xpath,
        DOMElement $heading,
        DOMElement $examCell,
        string $student,
        array $subject,
        array &$forms
    ): ?array {
        // Ссылка в строке ПА есть и у дисциплин без предложения. Сверяем её с заголовком
        // именно этого блока, не ищем кнопку по названию предмета или по всей странице.
        $links = $xpath->query('.//a[@data-ss-exam-auto-id]', $examCell);
        $badges = $xpath->query('.//span[@data-ss-exam-auto-id]', $heading);
        if ($links->length !== 1 || $badges->length !== 1) {
            return null;
        }
        $badge = $badges->item(0);
        $sheet = $badge->getAttribute('data-ss-exam-auto-id');
        if (!preg_match('/^[1-9]\d{0,18}$/D', $sheet) || !BarsHtml::visible($badge)
            || $links->item(0)->getAttribute('data-ss-exam-auto-id') !== $sheet) {
            return null;
        }
        $label = mb_strtolower(BarsHtml::text($badge));
        $ref = hash('sha256', $subject['id'] . ':' . $sheet);
        // Точка адаптации признака успеха. Исчезновение ссылки, ПА или итоговый балл
        // сами по себе не доказывают принятие. Требуется явный статус той же ведомости.
        if ($label === 'автомат принят') {
            return ['status' => 'accepted', 'ref' => $ref];
        }
        if ($label !== 'получить оценку па' || BarsHtml::text($examCell) !== '' || $subject['final_score'] !== null) {
            return null;
        }
        $form = self::nativeForm($xpath, $heading, $student, $sheet);
        if (!$form || self::VERIFIED_PATH === '' || $form['path'] !== self::VERIFIED_PATH) {
            return ['status' => 'notice'];
        }
        $forms[$subject['id']] = $form['fields'];
        // Согласие относится к конкретным условиям. Анти-CSRF токен меняется при чтении
        // и всегда берётся из последней формы, поэтому его не включаем в отпечаток.
        $terms = array_change_key_case($form['fields']);
        unset($terms['__requestverificationtoken']);
        ksort($terms);
        return [
            'status' => 'available',
            'ref' => $ref,
            'grade' => $form['grade'],
            'offer' => hash('sha256', json_encode([$ref, $form['path'], $form['grade'], $terms], JSON_THROW_ON_ERROR)),
        ];
    }

    /**
     * Общий вариант только для обычной HTML-формы. Это не описание запроса из архива.
     * При получении реальной кнопки сверить селектор, связи полей и способ отправки
     * в BarsClient::submitExamAuto. Для JS-кнопки нужен её настоящий обработчик.
     */
    private static function nativeForm(DOMXPath $xpath, DOMElement $heading, string $student, string $sheet): ?array
    {
        $forms = $xpath->query('.//form', $heading);
        if ($forms->length !== 1) {
            return null;
        }
        $form = $forms->item(0);
        $path = $form->getAttribute('action');
        if (strtolower($form->getAttribute('method')) !== 'post'
            || !preg_match('~^/bars_web/ST_Study/(?:[a-z0-9_-]+/)*[a-z0-9_-]+$~iD', $path)
            || !in_array(strtolower($form->getAttribute('enctype')), ['', 'application/x-www-form-urlencoded'], true)
            || $form->hasAttribute('onsubmit') || $form->hasAttribute('data-ajax')
            || $xpath->query('.//select | .//textarea | .//fieldset | .//*[@form or @disabled or @onclick or @formaction or @formmethod or @formenctype]', $form)->length) {
            return null;
        }
        $fields = $keys = [];
        $submit = false;
        $grade = null;
        foreach ($xpath->query('.//input | .//button', $form) as $input) {
            $type = strtolower($input->getAttribute('type'));
            $button = $input->tagName === 'button';
            if ($type === 'submit' || $button && $type === '') {
                $label = $button ? BarsHtml::text($input) : $input->getAttribute('value');
                if ($submit || !BarsHtml::visible($input) || $input->getAttribute('aria-disabled') === 'true'
                    || !preg_match('/^(?:Принять|Подтвердить) автомат(?:\s*\(([2-5]|зач[её]т)\))?$/iuD', $label, $match)) {
                    return null;
                }
                $submit = true;
                $grade = $match[1] ?? null;
                if (!$input->hasAttribute('name')) {
                    continue;
                }
            } elseif ($button || $type !== 'hidden') {
                return null;
            }
            $name = $input->getAttribute('name');
            $key = strtolower($name);
            if (!preg_match('/^[a-z_][a-z0-9_.-]{0,100}$/iD', $name) || isset($keys[$key]) || $key === '_method') {
                return null;
            }
            $keys[$key] = $fields[$name] = $input->getAttribute('value');
        }
        // Берём только значения из свежей формы. Эти имена встречаются в других формах
        // БАРС, их применимость к автомату требуется проверить вместе с VERIFIED_PATH.
        if (!$submit || ($keys['studentid'] ?? null) !== $student
            || ($keys['student_semestersheetid'] ?? null) !== $sheet || empty($keys['__requestverificationtoken'])) {
            return null;
        }
        return compact('path', 'fields', 'grade');
    }
}
