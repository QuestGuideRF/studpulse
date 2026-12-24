<?php
declare(strict_types=1);

namespace StudPulse\Ntb;

final class Elib
{
    /** OPAC also returns legacy http links. Only extract the document number. */
    public static function document(string $value): ?string
    {
        return preg_match('~^(?:https?://elib\.mpei\.ru/elib/view\.php\?id=)?([1-9]\d{0,11})$~iD', trim($value), $m)
            ? $m[1] : null;
    }
}
