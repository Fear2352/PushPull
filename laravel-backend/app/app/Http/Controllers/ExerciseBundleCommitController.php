<?php

namespace App\Http\Controllers;

use App\Http\Requests\MergeExerciseBundleRequest;
use App\Http\Requests\MergeResolveExerciseBundleRequest;
use App\Http\Requests\SquashExerciseBundleRequest;
use App\Http\Requests\StoreExerciseBundleCommitRequest;
use App\Http\Resources\ExerciseBundleCommitResource;
use App\Models\ExerciseBundle;
use App\Models\ExerciseBundleCommit;
use App\Models\User;
use App\Services\Commit\ExerciseBundleCommitService;
use App\Services\Merge\ExerciseBundleMergeService;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Resources\Json\AnonymousResourceCollection;
use Illuminate\Support\Facades\Auth;
use Illuminate\Support\Facades\Gate;

class ExerciseBundleCommitController extends Controller
{
    public function __construct(
        private readonly ExerciseBundleCommitService $commitService,
        private readonly ExerciseBundleMergeService $mergeService,
    ) {}

    /**
     * List commits for a bundle (DAG order, newest first).
     */
    public function index(User $user, ExerciseBundle $bundle): AnonymousResourceCollection
    {
        $bundle->load('visibilityType');

        if (! Gate::allows('view', $bundle)) {
            abort(404);
        }

        $commits = $bundle->commits()
            ->with('creator')
            ->orderBy('created_at', 'desc')
            ->paginate(
                perPage: min(request()->integer('per_page', 20), 100),
            );

        return ExerciseBundleCommitResource::collection($commits);
    }

    /**
     * Create a new commit on a bundle. Owner only.
     */
    public function store(StoreExerciseBundleCommitRequest $request, User $user, ExerciseBundle $bundle): JsonResponse
    {
        $bundle->load('visibilityType');

        if (! Gate::allows('view', $bundle)) {
            abort(404);
        }

        Gate::authorize('createCommit', $bundle);

        $validated = $request->validated();

        $commit = $this->commitService->createCommit(
            $bundle,
            Auth::id(),
            $validated['name'],
            $validated['message'] ?? '',
            $validated['parent_commit_id'],
            $validated['exercises'],
        );

        return (new ExerciseBundleCommitResource($commit))
            ->response()
            ->setStatusCode(201);
    }

    /**
     * Get a specific commit with its exercises.
     */
    public function show(User $user, ExerciseBundle $bundle, ExerciseBundleCommit $commit): ExerciseBundleCommitResource|JsonResponse
    {
        $bundle->load('visibilityType');

        if (! Gate::allows('view', $bundle)) {
            abort(404);
        }

        // Ensure commit belongs to this bundle.
        if ($commit->exercise_bundle_id !== $bundle->id) {
            abort(404);
        }

        $commit->load([
            'exercises.exercise.creator',
            'exercises.exercise.visibilityType',
            'exercises.exercise.exerciseMuscles.muscle.muscleGroup',
            'exercises.exercise.exerciseMuscles.category',
            'creator',
        ]);

        return new ExerciseBundleCommitResource($commit);
    }

    /**
     * Diff two commits. Returns added, removed, modified exercises matched by UUID.
     * Route: GET /exercise-bundles/{bundle}/commits/{commit}/diff/{target}
     */
    public function diff(User $user, ExerciseBundle $bundle, ExerciseBundleCommit $commit, ExerciseBundleCommit $target): JsonResponse
    {
        $bundle->load('visibilityType');

        if (! Gate::allows('view', $bundle)) {
            abort(404);
        }

        // Ensure both commits belong to this bundle.
        if ($commit->exercise_bundle_id !== $bundle->id || $target->exercise_bundle_id !== $bundle->id) {
            abort(404);
        }

        // Load exercises with full details.
        $exerciseRelations = [
            'exercises.exercise.creator',
            'exercises.exercise.visibilityType',
            'exercises.exercise.exerciseMuscles.muscle.muscleGroup',
            'exercises.exercise.exerciseMuscles.category',
        ];
        $commit->load($exerciseRelations);
        $target->load($exerciseRelations);

        // Build UUID-keyed maps.
        $sourceMap = $commit->exercises->keyBy('uuid');
        $targetMap = $target->exercises->keyBy('uuid');

        $added = [];
        $removed = [];
        $modified = [];
        $unchanged = [];

        // Items in source but not in target = removed.
        foreach ($sourceMap as $uuid => $sourceExercise) {
            if (! $targetMap->has($uuid)) {
                $removed[] = [
                    'uuid' => $uuid,
                    'exercise_id' => $sourceExercise->exercise_id,
                ];
            }
        }

        // Items in target.
        foreach ($targetMap as $uuid => $targetExercise) {
            if (! $sourceMap->has($uuid)) {
                // Added (in target but not in source).
                $added[] = [
                    'uuid' => $uuid,
                    'exercise_id' => $targetExercise->exercise_id,
                ];
            } elseif ($sourceMap[$uuid]->exercise_id !== $targetExercise->exercise_id) {
                // Modified (same UUID, different exercise).
                $modified[] = [
                    'uuid' => $uuid,
                    'from_exercise_id' => $sourceMap[$uuid]->exercise_id,
                    'to_exercise_id' => $targetExercise->exercise_id,
                ];
            } else {
                // Unchanged.
                $unchanged[] = [
                    'uuid' => $uuid,
                    'exercise_id' => $targetExercise->exercise_id,
                ];
            }
        }

        return response()->json([
            'data' => [
                'source_commit_id' => $commit->id,
                'target_commit_id' => $target->id,
                'added' => $added,
                'removed' => $removed,
                'modified' => $modified,
                'unchanged' => $unchanged,
            ],
        ]);
    }

    /**
     * Merge two commits. Supports fast-forward, three-way merge, and squash merge.
     * Owner only.
     *
     * @throws \App\Exceptions\MergeConflictException on conflicts (409)
     */
    public function merge(MergeExerciseBundleRequest $request, User $user, ExerciseBundle $bundle): JsonResponse
    {
        $bundle->load('visibilityType');

        if (! Gate::allows('view', $bundle)) {
            abort(404);
        }

        Gate::authorize('createCommit', $bundle);

        $validated = $request->validated();

        [$commit, $wasFastForward] = $this->mergeService->merge(
            $bundle,
            $validated['target_commit_id'],
            $validated['source_commit_id'],
            Auth::id(),
            squash: $validated['squash'] ?? false,
        );

        return (new ExerciseBundleCommitResource($commit))
            ->response()
            ->setStatusCode($wasFastForward ? 200 : 201);
    }

    /**
     * Submit resolved conflicts and create the merge commit.
     * Owner only.
     */
    public function mergeResolve(MergeResolveExerciseBundleRequest $request, User $user, ExerciseBundle $bundle): JsonResponse
    {
        $bundle->load('visibilityType');

        if (! Gate::allows('view', $bundle)) {
            abort(404);
        }

        Gate::authorize('createCommit', $bundle);

        $validated = $request->validated();

        $commit = $this->mergeService->mergeResolve(
            $bundle,
            $validated['target_commit_id'],
            $validated['source_commit_id'],
            Auth::id(),
            $validated['exercises'],
        );

        return (new ExerciseBundleCommitResource($commit))
            ->response()
            ->setStatusCode(201);
    }

    /**
     * Squash a range of commits along a linear path.
     * Soft-deletes intermediate commits, repoints parent. Owner only.
     */
    public function squash(SquashExerciseBundleRequest $request, User $user, ExerciseBundle $bundle): ExerciseBundleCommitResource|JsonResponse
    {
        $bundle->load('visibilityType');

        if (! Gate::allows('view', $bundle)) {
            abort(404);
        }

        Gate::authorize('delete', $bundle);

        $validated = $request->validated();

        $commit = $this->mergeService->squash(
            $bundle,
            $validated['from_commit_id'],
            $validated['to_commit_id'],
        );

        return new ExerciseBundleCommitResource($commit);
    }
}
