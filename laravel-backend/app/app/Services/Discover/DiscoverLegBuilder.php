<?php

namespace App\Services\Discover;

use App\Models\Exercise;
use App\Models\ExerciseBundle;
use App\Models\Program;
use App\Models\Workout;
use Illuminate\Database\Eloquent\Builder;

/**
 * Per-type Eloquent query builder factory for the unified `/discover`
 * endpoint.
 *
 * Each `*Leg()` method returns a query scoped to the requested filters
 * but **not yet executed and not yet sorted/cursor-paginated** — the
 * paginator layer applies ORDER BY, cursor WHERE, and LIMIT on top of
 * each leg.
 *
 * Shared filters (visibility, search, user, is_forked, is_starred,
 * created_after, created_before) touch every leg identically. Type-
 * scoped filters (today: `exercise_muscles`, `exercise_categories`)
 * touch only the legs they apply to; all other legs ignore them.
 *
 * Eager loads + stars_count / forks_count / is_starred projections are
 * added here so that when the paginator executes the leg it returns
 * fully-hydrated Eloquent models ready for the Resource layer. Latest
 * tip commits are NOT loaded here — the service runs a second batch
 * query after pagination to avoid per-item N+1 on commit eager loads.
 */
class DiscoverLegBuilder
{
    /**
     * Map from the public type enum value to its leg builder method.
     */
    private const LEG_METHODS = [
        'exercise' => 'exerciseLeg',
        'bundle' => 'bundleLeg',
        'workout' => 'workoutLeg',
        'program' => 'programLeg',
    ];

    /**
     * @param  int|null  $publicVisibilityId  Required when `$filters->scope === 'public'`
     *                                        (discover path). Library callers pass null —
     *                                        the visibility clamp does not run and the
     *                                        value is never read.
     */
    public function __construct(
        private readonly DiscoverFilters $filters,
        private readonly ?int $publicVisibilityId,
        private readonly ?int $authUserId,
    ) {}

    /**
     * Build the leg for the given type enum value.
     *
     * @throws \InvalidArgumentException for unknown type values.
     */
    public function legFor(string $type): Builder
    {
        $method = self::LEG_METHODS[$type] ?? null;
        if ($method === null) {
            throw new \InvalidArgumentException("Unknown discover leg type: {$type}");
        }

        return $this->{$method}();
    }

    public function exerciseLeg(): Builder
    {
        $query = Exercise::query()
            ->with(['creator', 'visibilityType', 'exerciseMuscles.muscle.muscleGroup', 'exerciseMuscles.category']);

        $this->applySharedFilters($query);

        // Type-scoped filters: exercise only.
        if ($this->filters->exerciseMuscleIds !== []) {
            $muscleIds = $this->filters->exerciseMuscleIds;
            $query->whereHas('exerciseMuscles', function (Builder $q) use ($muscleIds) {
                $q->whereIn('muscle_id', $muscleIds);
            });
        }

        if ($this->filters->exerciseCategoryIds !== []) {
            $categoryIds = $this->filters->exerciseCategoryIds;
            $query->whereHas('exerciseMuscles', function (Builder $q) use ($categoryIds) {
                $q->whereIn('category_id', $categoryIds);
            });
        }

        return $query;
    }

    public function bundleLeg(): Builder
    {
        $query = ExerciseBundle::query()
            ->with(['creator', 'visibilityType']);

        $this->applySharedFilters($query);

        return $query;
    }

    public function workoutLeg(): Builder
    {
        $query = Workout::query()
            ->with(['creator', 'visibilityType']);

        $this->applySharedFilters($query);

        return $query;
    }

    public function programLeg(): Builder
    {
        $query = Program::query()
            ->with(['creator', 'visibilityType']);

        $this->applySharedFilters($query);

        return $query;
    }

    /**
     * Apply the filters that every leg shares, in place on the passed
     * query builder.
     *
     * Two non-obvious behaviours:
     *
     * 1. `is_starred` without authentication forces the leg to return
     *    an empty set. The service layer short-circuits this case
     *    before the paginator runs and adds a warning — but the leg
     *    builder stays safe even when called in isolation so a future
     *    caller can't accidentally leak unauthenticated star filters.
     *
     * 2. `stars_count`, `forks_count`, and `is_starred` are always
     *    projected when authenticated — the paginator needs them for
     *    sorting and cursor continuation, and the Resource layer
     *    serialises them into the response.
     */
    private function applySharedFilters(Builder $query): void
    {
        $filters = $this->filters;

        // Scope discriminator — 'public' (discover, default) clamps to
        // the public visibility. 'library' drops the visibility clamp
        // and swaps in a `created_by = authUserId` WHERE + optional
        // `is_library` filter. 'user_library' scopes every leg to
        // `created_by = profileUserId` + optional `is_library` +
        // `visibility` filters.
        if ($filters->scope === 'library') {
            $this->applyLibraryScope($query);
        } elseif ($filters->scope === 'user_library') {
            $this->applyUserProfileScope($query);
        } else {
            $query->where($query->getModel()->qualifyColumn('visibility_type_id'), $this->publicVisibilityId);
        }

        if ($filters->search !== null && $filters->search !== '') {
            $this->applyFtsSearch($query, $filters->search);

            if ($filters->sort === 'relevance') {
                $this->applyRelevanceRank($query, $filters->search);
            }
        }

        if ($filters->userId !== null) {
            $query->where(
                $query->getModel()->qualifyColumn('created_by'),
                $filters->userId
            );
        }

        if ($filters->isForked !== null) {
            $query->where(
                $query->getModel()->qualifyColumn('is_forked'),
                $filters->isForked
            );
        }

        if ($filters->createdAfter !== null) {
            $query->whereDate(
                $query->getModel()->qualifyColumn('created_at'),
                '>=',
                $filters->createdAfter
            );
        }

        if ($filters->createdBefore !== null) {
            $query->whereDate(
                $query->getModel()->qualifyColumn('created_at'),
                '<=',
                $filters->createdBefore
            );
        }

        // is_starred — scoped to the authenticated user. When no auth user
        // is present and the filter is active, force-empty the leg so the
        // endpoint can't leak "starred by anyone" semantics.
        if ($filters->isStarred !== null) {
            if ($this->authUserId === null) {
                $query->whereRaw('1=0');
            } elseif ($filters->isStarred === true) {
                $authUserId = $this->authUserId;
                $query->whereHas('stars', function (Builder $q) use ($authUserId) {
                    $q->where('user_id', $authUserId);
                });
            } else {
                $authUserId = $this->authUserId;
                $query->whereDoesntHave('stars', function (Builder $q) use ($authUserId) {
                    $q->where('user_id', $authUserId);
                });
            }
        }

        // Projections needed by sort + cursor + response serialisation.
        $query->withCount('stars');
        $query->withCount('forks');

        if ($this->authUserId !== null) {
            $query->withIsStarred($this->authUserId);
        }
    }

    /**
     * Apply the library-scope WHERE clauses:
     *
     * 1. Creator scope — every leg filters by `created_by = authUser`
     *    uniformly across all four asset types.
     * 2. `is_library` filter — defaults to `'true'` (only in-library
     *    rows) when the filter is absent, matches discover-style
     *    semantics. `'false'` returns only hidden rows; `'all'` skips
     *    the filter entirely.
     *
     * Called from {@see self::applySharedFilters()} only when
     * `$filters->scope === 'library'`. Requires `authUserId` to be
     * non-null — the route is authed, so a null here is a bug in the
     * caller, not a legitimate state.
     */
    private function applyLibraryScope(Builder $query): void
    {
        $model = $query->getModel();
        $authUserId = $this->authUserId;

        $query->where($model->qualifyColumn('created_by'), $authUserId);

        $isLibrary = $this->filters->isLibrary ?? 'true';
        if ($isLibrary === 'true') {
            $query->where($model->qualifyColumn('is_library'), true);
        } elseif ($isLibrary === 'false') {
            $query->where($model->qualifyColumn('is_library'), false);
        }
        // 'all' = skip the filter.

        if ($this->filters->visibilityTypeId !== null) {
            $query->where($model->qualifyColumn('visibility_type_id'), $this->filters->visibilityTypeId);
        }
    }

    /**
     * Apply the user-profile-scope WHERE clauses:
     *
     * 1. Creator scope — every leg filters by `created_by =
     *    profileUserId` uniformly. Mirrors the intent of the retired
     *    per-type `UserController::exercises/etc` endpoints.
     * 2. `is_library` filter — same three-state semantics as
     *    `applyLibraryScope`. Defaults to `'true'`.
     * 3. Optional `visibility_type_id` clamp.
     *
     * Viewer gating (force visibility=public + is_library=true when
     * the viewer is not the profile user) happens in
     * {@see \App\Services\UserLibrary\UserProfileLibraryService::parseFilters()}
     * BEFORE this struct is built. By the time we get here, the
     * filters are already tamper-safe for the current viewer.
     *
     * `profileUserId` must be non-null — null here is a bug in the
     * caller (the service layer is responsible for resolving the
     * username → id and setting it on the filters struct).
     */
    private function applyUserProfileScope(Builder $query): void
    {
        $model = $query->getModel();
        $profileUserId = $this->filters->profileUserId;

        if ($profileUserId === null) {
            throw new \LogicException(
                'user_library scope requires DiscoverFilters::profileUserId to be set.'
            );
        }

        $query->where($model->qualifyColumn('created_by'), $profileUserId);

        $isLibrary = $this->filters->isLibrary ?? 'true';
        if ($isLibrary === 'true') {
            $query->where($model->qualifyColumn('is_library'), true);
        } elseif ($isLibrary === 'false') {
            $query->where($model->qualifyColumn('is_library'), false);
        }

        if ($this->filters->visibilityTypeId !== null) {
            $query->where($model->qualifyColumn('visibility_type_id'), $this->filters->visibilityTypeId);
        }
    }

    /**
     * Apply the full-text search predicate.
     *
     * When the input contains a `"` we assume phrase mode and run the
     * stripped content through `phraseto_tsquery`. Otherwise we build a
     * sanitised `to_tsquery` expression ending in `:*` so the last (in-
     * progress) token matches as a prefix — this gives the search box
     * autocomplete-style live-matching without a second round trip.
     *
     * If sanitisation produces an empty expression (user typed only
     * metacharacters like `&|!`), the leg is force-empty instead of
     * erroring.
     */
    private function applyFtsSearch(Builder $query, string $search): void
    {
        $table = $query->getModel()->getTable();
        $col = "{$table}.search_vector";

        if (str_contains($search, '"')) {
            $phrase = trim(str_replace('"', ' ', $search));
            if ($phrase === '') {
                $query->whereRaw('1=0');
                return;
            }
            $query->whereRaw("{$col} @@ phraseto_tsquery('english', ?)", [$phrase]);
            return;
        }

        $tsQuery = self::buildTsQuery($search);
        if ($tsQuery === '') {
            $query->whereRaw('1=0');
            return;
        }
        $query->whereRaw("{$col} @@ to_tsquery('english', ?)", [$tsQuery]);
    }

    /**
     * Project `ts_rank(search_vector, plainto_tsquery('english', :q)) AS _rank`
     * onto the leg so the paginator can ORDER BY `_rank` and emit a
     * stable cursor. Uses `plainto_tsquery` for ranking regardless of
     * phrase vs prefix matching — ranking is a scoring function, not a
     * match predicate.
     */
    private function applyRelevanceRank(Builder $query, string $search): void
    {
        $table = $query->getModel()->getTable();
        $query->addSelect("{$table}.*")
            ->selectRaw(
                "ts_rank({$table}.search_vector, plainto_tsquery('english', ?)) AS _rank",
                [$search]
            );
    }

    /**
     * Build a safe `to_tsquery` expression from raw user input. Tokens
     * are whitespace-separated. FTS metacharacters (`& | ! ( ) : * \ '
     * " < >`) are stripped from each token, empty tokens dropped, the
     * surviving tokens joined with ` & `, and the final token suffixed
     * with `:*` for prefix matching.
     *
     * Returns an empty string when there is nothing left after stripping
     * — callers should treat that as "match nothing".
     */
    public static function buildTsQuery(string $search): string
    {
        $tokens = preg_split('/\s+/', trim($search)) ?: [];

        $cleaned = [];
        foreach ($tokens as $token) {
            $stripped = preg_replace('/[&|!():*\\\\\'"<>]/u', '', $token);
            if ($stripped === null || $stripped === '') {
                continue;
            }
            $cleaned[] = $stripped;
        }

        if ($cleaned === []) {
            return '';
        }

        $lastIdx = count($cleaned) - 1;
        $cleaned[$lastIdx] .= ':*';

        return implode(' & ', $cleaned);
    }
}
