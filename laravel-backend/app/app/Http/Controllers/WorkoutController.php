<?php

namespace App\Http\Controllers;

use App\Http\Requests\ForkWorkoutRequest;
use App\Http\Requests\StoreWorkoutRequest;
use App\Http\Requests\UpdateWorkoutMetadataRequest;
use App\Http\Requests\UpdateWorkoutRequest;
use App\Http\Resources\WorkoutResource;
use App\Models\User;
use App\Models\Workout;
use App\Services\Commit\WorkoutCommitService;
use App\Services\ForkService;
use App\Services\StarService;
use Illuminate\Http\JsonResponse;
use Illuminate\Support\Facades\Auth;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Gate;

class WorkoutController extends Controller
{
    public function __construct(
        private readonly ForkService $forkService,
        private readonly StarService $starService,
        private readonly WorkoutCommitService $commitService,
    ) {}

    /**
     * Create a new workout owned by {user} with its initial commit.
     * {user} must be the authenticated user.
     */
    public function store(StoreWorkoutRequest $request, User $user): JsonResponse
    {
        if ($user->id !== (int) Auth::id()) {
            abort(403);
        }

        $validated = $request->validated();

        $workout = DB::transaction(function () use ($validated, $request) {
            $workout = Workout::create([
                'name' => $validated['name'],
                'slug' => $request->resolvedSlug,
                'description' => $validated['description'] ?? null,
                'created_by' => Auth::id(),
                'visibility_type_id' => $validated['visibility_type_id'],
                'is_forked' => false,
                'is_library' => $validated['is_library'] ?? true,
            ]);

            $blocks = $validated['blocks'] ?? [];
            $commit = $this->commitService->createCommit(
                $workout,
                Auth::id(),
                $validated['commit_name'],
                $validated['commit_message'] ?? '',
                null,
                $blocks,
            );

            $workout->load(['creator', 'visibilityType']);
            $workout->loadCount('stars');
            $workout->setRelation('latestTipCommit', $commit);

            return $workout;
        });

        return (new WorkoutResource($workout))
            ->response()
            ->setStatusCode(201);
    }

    /**
     * Get workout metadata + latest tip commit.
     */
    public function show(User $user, Workout $workout): WorkoutResource|JsonResponse
    {
        $workout->load(['creator', 'visibilityType', 'forkedOrigin.creator']);
        $workout->loadCount('stars');

        if (!Gate::allows('view', $workout)) {
            abort(404);
        }

        $latestTip = $workout->tipCommits()
            ->with(WorkoutCommitService::commitEagerLoads())
            ->latest()
            ->first();

        $workout->setRelation('latestTipCommit', $latestTip);

        return new WorkoutResource($workout);
    }

    /**
     * Update workout description. Owner only.
     */
    public function update(UpdateWorkoutRequest $request, User $user, Workout $workout): WorkoutResource|JsonResponse
    {
        $workout->load('visibilityType');

        if (!Gate::allows('view', $workout)) {
            abort(404);
        }

        Gate::authorize('update', $workout);

        $workout->update($request->validated());
        $workout->load(['creator', 'visibilityType']);
        $workout->loadCount('stars');

        return new WorkoutResource($workout);
    }

    /**
     * Update workout metadata (name, visibility, is_library). Owner only.
     *
     * Slug regeneration on rename is handled by the HasSlug trait's
     * `updating` hook. See ExerciseController::updateMetadata for the
     * full explanation.
     */
    public function updateMetadata(UpdateWorkoutMetadataRequest $request, User $user, Workout $workout): WorkoutResource|JsonResponse
    {
        $workout->load('visibilityType');

        if (!Gate::allows('view', $workout)) {
            abort(404);
        }

        Gate::authorize('updateMetadata', $workout);

        $workout->update($request->validated());
        $workout->load(['creator', 'visibilityType']);
        $workout->loadCount('stars');

        return new WorkoutResource($workout);
    }

    /**
     * Soft-delete workout. Owner only. Blocked if pinned in a program.
     */
    public function destroy(User $user, Workout $workout): \Illuminate\Http\Response|JsonResponse
    {
        $workout->load('visibilityType');

        if (!Gate::allows('view', $workout)) {
            abort(404);
        }

        Gate::authorize('delete', $workout);

        if ($workout->isPinnedInProgram()) {
            return response()->json([
                'message' => 'Cannot delete a workout that is referenced by a program. Remove it from the program first.',
            ], 409);
        }

        $this->starService->deleteAllForAsset($workout);

        $workout->delete();

        return response()->noContent();
    }

    /**
     * Fork a public/unlisted workout.
     */
    public function fork(ForkWorkoutRequest $request, User $user, Workout $workout): JsonResponse
    {
        $workout->load('visibilityType');

        if (!Gate::allows('view', $workout)) {
            abort(404);
        }

        Gate::authorize('fork', $workout);

        $fork = $this->forkService->forkWorkout(
            $workout,
            (int) Auth::id(),
            explicit: true,
            name: $request->resolvedName !== '' ? $request->resolvedName : null,
        );

        return (new WorkoutResource($fork))
            ->response()
            ->setStatusCode(201);
    }

    /**
     * Star a workout. Idempotent.
     */
    public function star(User $user, Workout $workout): JsonResponse
    {
        $workout->load('visibilityType');

        if (!Gate::allows('view', $workout)) {
            abort(404);
        }

        $this->starService->star($workout, Auth::id());

        return response()->json(['message' => 'Workout starred.'], 200);
    }

    /**
     * Unstar a workout. Idempotent.
     */
    public function unstar(User $user, Workout $workout): JsonResponse
    {
        $workout->load('visibilityType');

        if (!Gate::allows('view', $workout)) {
            abort(404);
        }

        $this->starService->unstar($workout, Auth::id());

        return response()->json(['message' => 'Workout unstarred.'], 200);
    }
}
