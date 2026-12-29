<?php

namespace App\Http\Controllers;

use App\Http\Requests\ForkExerciseBundleRequest;
use App\Http\Requests\StoreExerciseBundleRequest;
use App\Http\Requests\UpdateExerciseBundleMetadataRequest;
use App\Http\Requests\UpdateExerciseBundleRequest;
use App\Http\Resources\ExerciseBundleExerciseResource;
use App\Http\Resources\ExerciseBundleResource;
use App\Models\ExerciseBundle;
use App\Models\ExerciseBundleCommit;
use App\Models\User;
use App\Services\Commit\ExerciseBundleCommitService;
use App\Services\ForkService;
use App\Services\StarService;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Resources\Json\AnonymousResourceCollection;
use Illuminate\Support\Facades\Auth;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Gate;

class ExerciseBundleController extends Controller
{
    public function __construct(
        private readonly ForkService $forkService,
        private readonly StarService $starService,
        private readonly ExerciseBundleCommitService $commitService,
    ) {}

    /**
     * Create a new exercise bundle owned by {user} with its initial
     * commit. {user} must be the authenticated user.
     */
    public function store(StoreExerciseBundleRequest $request, User $user): JsonResponse
    {
        if ($user->id !== (int) Auth::id()) {
            abort(403);
        }

        $validated = $request->validated();

        $bundle = DB::transaction(function () use ($validated, $request) {
            $bundle = ExerciseBundle::create([
                'name' => $validated['name'],
                'slug' => $request->resolvedSlug,
                'description' => $validated['description'] ?? null,
                'created_by' => Auth::id(),
                'visibility_type_id' => $validated['visibility_type_id'],
                'is_forked' => false,
                'is_library' => $validated['is_library'] ?? true,
            ]);

            // Create initial commit (root — no parent).
            $exercises = $validated['exercises'] ?? [];
            $commit = $this->commitService->createCommit(
                $bundle,
                Auth::id(),
                $validated['commit_name'],
                $validated['commit_message'] ?? '',
                null,
                $exercises,
            );

            $bundle->load(['creator', 'visibilityType']);
            $bundle->loadCount('stars');
            $bundle->setRelation('latestTipCommit', $commit);

            return $bundle;
        });

        return (new ExerciseBundleResource($bundle))
            ->response()
            ->setStatusCode(201);
    }

    /**
     * Get bundle metadata + latest tip commit.
     */
    public function show(User $user, ExerciseBundle $bundle): ExerciseBundleResource|JsonResponse
    {
        $bundle->load(['creator', 'visibilityType', 'forkedOrigin.creator']);
        $bundle->loadCount('stars');

        if (! Gate::allows('view', $bundle)) {
            abort(404);
        }

        // Load latest tip commit with full exercise details.
        $latestTip = $bundle->tipCommits()
            ->with([
                'exercises.exercise.creator',
                'exercises.exercise.visibilityType',
                'exercises.exercise.exerciseMuscles.muscle.muscleGroup',
                'exercises.exercise.exerciseMuscles.category',
                'creator',
            ])
            ->latest()
            ->first();

        $bundle->setRelation('latestTipCommit', $latestTip);

        return new ExerciseBundleResource($bundle);
    }

    /**
     * Update bundle description. Owner only.
     */
    public function update(UpdateExerciseBundleRequest $request, User $user, ExerciseBundle $bundle): ExerciseBundleResource|JsonResponse
    {
        $bundle->load('visibilityType');

        if (! Gate::allows('view', $bundle)) {
            abort(404);
        }

        Gate::authorize('update', $bundle);

        $bundle->update($request->validated());
        $bundle->load(['creator', 'visibilityType']);
        $bundle->loadCount('stars');

        return new ExerciseBundleResource($bundle);
    }

    /**
     * Update bundle metadata (name, visibility, is_library). Owner only.
     *
     * Slug regeneration on rename is handled by the HasSlug trait's
     * `updating` hook. See ExerciseController::updateMetadata for the
     * full explanation.
     */
    public function updateMetadata(UpdateExerciseBundleMetadataRequest $request, User $user, ExerciseBundle $bundle): ExerciseBundleResource|JsonResponse
    {
        $bundle->load('visibilityType');

        if (! Gate::allows('view', $bundle)) {
            abort(404);
        }

        Gate::authorize('updateMetadata', $bundle);

        $bundle->update($request->validated());
        $bundle->load(['creator', 'visibilityType']);
        $bundle->loadCount('stars');

        return new ExerciseBundleResource($bundle);
    }

    /**
     * Soft-delete bundle. Owner only.
     */
    public function destroy(User $user, ExerciseBundle $bundle): \Illuminate\Http\Response|JsonResponse
    {
        $bundle->load('visibilityType');

        if (! Gate::allows('view', $bundle)) {
            abort(404);
        }

        Gate::authorize('delete', $bundle);

        // App-level cascade: delete stars.
        $this->starService->deleteAllForAsset($bundle);

        $bundle->delete();

        return response()->noContent();
    }

    /**
     * Fork a public/unlisted bundle.
     */
    public function fork(ForkExerciseBundleRequest $request, User $user, ExerciseBundle $bundle): JsonResponse
    {
        $bundle->load('visibilityType');

        if (! Gate::allows('view', $bundle)) {
            abort(404);
        }

        Gate::authorize('fork', $bundle);

        $fork = $this->forkService->forkExerciseBundle(
            $bundle,
            (int) Auth::id(),
            explicit: true,
            name: $request->resolvedName !== '' ? $request->resolvedName : null,
        );

        return (new ExerciseBundleResource($fork))
            ->response()
            ->setStatusCode(201);
    }

    /**
     * Star a bundle. Idempotent.
     */
    public function star(User $user, ExerciseBundle $bundle): JsonResponse
    {
        $bundle->load('visibilityType');

        if (! Gate::allows('view', $bundle)) {
            abort(404);
        }

        $this->starService->star($bundle, Auth::id());

        return response()->json(['message' => 'Exercise bundle starred.'], 200);
    }

    /**
     * Unstar a bundle. Idempotent.
     */
    public function unstar(User $user, ExerciseBundle $bundle): JsonResponse
    {
        $bundle->load('visibilityType');

        if (! Gate::allows('view', $bundle)) {
            abort(404);
        }

        $this->starService->unstar($bundle, Auth::id());

        return response()->json(['message' => 'Exercise bundle unstarred.'], 200);
    }

    /**
     * List exercises in the bundle's latest tip commit.
     * Optional ?commit_id= for a specific version.
     */
    public function exercises(User $user, ExerciseBundle $bundle): AnonymousResourceCollection|JsonResponse
    {
        $bundle->load('visibilityType');

        if (! Gate::allows('view', $bundle)) {
            abort(404);
        }

        $commitId = request()->query('commit_id');

        if ($commitId) {
            $commit = ExerciseBundleCommit::where('exercise_bundle_id', $bundle->id)
                ->where('id', $commitId)
                ->first();

            if (! $commit) {
                abort(404);
            }
        } else {
            $commit = $bundle->tipCommits()->latest()->first();
        }

        if (! $commit) {
            return ExerciseBundleExerciseResource::collection(collect());
        }

        $commit->load([
            'exercises.exercise.creator',
            'exercises.exercise.visibilityType',
            'exercises.exercise.exerciseMuscles.muscle.muscleGroup',
            'exercises.exercise.exerciseMuscles.category',
        ]);

        return ExerciseBundleExerciseResource::collection($commit->exercises);
    }
}
