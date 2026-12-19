<?php
declare(strict_types=1);
namespace StudPulse\Bars;
use DateTimeImmutable;
use DateTimeZone;
/**
 * Описывает результат обращения к учебному провайдеру вместе со статусом и сопутствующими данными.
 */
final readonly class ProviderResult implements \JsonSerializable
{
    public function __construct(
        public array $items,
        public string $source,
        public ?string $observedAt,
        public array $details = [],
        public bool $reused = false,
    ) {
    }
    public function observedTime(): ?DateTimeImmutable
    {
        if (
            $this->observedAt === null
            || !preg_match(
                '/^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?(?:Z|[+-]\d{2}:\d{2})?$/D',
                $this->observedAt
            )
        ) {
            return null;
        }
        try {
            $time = new DateTimeImmutable($this->observedAt, new DateTimeZone('UTC'));
            return DateTimeImmutable::getLastErrors() === false ? $time : null;
        } catch (\Exception) {
            return null;
        }
    }
    public function jsonSerialize(): array
    {
        $result = ['items' => $this->items, 'source' => $this->source, 'observedAt' => $this->observedAt];
        if ($this->details) {
            $result['details'] = $this->details;
        }
        return $result;
    }
}
