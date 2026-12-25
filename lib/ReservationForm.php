<?php
declare(strict_types=1);

namespace StudPulse\Ntb;

use StudPulse\Http\ApiError;

final class ReservationForm
{
    private function __construct(
        private readonly array $branches,
        public readonly array $shelves,
        #[\SensitiveParameter] private readonly array $tokens,
    ) {}

    public static function parse(#[\SensitiveParameter] string $html, string $id): self
    {
        Catalog::id($id);
        $xpath = Transport::html($html);
        if ($xpath->query('//form[.//input[@name="data[User][MotPasse]"] and .//input[@name="data[User][CodbarU]"]]')->length) {
            throw Transport::expired();
        }
        $form = $xpath->query('//form[@id="form' . $id . '"]');
        if ($form->length !== 1) throw self::unavailable();
        $form = $form->item(0);
        if (strtolower($form->getAttribute('method')) !== 'post'
            || !Transport::isOpacAction($form->getAttribute('action'), "/books/do_reservation/$id/default")) {
            throw self::unavailable();
        }

        $names = ['_method', 'data[_Token][key]', 'data[_Token][fields]',
            'data[Reservation][IdAnnexe]', 'data[Reservation][IdArmoire]'];
        $controls = [];
        foreach ($xpath->query('.//*[self::input or self::select or self::textarea or self::button][@name]', $form) as $control) {
            $name = $control->getAttribute('name');
            if (!in_array($name, $names, true) || isset($controls[$name])
                || $control->hasAttribute('disabled') || $xpath->query('ancestor::fieldset[@disabled]', $control)->length) {
                throw self::unavailable();
            }
            $controls[$name] = $control;
        }
        $hidden = [];
        foreach (array_slice($names, 0, 3) as $name) {
            $input = $controls[$name] ?? null;
            if ($input?->nodeName !== 'input' || strtolower($input->getAttribute('type')) !== 'hidden') {
                throw self::unavailable();
            }
            $value = $input->getAttribute('value');
            if (trim($value) === '' || strlen($value) > 4096 || preg_match('/[\x00-\x1f\x7f]/', $value)) {
                throw self::unavailable();
            }
            $hidden[$name] = $value;
        }
        if ($hidden['_method'] !== 'POST') throw self::unavailable();

        return new self(
            self::options($xpath, $controls[$names[3]] ?? null),
            self::options($xpath, $controls[$names[4]] ?? null),
            ['key' => $hidden[$names[1]], 'fields' => $hidden[$names[2]]],
        );
    }

    private static function options(\DOMXPath $xpath, ?\DOMElement $select): array
    {
        if ($select?->nodeName !== 'select' || $select->hasAttribute('multiple')) throw self::unavailable();
        $options = [];
        foreach ($xpath->query('.//option[not(@disabled) and not(ancestor::optgroup[@disabled])]', $select) as $option) {
            $id = $option->getAttribute('value');
            if ($id === '' || $id === '0') continue;
            $text = Transport::text($option, 180);
            if (!self::validOption($id) || $text === '' || isset($options[$id])) throw self::unavailable();
            $options[$id] = $text;
        }
        if (!$options) throw self::unavailable();
        return $options;
    }

    public static function validOption(mixed $id): bool
    {
        return is_string($id) && preg_match('/^[1-9]\d{0,7}$/D', $id) === 1;
    }

    public function hasBranch(string $branch): bool
    {
        return isset($this->branches[$branch]);
    }

    public function branches(): array
    {
        return $this->branches;
    }

    public function submission(string $branch, string $shelf): array
    {
        if (!$this->hasBranch($branch) || !isset($this->shelves[$shelf])) {
            throw new ApiError(409, 'NTB_ORDER_OPTIONS', 'Филиал или бронеполка изменились. Откройте форму заказа заново.');
        }
        return ['_method' => 'POST', 'data' => [
            '_Token' => $this->tokens, 'Reservation' => ['IdAnnexe' => $branch, 'IdArmoire' => $shelf],
        ]];
    }

    public static function confirmed(#[\SensitiveParameter] string $html): bool
    {
        if (trim($html) === '') return false;
        $xpath = Transport::html($html);
        $message = $xpath->query('//*[@id="flashMessage" and contains(concat(" ", normalize-space(@class), " "), " green-message ")]');
        return $message->length === 1 && Transport::text($message->item(0)) === 'Экземпляр успешно забронирован.';
    }

    private static function unavailable(): ApiError
    {
        return new ApiError(502, 'NTB_ORDER_FORM', 'Форма бронирования OPAC недоступна. Оформите заказ в официальном каталоге.');
    }
}
