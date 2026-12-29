<?php

namespace App\Http\Controllers;

use App\Http\Requests\MergeResolveWorkoutRequest;
use App\Http\Requests\MergeWorkoutRequest;
use App\Http\Requests\SquashWorkoutRequest;
use App\Http\Requests\StoreWorkoutCommitRequest;
use App\Http\Resources\WorkoutBlockExerciseResource;
use App\Http\Resources\WorkoutBlockResource;
use App\Http\Resources\WorkoutCommitResource;
use App\Models\User;
use App\Models\Workout;
use App\Models\WorkoutCommit;
use App\Services\Commit\WorkoutCommitService;
use App\Services\Merge\WorkoutMergeService;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Resources\Json\AnonymousResourceCollection;
use Illuminate\Support\Facades\Auth;
use Illuminate\Support\Facades\Gate;

class WorkoutCommitController extends Controller
{
    public function __construct(
        private readonly WorkoutCommitService $commitService,
        private readonly WorkoutMergeService $mergeService,
    ) {}

    /**
     * List commits for a workout (DAG order, newest first).
     */
    public function index(User $user, Workout $workout): AnonymousResourceCollection
    {
        $workout->load('visibilityType');

        if (!Gate::allows('view', $workout)) {
            abort(404);
        }

        $commits = $workout->commits()
            ->with('creator')
            ->orderBy('created_at', 'desc')
            ->paginate(
                perPage: min(request()->integer('per_page', 20), 100),
            );

        return WorkoutCommitResource::collection($commits);
    }

    /**
     * Create a new commit on a workout.
     */
    public function store(StoreWorkoutCommitRequest $request, User $user, Workout $workout): JsonResponse
    {
        $workout->load('visibilityType');

        if (!Gate::allows('view', $workout)) {
            abort(404);
        }

        Gate::authorize('createCommit', $workout);

        $validated = $request->validated();

        $commit = $this->commitService->createCommit(
            $workout,
            Auth::id(),
            $validated['name'],
            $validated['message'] ?? '',
            $validated['parent_commit_id'],
            $validated['blocks'],
        );

        return (new WorkoutCommitResource($commit))
            ->response()
            ->setStatusCode(201);
    }

    /**
     * Get a specific commit with full block/exercise tree.
     */
    public function show(User $user, Workout $workout, WorkoutCommit $commit): WorkoutCommitResource|JsonResponse
    {
        $workout->load('visibilityType');

        if (!Gate::allows('view', $workout)) {
            abort(404);
        }

        if ($commit->workout_id !== $workout->id) {
            abort(404);
        }

        $commit->load(WorkoutCommitService::commitEagerLoads());

        // MT-190: attach the route-bound parent workout (with its creator)
        // so WorkoutCommitResource can emit `workout_name`, `workout_slug`,
        // and `workout_creator`. setRelation avoids the extra DB round-trip
        // a second `$commit->load('workout')` would incur.
        $workout->loadMissing('creator');
        $commit->setRelation('workout', $workout);

        return new WorkoutCommitResource($commit);
    }

    /**
     * Diff two commits. Returns added, removed, modified blocks and exercises by UUID.
     */
    public function diff(User $user, Workout $workout, WorkoutCommit $commit, WorkoutCommit $target): JsonResponse
    {
        $workout->load('visibilityType');

        if (!Gate::allows('view', $workout)) {
            abort(404);
        }

        if ($commit->workout_id !== $workout->id || $target->workout_id !== $workout->id) {
            abort(404);
        }

        $treeRelations = WorkoutCommitService::blockTreeEagerLoads();
        $commit->load($treeRelations);
        $target->load($treeRelations);

        // Flatten both commits to UUID-keyed maps.
        $sourceBlocks = $this->flattenBlocks($commit);
        $targetBlocks = $this->flattenBlocks($target);

        // Diff blocks.
        $blockDiff = $this->computeDiff($sourceBlocks['blocks'], $targetBlocks['blocks']);
        $exerciseDiff = $this->computeDiff($sourceBlocks['exercises'], $targetBlocks['exercises']);

        return response()->json([
            'data' => [
                'source_commit_id' => $commit->id,
                'target_commit_id' => $target->id,
                'blocks' => $blockDiff,
                'exercises' => $exerciseDiff,
            ],
        ]);
    }

    /**
     * Merge two commits.
     */
    public function merge(MergeWorkoutRequest $request, User $user, Workout $workout): JsonResponse
    {
        $workout->load('visibilityType');

        if (!Gate::allows('view', $workout)) {
            abort(404);
        }

        Gate::authorize('createCommit', $workout);

        $validated = $request->validated();

        [$commit, $wasFastForward] = $this->mergeService->merge(
            $workout,
            $validated['target_commit_id'],
            $validated['source_commit_id'],
            Auth::id(),
            squash: $validated['squash'] ?? false,
        );

        return (new WorkoutCommitResource($commit))
            ->response()
            ->setStatusCode($wasFastForward ? 200 : 201);
    }

    /**
     * Submit resolved conflicts and create the merge commit.
     */
    public function mergeResolve(MergeResolveWorkoutRequest $request, User $user, Workout $workout): JsonResponse
    {
        $workout->load('visibilityType');

        if (!Gate::allows('view', $workout)) {
            abort(404);
        }

        Gate::authorize('createCommit', $workout);

        $validated = $request->validated();

        $commit = $this->mergeService->mergeResolve(
            $workout,
            $validated['target_commit_id'],
            $validated['source_commit_id'],
            Auth::id(),
            $validated['blocks'],
        );

        return (new WorkoutCommitResource($commit))
            ->response()
            ->setStatusCode(201);
    }

    /**
     * Squash a range of commits. Owner only.
     */
    public function squash(SquashWorkoutRequest $request, User $user, Workout $workout): WorkoutCommitResource|JsonResponse
    {
        $workout->load('visibilityType');

        if (!Gate::allows('view', $workout)) {
            abort(404);
        }

        Gate::authorize('delete', $workout);

        $validated = $request->validated();

        $commit = $this->mergeService->squash(
            $workout,
            $validated['from_commit_id'],
            $validated['to_commit_id'],
        );

        return new WorkoutCommitResource($commit);
    }

    /**
     * Flatten a commit's blocks and exercises into UUID-keyed maps for diffing.
     */
    private function flattenBlocks(WorkoutCommit $commit): array
    {
        $blocks = [];
        $exercises = [];

        $this->flattenBlocksRecursive(
            $commit->blocks->whereNull('parent_block_id'),
            null,
            $blocks,
            $exercises,
        );

        return ['blocks' => $blocks, 'exercises' => $exercises];
    }

    private function flattenBlocksRecursive($blockCollection, ?string $parentBlockUuid, array &$blocks, array &$exercises): void
    {
        foreach ($blockCollection as $block) {
            $blocks[$block->uuid] = [
                'block_type_id' => $block->block_type_id,
                'parent_block_uuid' => $parentBlockUuid,
                'order_index' => $block->order_index,
                'sets' => $block->sets,
                'rest_after_round_seconds' => $block->rest_after_round_seconds,
            ];

            foreach ($block->exercises as $exercise) {
                $exercises[$exercise->uuid] = [
                    'exercise_id' => $exercise->exercise_id,
                    'parent_block_uuid' => $block->uuid,
                    'order_index' => $exercise->order_index,
                    'target_rep_range_min' => $exercise->target_rep_range_min,
                    'target_rep_range_max' => $exercise->target_rep_range_max,
                ];
            }

            if ($block->relationLoaded('childBlocks')) {
                $this->flattenBlocksRecursive($block->childBlocks, $block->uuid, $blocks, $exercises);
            }
        }
    }

    /**
     * Compute diff between two UUID-keyed maps.
     */
    private function computeDiff(array $sourceMap, array $targetMap): array
    {
        $added = [];
        $removed = [];
        $modified = [];
        $unchanged = [];

        foreach ($sourceMap as $uuid => $sourceVal) {
            if (!isset($targetMap[$uuid])) {
                $removed[] = array_merge(['uuid' => $uuid], $sourceVal);
            }
        }

        foreach ($targetMap as $uuid => $targetVal) {
            if (!isset($sourceMap[$uuid])) {
                $added[] = array_merge(['uuid' => $uuid], $targetVal);
            } elseif ($sourceMap[$uuid] !== $targetVal) {
                $modified[] = [
                    'uuid' => $uuid,
                    'from' => $sourceMap[$uuid],
                    'to' => $targetVal,
                ];
            } else {
                $unchanged[] = array_merge(['uuid' => $uuid], $targetVal);
            }
        }

        return [
            'added' => $added,
            'removed' => $removed,
            'modified' => $modified,
            'unchanged' => $unchanged,
        ];
    }
}
