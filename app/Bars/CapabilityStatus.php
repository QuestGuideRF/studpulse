<?php

declare(strict_types=1);

namespace StudPulse\Bars;

/**
 * Перечисляет состояния доступности операции учебного провайдера.
 */
enum CapabilityStatus : string
{
    case Supported = 'supported';
    case Unsupported = 'unsupported';
    case NeedsPermission = 'needs_permission';
    case TemporarilyUnavailable = 'temporarily_unavailable';
}
