<?php

namespace App\Services\Discover;

/**
 * Pure value object for the parsed, validated `/discover` query filters.
 *
 * Constructed by {@see DiscoverService::parseFilters()} from the raw
 * request query params. Every consumer downstream of the service reads
 * from this struct instead of touching the request directly.
 *
 * All fields are normalised:
 * - `types` is a non-empty ordered list of valid enum values. The
 *   canonical order is `exercise → bundle → workout → program` so the
 *   type-rank tie-breaker in the paginator is stable.
 * - `userId` is resolved from the `user=` username. Null if no filter or
 *   if the username did not resolve (→ empty result, not 404).
 * - `exerciseMuscleIds` and `exerciseCategoryIds` are pre-resolved from
 *   the csv of names. Unknown names are dropped and surfaced in the
 *   warnings list by the service.
 * - `sort` is one of `newest`, `most_starred`, `most_forked`,
 *   `relevance` for discover. Library adds `oldest`,
 *   `recently_updated`, `alphabetical`. Validated at the service
 *   boundary; default `newest` for discover, `recently_updated` for
 *   library.
 * - `perPage` is clamped to 1..100.
 * - `scope` discriminator: `'public'` (discover — public-visibility
 *   clamp), `'library'` (the authed library feed — `created_by =
 *   authUser` + no visibility clamp + `is_library` filter),
 *   or `'user_library'` (profile-owner-scoped library — `created_by =
 *   profileUserId` + optional `visibility` + `is_library` filter, with
 *   viewer gating enforced at the service layer above this struct).
 *   Discover always sets `'public'`; `UserLibraryService` sets
 *   `'library'`; `UserProfileLibraryService` sets `'user_library'`.
 * - `isLibrary` is only read when `scope === 'library'` or
 *   `'user_library'`. Values: `'true'` (only in-library rows),
 *   `'false'` (only hidden rows, e.g. implicit forks), or `'all'`.
 *   Null = default to `'true'` inside the leg builder.
 * - `profileUserId` is only read when `scope === 'user_library'`.
 *   Pre-resolved from the URL username segment — null in every other
 *   scope.
 */
final readonly class DiscoverFilters
{
    /**
     * @param  list<string>  $types                Canonical ordered list of type enum values.
     * @param  list<int>     $exerciseMuscleIds    Pre-resolved muscle ids (exercise leg only).
     * @param  list<int>     $exerciseCategoryIds  Pre-resolved category ids (exercise leg only).
     */
    public function __construct(
        public array $types,
        public ?string $search,
        public ?int $userId,
        public string $sort,
        public ?bool $isForked,
        public ?bool $isStarred,
        public ?string $createdAfter,
        public ?string $createdBefore,
        public array $exerciseMuscleIds,
        public array $exerciseCategoryIds,
        public int $perPage,
        public string $scope = 'public',
        public ?string $isLibrary = null,
        public ?int $visibilityTypeId = null,
        public ?int $profileUserId = null,
    ) {}
}
