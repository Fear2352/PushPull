<?php

namespace App\Services\Discover;

use Illuminate\Database\Eloquent\Model;

/**
 * Internal container returned by {@see DiscoverPaginator::paginate()}.
 *
 * Carries the already-merged, already-sliced page of rows plus the
 * cursor for the next page. The service layer wraps this in a
 * {@see DiscoverResponse} after serialising each row through its
 * Resource class.
 */
final readonly class DiscoverPage
{
    /**
     * @param  list<array{type: string, row: Model}>  $rows   Typed, ordered rows for this page.
     * @param  string|null                            $nextCursor  Encoded cursor or null when no more pages.
     */
    public function __construct(
        public array $rows,
        public ?string $nextCursor,
        public bool $hasMore,
    ) {}
}
