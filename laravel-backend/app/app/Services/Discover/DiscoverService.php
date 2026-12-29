<?php

namespace App\Services\Discover;

use App\Http\Resources\ExerciseBundleResource;
use App\Http\Resources\ExerciseResource;
use App\Http\Resources\ProgramResource;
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
use Illuminate\Database\Eloquent\Collection;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Auth;
use Illuminate\Support\Facades\DB;

/**
 * Orchestrator for the unified `/discover` endpoint.
 *
 * Responsibilities, top to bottom:
 *
 * 1. Parse the raw query params into a validated {@see DiscoverFilters}
 *    — includes csv splitting, type enum narrowing, muscle/category
 *    name → id resolution, and username → user-id resolution.
 * 2. Collect user-facing warnings for dropped or inapplicable filters.
 * 3. Short-circuit empty responses (e.g. `is_starred=true` without
 *    authentication).
 * 4. Delegate pagination to {@see DiscoverPaginator}.
 * 5. Batch-hydrate latest tip commits for bundles/workouts/programs
 *    (exercises don't have commits).
 * 6. Serialize each hydrated row through its typed Resource, wrap it
 *    in the discriminated-union envelope, and return a
 *    {@see DiscoverResponse}.
 */
class DiscoverService
{
    /** @var list<string> The canonical ordered set of type enum values. */
    private const TYPE_ORDER = ['exercise', 'bundle', 'workout', 'program'];

    /** @var list<string> */
    private const VALID_SORTS = ['newest', 'most_starred', 'most_forked', 'relevance'];

    public function __construct(
        private readonly DiscoverPaginator $paginator,
    ) {}

    /**
     * Run the discover query and build a response DTO.
     *
     * @param  array<string, mixed>  $params  Raw request query params
     *   (usually `$request->query()`). Unknown keys are ignored.
     */
    public function discover(array $params): DiscoverResponse
    {
        $authUserId = Auth::id();

        // Parse + collect warnings. Warnings are collected in parallel
        // with parsing so we can surface both "unknown type dropped"
        // and "name not resolved" from a single pass.
        $warnings = [];
        $filters = $this->parseFilters($params, $authUserId, $warnings);

        // Short-circuit: `is_starred` without auth returns an empty
        // feed with a warning. The leg builder would also force-empty
        // each leg, but this avoids four no-op queries.
        if ($filters->isStarred !== null && $authUserId === null) {
            return new DiscoverResponse(
                items: [],
                nextCursor: null,
                hasMore: false,
                typesIncluded: $filters->types,
                warnings: array_values($warnings),
            );
        }

        // Short-circuit: an explicit `user=` filter that failed to
        // resolve. The spec says an unknown username returns an empty
        // feed with no warning (same UX as the user existing but
        // having published nothing). The leg builder has no way to
        // distinguish "no filter" from "filter that resolved to null",
        // so we handle it here.
        if ($this->userFilterFailed($params, $filters)) {
            return new DiscoverResponse(
                items: [],
                nextCursor: null,
                hasMore: false,
                typesIncluded: $filters->types,
                warnings: array_values($warnings),
            );
        }

        $publicId = VisibilityType::where('name', 'public')->value('id');
        $legs = new DiscoverLegBuilder($filters, $publicId, $authUserId);

        $cursor = DiscoverCursor::decode($params['cursor'] ?? null);
        $page = $this->paginator->paginate($legs, $filters, $cursor, $filters->perPage);

        $this->hydrateTipCommits($page->rows);

        $items = $this->serializeItems($page->rows, request());

        return new DiscoverResponse(
            items: $items,
            nextCursor: $page->nextCursor,
            hasMore: $page->hasMore,
            typesIncluded: $filters->types,
            warnings: array_values($warnings),
        );
    }

    /**
     * Parse and normalise the raw query params into a DiscoverFilters
     * value object. Warnings are appended to the passed-by-reference
     * list.
     *
     * @param  array<string, mixed>  $params
     * @param  list<string>          $warnings
     */
    private function parseFilters(array $params, ?int $authUserId, array &$warnings): DiscoverFilters
    {
        $types = $this->parseTypes($params['types'] ?? null);

        $search = $this->stringOrNull($params['search'] ?? null);
        $sort = $this->parseSort($params['sort'] ?? null, $search, $params);

        $userId = null;
        if (($username = $this->stringOrNull($params['user'] ?? null)) !== null) {
            $userId = User::where('username', $username)->value('id');
            // Unknown username → null → every leg filters created_by = null
            // → empty result. No warning — matches the spec ("empty result,
            // not 404").
        }

        $isForked = $this->parseBool($params['is_forked'] ?? null);
        $isStarred = $this->parseBool($params['is_starred'] ?? null);

        if ($isStarred !== null && $authUserId === null) {
            $warnings[] = 'is_starred filter requires authentication';
        }

        $createdAfter = $this->parseDate($params['created_after'] ?? null);
        $createdBefore = $this->parseDate($params['created_before'] ?? null);

        [$muscleIds, $muscleWarnings] = $this->resolveMuscleIds($params['exercise_muscles'] ?? null, $types);
        foreach ($muscleWarnings as $w) {
            $warnings[] = $w;
        }

        [$categoryIds, $categoryWarnings] = $this->resolveCategoryIds($params['exercise_categories'] ?? null, $types);
        foreach ($categoryWarnings as $w) {
            $warnings[] = $w;
        }

        $perPage = $this->parsePerPage($params['per_page'] ?? null);

        return new DiscoverFilters(
            types: $types,
            search: $search,
            userId: $userId,
            sort: $sort,
            isForked: $isForked,
            isStarred: $isStarred,
            createdAfter: $createdAfter,
            createdBefore: $createdBefore,
            exerciseMuscleIds: $muscleIds,
            exerciseCategoryIds: $categoryIds,
            perPage: $perPage,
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
     * Parse the `sort` query param.
     *
     * When `search` is non-empty and no explicit, valid `sort` was
     * supplied the default flips to `relevance` — ranking by FTS score
     * is the useful default for a search query. With no search term we
     * keep the historical `newest` default (there's nothing to rank on).
     *
     * `relevance` without a search term is illegal and silently falls
     * back to `newest` (there is nothing to rank on). This mirrors the
     * existing "unknown sort → newest" pattern.
     *
     * @param  array<string, mixed>  $params
     */
    private function parseSort(mixed $raw, ?string $search, array $params): string
    {
        $explicitlySet = is_string($raw) && trim($raw) !== '';
        $default = ($search !== null && $search !== '') ? 'relevance' : 'newest';

        if (!$explicitlySet) {
            return $default;
        }

        $normalised = strtolower(trim($raw));
        if (!in_array($normalised, self::VALID_SORTS, true)) {
            return $default;
        }

        // Relevance is meaningless without a search term — silently fall
        // back to newest so cursor semantics stay sane.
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
        // Re-serialise to guarantee canonical format.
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

    private function stringOrNull(mixed $raw): ?string
    {
        if (!is_string($raw)) {
            return null;
        }
        $trimmed = trim($raw);

        return $trimmed === '' ? null : $trimmed;
    }

    /**
     * True when the request included an explicit `user=` filter but
     * the username didn't resolve to a real user id.
     *
     * @param  array<string, mixed>  $params
     */
    private function userFilterFailed(array $params, DiscoverFilters $filters): bool
    {
        return $this->stringOrNull($params['user'] ?? null) !== null
            && $filters->userId === null;
    }

    /**
     * Resolve csv of muscle names (case-insensitive) to ids, and
     * compute any user-visible warnings for dropped names or
     * inapplicable-type scoping.
     *
     * @param  list<string>  $activeTypes
     * @return array{0: list<int>, 1: list<string>}
     */
    private function resolveMuscleIds(mixed $raw, array $activeTypes): array
    {
        $warnings = [];
        if (!is_string($raw) || trim($raw) === '') {
            return [[], $warnings];
        }

        $requested = array_values(array_filter(
            array_map(fn ($n) => trim(strtolower((string) $n)), explode(',', $raw)),
            fn ($n) => $n !== '',
        ));

        if ($requested === []) {
            return [[], $warnings];
        }

        // Group names resolve to the union of their atomic muscles' IDs —
        // so `?exercise_muscles=chest` (a group) matches any exercise
        // that targets any muscle in the Chest group. Atomic muscle
        // names continue to match a single muscle exactly.
        // Reaudit Features 01–09 / M4: compare against the `name_lower`
        // generated column + its index on both tables, rather than
        // LOWER(name) which forces a full-table scan on each call.
        $groupRows = MuscleGroup::query()
            ->whereIn('name_lower', $requested)
            ->with('muscles:id,muscle_group_id')
            ->get(['id', 'name']);
        $matchedGroupNames = $groupRows->map(fn ($g) => strtolower($g->name))->all();
        $groupMuscleIds = $groupRows->flatMap(fn ($g) => $g->muscles->pluck('id'))->all();

        // For any requested name not already matched as a group, try
        // matching it as an atomic muscle name.
        $remaining = array_values(array_diff($requested, $matchedGroupNames));
        $muscleRows = $remaining === []
            ? collect()
            : Muscle::query()
                ->whereIn('name_lower', $remaining)
                ->get(['id', 'name']);
        $matchedMuscleNames = $muscleRows->map(fn ($m) => strtolower($m->name))->all();
        $atomicMuscleIds = $muscleRows->map(fn ($m) => (int) $m->id)->all();

        $resolved = array_values(array_unique(array_map('intval', array_merge($groupMuscleIds, $atomicMuscleIds))));

        $resolvedNames = array_values(array_unique(array_merge($matchedGroupNames, $matchedMuscleNames)));

        if (count($resolvedNames) !== count(array_unique($requested))) {
            $warnings[] = 'Some muscle names were not recognised';
        }

        if (!in_array('exercise', $activeTypes, true) && $resolved !== []) {
            $warnings[] = 'Filter `exercise_muscles` was ignored: type `exercise` not included';
            // Drop the filter entirely when the type isn't included.
            return [[], $warnings];
        }

        $nonExerciseTypes = array_values(array_diff($activeTypes, ['exercise']));
        if ($resolved !== [] && $nonExerciseTypes !== []) {
            $warnings[] = 'Filter `exercise_muscles` was ignored for types: ' . implode(', ', $nonExerciseTypes);
        }

        return [$resolved, $warnings];
    }

    /**
     * @param  list<string>  $activeTypes
     * @return array{0: list<int>, 1: list<string>}
     */
    private function resolveCategoryIds(mixed $raw, array $activeTypes): array
    {
        $warnings = [];
        if (!is_string($raw) || trim($raw) === '') {
            return [[], $warnings];
        }

        $requested = array_values(array_filter(
            array_map(fn ($n) => trim(strtolower((string) $n)), explode(',', $raw)),
            fn ($n) => $n !== '',
        ));

        if ($requested === []) {
            return [[], $warnings];
        }

        $rows = Category::query()
            ->whereIn(DB::raw('LOWER(name)'), $requested)
            ->get(['id']);

        $resolved = $rows->map(fn ($c) => (int) $c->id)->all();

        if (count($resolved) !== count(array_unique($requested))) {
            $warnings[] = 'Some category names were not recognised';
        }

        if (!in_array('exercise', $activeTypes, true) && $resolved !== []) {
            $warnings[] = 'Filter `exercise_categories` was ignored: type `exercise` not included';
            return [[], $warnings];
        }

        $nonExerciseTypes = array_values(array_diff($activeTypes, ['exercise']));
        if ($resolved !== [] && $nonExerciseTypes !== []) {
            $warnings[] = 'Filter `exercise_categories` was ignored for types: ' . implode(', ', $nonExerciseTypes);
        }

        return [$resolved, $warnings];
    }

    /**
     * Batch-load the latest tip commit for every bundle/workout/program
     * in the page and set it as the `latestTipCommit` relation. One
     * query per type (no per-row N+1).
     *
     * @param  list<array{type: string, row: Model}>  $rows
     */
    private function hydrateTipCommits(array $rows): void
    {
        $byType = [
            'bundle' => [],
            'workout' => [],
            'program' => [],
        ];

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
     * Serialize each row through its type-appropriate Resource class
     * and wrap it in the discriminated-union envelope.
     *
     * Uses `resolve()` instead of `toArray()` because `toArray()`
     * leaves `$this->when(...)` placeholders in the output; `resolve`
     * runs the MissingValue filter that strips them. This matters for
     * `is_starred` (omitted when unauthenticated) and
     * `latest_commit` (omitted when not loaded).
     *
     * @param  list<array{type: string, row: Model}>  $rows
     * @return list<array{type: string, data: array}>
     */
    private function serializeItems(array $rows, Request $request): array
    {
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
}
