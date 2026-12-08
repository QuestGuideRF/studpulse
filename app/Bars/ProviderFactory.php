<?php

declare(strict_types=1);

namespace StudPulse\Bars;

use StudPulse\Config;
use StudPulse\Security\Auth;

/**
 * Выбирает реализацию учебного провайдера в соответствии с серверной конфигурацией.
 */
final class ProviderFactory
{
    public static function make(Auth $a): BarsProvider
    {
        return Config::get('BARS_PROVIDER_MODE') === 'official' ? new BarsOfficialAdapter($a) : new UnavailableAdapter();
    }
}
