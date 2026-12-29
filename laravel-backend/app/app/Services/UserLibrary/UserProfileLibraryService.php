<?php

namespace App\Services\UserLibrary;

use App\Http\Resources\ExerciseBundleResource;
use App\Http\Resources\ExerciseResource;
use App\Http\Resources\ProgramResource;
use App\Http\Resources\UserLibraryItemResource;
use App\Http\Resources\WorkoutResource;
use App\Models\Category;
use App\Models\ExerciseBundle;
use App\Models\ExerciseBundleCommit;
use App\Models\Muscle;
use App\Models\MuscleGroup;
use App\Models\Program;
use App\Models\ProgramCommit;
use App\Models\User;
use App\Models\VisibilityType;
use App\Models\Workout;
use App\Models\WorkoutCommit;
use App\Services\Commit\ExerciseBundleCommitService;
use App\Services\Commit\ProgramCommitService;
use App\Services\Commit\WorkoutCommitService;
use App\Services\Discover\DiscoverFilters;
use App\Services\Discover\DiscoverLegBuilder;
use Illuminate\Database\Eloquent\Builder;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Http\Resources\Json\ResourceCollection;
use Illuminate\Pagination\LengthAwarePaginator;
use Illuminate\Pagination\Paginator;
use Illuminate\Support\Facades\Auth;
use Illuminate\Support\Facades\DB;

/**
 * Orchestrator for `GET /users/{username}/library` — the creator-scoped
 * unified library feed.
 *
 * # What this endpoint returns
 *
 * A single offset-paginated feed of every asset the named profile user
 * CREATED (not contributed-to — mirrors the intent of the retired
 * per-type `UserController::exercises/etc` endpoints) across all four
 * repo types. Each item is wrapped in a `{type, data: {...}}`
 * discriminated-union envelope, matching `/library`'s per-item shape
 * so the frontend can reuse its type-narrowing code.
 *
 * # Access control — viewer gating (the security contract)
 *
 * The route is public — unauthenticated viewers can browse another
 * user's public library. Two invariants enforce that private / hidden
 * rows never leak to non-owners:
 *
 *   1. **Backend gate.** {@see parseFilters()} hard-overrides any
 *      user-provided `visibility` + `is_library` query params when the
 *      viewer is not the profile user. For non-owners (including
 *      unauthenticated viewers) the filters ALWAYS resolve to
 *      `visibility=public` + `is_library=true`, regardless of what the
 *      query string says. A malicious `?visibility=private&is_library=all`
 *      request is silently normalised to the safe shape.
 *
 *   2. **Leg-builder WHERE.** {@see \App\Services\Discover\DiscoverLegBuilder::applyUserProfileScope()}
 *      then scopes every leg to `created_by = profileUserId`, applies
 *      the `is_library` + `visibility_type_id` clauses, and (for
 *      authed viewers) projects the star + fork counts. The scope is
 *      inside the leg-builder, not the service — that keeps the
 *      access-control WHERE at the lowest layer that has access to
 *      the specific model's table.
 *
 * Own-profile unlock: when the authed viewer IS the profile user, the
 * filters struct honours user-provided `visibility` + `is_library`,
 * letting the owner see their own private / hidden rows + narrow by
 * visibility.
 *
 * # Pagination strategy
 *
 * Merge-in-PHP, identical to {@see UserLibraryService}. See that
 * service's class docblock for the rationale.
 */
class UserProfileLibraryService
{
    /** @var list<string> */
    private const TYPE_ORDER = ['exercise', 'bundle', 'workout', 'program'];

    /** @var list<string> */
    private const VALID_SORTS = [
        'newest',
        'oldest',
        'recently_updated',
        'alphabetical',
        'most_starred',
        'most_forked',
        'relevance',
    ];

    /**
     * Run the creator-scoped library query for the named profile user.
     *
     * Throws 404 on unknown username (via `firstOrFail`).
     *
     * @param  array<string, mixed>  $params
     */
    public function library(string $username, array $params): ResourceCollection
    {
        $profileUser = User::where('username', $username)->firstOrFail();

        $authUserId = Auth::id();
        $viewerIsProfile = $authUserId !== null && $authUserId === $profileUser->id;

        $filters = $this->parseFilters($params, $profileUser->id, $viewerIsProfile);

        $perPage = $filters->perPage;
        $currentPage = $this->parsePage($params);

        $legs = new DiscoverLegBuilder($filters, null, $authUserId);

        [$rows, $total] = $this->paginate($legs, $filters, $currentPage, $perPage);

        $this->hydrateTipCommits($rows);

        $items = $this->serializeItems($rows);

        $paginator = new LengthAwarePaginator(
            items: $items,
            total: $total,
            perPage: $perPage,
            currentPage: $currentPage,
            options: [
                'path' => Paginator::resolveCurrentPath(),
                'query' => $this->queryStringFor($params),
            ],
        );

        return UserLibraryItemResource::collection($paginator);
    }

    /**
     * Parse + validate filters into a `DiscoverFilters` struct with
     * `scope='user_library'`.
     *
     * Security-critical: when `$viewerIsProfile === false`, the
     * `visibility` + `is_library` fields are HARD-FORCED to the safe
     * shape (`public` + `'true'`), regardless of user-provided values.
     * This is the single line of defense preventing private / hidden
     * rows from leaking to non-owners. Do NOT move this logic closer
     * to the leg builder — the leg builder is a pure query shape
     * layer and trusts its inputs.
     *
     * @param  array<string, mixed>  $params
     */
    private function parseFilters(array $params, int $profileUserId, bool $viewerIsProfile): DiscoverFilters
    {
        $types = $this->parseTypes($params['types'] ?? null);
        $search = $this->stringOrNull($params['search'] ?? null);
        $sort = $this->parseSort($params['sort'] ?? null, $search);

        $isForked = $this->parseBool($params['is_forked'] ?? null);

        $createdAfter = $this->parseDate($params['created_after'] ?? null);
        $createdBefore = $this->parseDate($params['created_before'] ?? null);

        $muscleIds = $this->resolveMuscleIds($params['exercise_muscles'] ?? null);
        $categoryIds = $this->resolveCategoryIds($params['exercise_categories'] ?? null);

        // Viewer gating — the access-control line.
        if ($viewerIsProfile) {
            $visibilityTypeId = null;
            $visibility = $this->stringOrNull($params['visibility'] ?? null);
            if ($visibility !== null) {
                $visibilityTypeId = VisibilityType::where('name', $visibility)->value('id');
            }
            $isLibrary = $this->stringOrNull($params['is_library'] ?? null);
        } else {
            // Non-owner: force public-only + library-only regardless of
            // the query string. Any values a non-owner tried to pass
            // for visibility / is_library are silently discarded.
            $visibilityTypeId = VisibilityType::where('name', 'public')->value('id');
            $isLibrary = 'true';
        }

        $perPage = $this->parsePerPage($params['per_page'] ?? null);

        return new DiscoverFilters(
            types: $types,
            search: $search,
            userId: null,
            sort: $sort,
            isForked: $isForked,
            isStarred: null,
            createdAfter: $createdAfter,
            createdBefore: $createdBefore,
            exerciseMuscleIds: $muscleIds,
            exerciseCategoryIds: $categoryIds,
            perPage: $perPage,
            scope: 'user_library',
            isLibrary: $isLibrary,
            visibilityTypeId: $visibilityTypeId,
            profileUserId: $profileUserId,
        );
    }

    /**
     * @return list<string>
     */
    private function parseTypes(mixed $raw): array
    {
        if (!is_string($raw) || trim($raw) === '') {
            return self::TYPE_ORDER;
        }

        $requested = array_map('trim', explode(',', strtolower($raw)));
        $valid = array_values(array_intersect(self::TYPE_ORDER, $requested));

        return $valid === [] ? self::TYPE_ORDER : $valid;
    }

    /**
     * Parse the `sort` query param. User-profile-specific default:
     * `newest` (what has this user been making lately), not
     * `recently_updated` (library hub's "what have I been updating
     * lately"). Different user intent.
     *
     * `relevance` without `search` silently falls back to the default
     * `newest`, mirroring library / discover's "relevance needs
     * search" semantic.
     */
    private function parseSort(mixed $raw, ?string $search): string
    {
        $default = ($search !== null && $search !== '') ? 'relevance' : 'newest';

        if (!is_string($raw) || trim($raw) === '') {
            return $default;
        }

        $normalised = strtolower(trim($raw));
        if (!in_array($normalised, self::VALID_SORTS, true)) {
            return $default;
        }

        if ($normalised === 'relevance' && ($search === null || $search === '')) {
            return 'newest';
        }

        return $normalised;
    }

    private function parseBool(mixed $raw): ?bool
    {
        if ($raw === null || $raw === '') {
            return null;
        }
        if (is_bool($raw)) {
            return $raw;
        }
        $normalised = strtolower((string) $raw);
        if (in_array($normalised, ['1', 'true'], true)) {
            return true;
        }
        if (in_array($normalised, ['0', 'false'], true)) {
            return false;
        }

        return null;
    }

    private function parseDate(mixed $raw): ?string
    {
        if (!is_string($raw) || $raw === '') {
            return null;
        }
        $parsed = \DateTimeImmutable::createFromFormat('!Y-m-d', $raw);
        if ($parsed === false) {
            return null;
        }

        return $parsed->format('Y-m-d');
    }

    private function parsePerPage(mixed $raw): int
    {
        if ($raw === null || $raw === '') {
            return 20;
        }
        $int = (int) $raw;
        if ($int < 1) {
            return 20;
        }

        return min($int, 100);
    }

    /**
     * @param  array<string, mixed>  $params
     */
    private function parsePage(array $params): int
    {
        $raw = $params['page'] ?? null;
        if ($raw === null || $raw === '') {
            return 1;
        }
        $int = (int) $raw;

        return max(1, $int);
    }

    private function stringOrNull(mixed $raw): ?string
    {
        if (!is_string($raw)) {
            return null;
        }
        $trimmed = trim($raw);

        return $trimmed === '' ? null : $trimmed;
    }

    /**
     * @return list<int>
     */
    private function resolveMuscleIds(mixed $raw): array
    {
        if (!is_string($raw) || trim($raw) === '') {
            return [];
        }

        $requested = array_values(array_filter(
            array_map(fn ($n) => trim(strtolower((string) $n)), explode(',', $raw)),
            fn ($n) => $n !== '',
        ));
        if ($requested === []) {
            return [];
        }

        $groupRows = MuscleGroup::query()
            ->whereIn('name_lower', $requested)
            ->with('muscles:id,muscle_group_id')
            ->get(['id', 'name']);
        $matchedGroupNames = $groupRows->map(fn ($g) => strtolower($g->name))->all();
        $groupMuscleIds = $groupRows->flatMap(fn ($g) => $g->muscles->pluck('id'))->all();

        $remaining = array_values(array_diff($requested, $matchedGroupNames));
        $muscleIds = $remaining === []
            ? []
            : Muscle::query()
                ->whereIn('name_lower', $remaining)
                ->pluck('id')
                ->all();

        return array_values(array_unique(array_map('intval', array_merge($groupMuscleIds, $muscleIds))));
    }

    /**
     * @return list<int>
     */
    private function resolveCategoryIds(mixed $raw): array
    {
        if (!is_string($raw) || trim($raw) === '') {
            return [];
        }

        $requested = array_values(array_filter(
            array_map(fn ($n) => trim(strtolower((string) $n)), explode(',', $raw)),
            fn ($n) => $n !== '',
        ));
        if ($requested === []) {
            return [];
        }

        return Category::query()
            ->whereIn(DB::raw('LOWER(name)'), $requested)
            ->pluck('id')
            ->map(fn ($id) => (int) $id)
            ->all();
    }

    /**
     * @return array{0: list<array{type: string, row: Model}>, 1: int}
     */
    private function paginate(DiscoverLegBuilder $legs, DiscoverFilters $filters, int $page, int $perPage): array
    {
        $offset = ($page - 1) * $perPage;
        $fetchLimit = $offset + $perPage;

        $total = 0;
        $merged = [];

        foreach ($filters->types as $type) {
            $countQuery = $legs->legFor($type);
            $total += $countQuery->count();

            if ($fetchLimit === 0) {
                continue;
            }

            $fetchQuery = $legs->legFor($type);
            $this->applySort($fetchQuery, $filters->sort);
            $fetchQuery->limit($fetchLimit);

            foreach ($fetchQuery->get() as $row) {
                $merged[] = $this->wrapRow($type, $row, $filters->sort);
            }
        }

        usort($merged, $this->comparator($filters->sort));

        $slice = array_slice($merged, $offset, $perPage);
        $rows = array_map(
            static fn (array $entry): array => ['type' => $entry['type'], 'row' => $entry['row']],
            $slice,
        );

        return [$rows, $total];
    }

    private function applySort(Builder $query, string $sort): void
    {
        $model = $query->getModel();
        $createdAtCol = $model->qualifyColumn('created_at');
        $updatedAtCol = $model->qualifyColumn('updated_at');
        $nameCol = $model->qualifyColumn('name');
        $idCol = $model->qualifyColumn('id');

        match ($sort) {
            'newest' => $query->orderBy($createdAtCol, 'desc')->orderBy($idCol, 'desc'),
            'oldest' => $query->orderBy($createdAtCol, 'asc')->orderBy($idCol, 'asc'),
            'recently_updated' => $query->orderBy($updatedAtCol, 'desc')->orderBy($idCol, 'desc'),
            'alphabetical' => $query->orderBy($nameCol, 'asc')->orderBy($idCol, 'asc'),
            'most_starred' => $query->orderBy('stars_count', 'desc')
                ->orderBy($createdAtCol, 'desc')
                ->orderBy($idCol, 'desc'),
            'most_forked' => $query->orderBy('forks_count', 'desc')
                ->orderBy($createdAtCol, 'desc')
                ->orderBy($idCol, 'desc'),
            'relevance' => $query->orderBy('_rank', 'desc')
                ->orderBy($createdAtCol, 'desc')
                ->orderBy($idCol, 'desc'),
        };
    }

    /**
     * @return array{type: string, row: Model, created_at: string, updated_at: string, name: string, id: int, sort_value: int|float}
     */
    private function wrapRow(string $type, Model $row, string $sort): array
    {
        $sortValue = 0;
        if ($sort === 'most_starred') {
            $sortValue = (int) ($row->stars_count ?? 0);
        } elseif ($sort === 'most_forked') {
            $sortValue = (int) ($row->forks_count ?? 0);
        } elseif ($sort === 'relevance') {
            $sortValue = (float) ($row->_rank ?? 0.0);
        }

        return [
            'type' => $type,
            'row' => $row,
            'created_at' => $row->created_at->format('Y-m-d H:i:s.u'),
            'updated_at' => $row->updated_at->format('Y-m-d H:i:s.u'),
            'name' => (string) $row->name,
            'id' => (int) $row->id,
            'sort_value' => $sortValue,
        ];
    }

    /**
     * @return callable(array, array): int
     */
    private function comparator(string $sort): callable
    {
        return match ($sort) {
            'newest' => static fn (array $a, array $b): int => strcmp($b['created_at'], $a['created_at']) ?: ($b['id'] <=> $a['id']),
            'oldest' => static fn (array $a, array $b): int => strcmp($a['created_at'], $b['created_at']) ?: ($a['id'] <=> $b['id']),
            'recently_updated' => static fn (array $a, array $b): int => strcmp($b['updated_at'], $a['updated_at']) ?: ($b['id'] <=> $a['id']),
            'alphabetical' => static fn (array $a, array $b): int => strcasecmp($a['name'], $b['name']) ?: ($a['id'] <=> $b['id']),
            'most_starred', 'most_forked', 'relevance' => static function (array $a, array $b): int {
                $cmp = $b['sort_value'] <=> $a['sort_value'];
                if ($cmp !== 0) {
                    return $cmp;
                }
                $cmp = strcmp($b['created_at'], $a['created_at']);
                if ($cmp !== 0) {
                    return $cmp;
                }

                return $b['id'] <=> $a['id'];
            },
        };
    }

    /**
     * @param  list<array{type: string, row: Model}>  $rows
     */
    private function hydrateTipCommits(array $rows): void
    {
        $byType = ['bundle' => [], 'workout' => [], 'program' => []];
        foreach ($rows as $entry) {
            if (isset($byType[$entry['type']])) {
                $byType[$entry['type']][] = $entry['row'];
            }
        }

        if ($byType['bundle'] !== []) {
            $this->hydrateBundleTipCommits($byType['bundle']);
        }
        if ($byType['workout'] !== []) {
            $this->hydrateWorkoutTipCommits($byType['workout']);
        }
        if ($byType['program'] !== []) {
            $this->hydrateProgramTipCommits($byType['program']);
        }
    }

    /**
     * @param  list<ExerciseBundle>  $bundles
     */
    private function hydrateBundleTipCommits(array $bundles): void
    {
        $ids = array_map(static fn (ExerciseBundle $b) => $b->id, $bundles);
        $commits = ExerciseBundleCommit::whereIn('exercise_bundle_id', $ids)
            ->whereDoesntHave('children')
            ->whereDoesntHave('mergeChildren')
            ->with(ExerciseBundleCommitService::COMMIT_EAGER_LOADS)
            ->latest()
            ->get()
            ->groupBy('exercise_bundle_id');

        foreach ($bundles as $bundle) {
            $bundle->setRelation('latestTipCommit', $commits->get($bundle->id)?->first());
        }
    }

    /**
     * @param  list<Workout>  $workouts
     */
    private function hydrateWorkoutTipCommits(array $workouts): void
    {
        $ids = array_map(static fn (Workout $w) => $w->id, $workouts);
        $commits = WorkoutCommit::whereIn('workout_id', $ids)
            ->whereDoesntHave('children')
            ->whereDoesntHave('mergeChildren')
            ->with(WorkoutCommitService::commitEagerLoads())
            ->latest()
            ->get()
            ->groupBy('workout_id');

        foreach ($workouts as $workout) {
            $workout->setRelation('latestTipCommit', $commits->get($workout->id)?->first());
        }
    }

    /**
     * @param  list<Program>  $programs
     */
    private function hydrateProgramTipCommits(array $programs): void
    {
        $ids = array_map(static fn (Program $p) => $p->id, $programs);
        $commits = ProgramCommit::whereIn('program_id', $ids)
            ->whereDoesntHave('children')
            ->whereDoesntHave('mergeChildren')
            ->with(ProgramCommitService::COMMIT_EAGER_LOADS)
            ->latest()
            ->get()
            ->groupBy('program_id');

        foreach ($programs as $program) {
            $program->setRelation('latestTipCommit', $commits->get($program->id)?->first());
        }
    }

    /**
     * @param  list<array{type: string, row: Model}>  $rows
     * @return list<array{type: string, data: array<string, mixed>}>
     */
    private function serializeItems(array $rows): array
    {
        $request = request();
        $items = [];
        foreach ($rows as $entry) {
            $resource = match ($entry['type']) {
                'exercise' => new ExerciseResource($entry['row']),
                'bundle' => new ExerciseBundleResource($entry['row']),
                'workout' => new WorkoutResource($entry['row']),
                'program' => new ProgramResource($entry['row']),
            };

            $items[] = [
                'type' => $entry['type'],
                'data' => $resource->resolve($request),
            ];
        }

        return $items;
    }

    /**
     * @param  array<string, mixed>  $params
     * @return array<string, mixed>
     */
    private function queryStringFor(array $params): array
    {
        $copy = $params;
        unset($copy['page']);

        return $copy;
    }
}
