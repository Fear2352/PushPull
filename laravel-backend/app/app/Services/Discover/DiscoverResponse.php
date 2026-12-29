<?php

namespace App\Services\Discover;

/**
 * JSON-serializable response DTO for `GET /discover`.
 *
 * Built by {@see DiscoverService::discover()} and returned directly
 * from the controller via `response()->json($discoverResponse)`. The
 * `jsonSerialize()` method defines the exact target shape documented
 * in the rework plan.
 */
final readonly class DiscoverResponse implements \JsonSerializable
{
    /**
     * @param  list<array{type: string, data: mixed}>  $items        Already-serialised discriminated-union items.
     * @param  string|null                             $nextCursor   Encoded cursor or null.
     * @param  list<string>                            $typesIncluded  Effective type set after dropping invalid.
     * @param  list<string>                            $warnings     User-facing warning strings.
     */
    public function __construct(
        public array $items,
        public ?string $nextCursor,
        public bool $hasMore,
        public array $typesIncluded,
        public array $warnings,
    ) {}

    public function jsonSerialize(): array
    {
        return [
            'data' => $this->items,
            'next_cursor' => $this->nextCursor,
            'has_more' => $this->hasMore,
            'types_included' => $this->typesIncluded,
            'warnings' => $this->warnings,
        ];
    }
}
