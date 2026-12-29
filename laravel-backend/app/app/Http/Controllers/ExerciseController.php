<?php

namespace App\Http\Controllers;

use App\Http\Requests\ForkExerciseRequest;
use App\Http\Requests\StoreExerciseRequest;
use App\Http\Requests\UpdateExerciseMetadataRequest;
use App\Http\Requests\UpdateExerciseRequest;
use App\Http\Resources\ExerciseResource;
use App\Models\Exercise;
use App\Models\ExerciseMuscle;
use App\Models\User;
use App\Services\ForkService;
use App\Services\StarService;
use Illuminate\Http\JsonResponse;
use Illuminate\Support\Facades\Auth;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Gate;

class ExerciseController extends Controller
{
    public function __construct(
        private readonly ForkService $forkService,
        private readonly StarService $starService,
    ) {}

    /**
     * Create an exercise owned by {user}. {user} must be the
     * authenticated user — creating on someone else's behalf returns
     * a 403. The resolved slug comes from the FormRequest's
     * `resolvedSlug` property (set in passedValidation after the
     * four-check repo name validation).
     */
    public function store(StoreExerciseRequest $request, User $user): JsonResponse
    {
        if ($user->id !== (int) Auth::id()) {
            abort(403);
        }

        $validated = $request->validated();

        // The StoreExerciseRequest's passedValidation already resolved
        // + validated the slug. We pass it explicitly to Exercise::create
        // so the HasSlug trait's `creating` safety-net guard doesn't
        // re-run Slugger::slug on a potentially different `name` value
        // (the trait's guard is a last line of defence for seeders, not
        // the primary path).
        $exercise = DB::transaction(function () use ($validated, $request) {
            $exercise = Exercise::create([
                'name' => $validated['name'],
                'slug' => $request->resolvedSlug,
                'description' => $validated['description'] ?? null,
                'created_by' => Auth::id(),
                'visibility_type_id' => $validated['visibility_type_id'],
                'is_forked' => false,
                'is_library' => $validated['is_library'] ?? true,
            ]);

            if (! empty($validated['muscles'])) {
                $muscleMappings = array_map(fn ($m) => [
                    'exercise_id' => $exercise->id,
                    'muscle_id' => $m['muscle_id'],
                    'category_id' => $m['category_id'],
                    'created_at' => now(),
                    'updated_at' => now(),
                ], $validated['muscles']);

                ExerciseMuscle::insert($muscleMappings);
            }

            $exercise->load(['creator', 'visibilityType', 'exerciseMuscles.muscle.muscleGroup', 'exerciseMuscles.category']);

            return $exercise;
        });

        return (new ExerciseResource($exercise))
            ->response()
            ->setStatusCode(201);
    }

    public function show(User $user, Exercise $exercise): ExerciseResource|JsonResponse
    {
        $exercise->load([
            'creator',
            'visibilityType',
            'exerciseMuscles.muscle.muscleGroup',
            'exerciseMuscles.category',
            // FR2 (frontend repo slug rework): eager-load the origin and
            // its creator so ExerciseResource can embed the
            // `forked_origin: {slug, name, creator: {username}}` tuple
            // and the ForkBadge can link back to the origin's slug URL
            // without a second API round-trip.
            'forkedOrigin.creator',
        ]);
        $exercise->loadCount('stars');

        // Private exercises return 404 to non-creators.
        if (! Gate::allows('view', $exercise)) {
            abort(404);
        }

        return new ExerciseResource($exercise);
    }

    /**
     * Update description only. Creator-only — update() and
     * updateMetadata() collapse to the same check; the split exists
     * for contract uniformity with the other three repo types.
     */
    public function update(UpdateExerciseRequest $request, User $user, Exercise $exercise): ExerciseResource|JsonResponse
    {
        if (! Gate::allows('view', $exercise)) {
            abort(404);
        }

        Gate::authorize('update', $exercise);

        $exercise->update($request->validated());
        $exercise->load(['creator', 'visibilityType', 'exerciseMuscles.muscle.muscleGroup', 'exerciseMuscles.category']);
        $exercise->loadCount('stars');

        return new ExerciseResource($exercise);
    }

    /**
     * Update metadata (name, visibility, is_library). Creator only.
     *
     * Slug regeneration on rename is handled by the HasSlug trait's
     * `updating` hook — it detects the `name` change, computes the
     * new slug, writes the old slug to `repo_slug_history`, and
     * updates the slug column. The FormRequest's passedValidation
     * has already validated the rename (reserved, collision, empty)
     * so the trait just executes its deterministic rewrite.
     */
    public function updateMetadata(UpdateExerciseMetadataRequest $request, User $user, Exercise $exercise): ExerciseResource|JsonResponse
    {
        if (! Gate::allows('view', $exercise)) {
            abort(404);
        }

        Gate::authorize('updateMetadata', $exercise);

        $exercise->update($request->validated());
        $exercise->load(['creator', 'visibilityType', 'exerciseMuscles.muscle.muscleGroup', 'exerciseMuscles.category']);
        $exercise->loadCount('stars');

        return new ExerciseResource($exercise);
    }

    public function destroy(User $user, Exercise $exercise): \Illuminate\Http\Response|JsonResponse
    {
        // Private exercises return 404 to non-creators.
        if (! Gate::allows('view', $exercise)) {
            abort(404);
        }

        Gate::authorize('delete', $exercise);

        // App-level cascade: delete star records for this exercise.
        $this->starService->deleteAllForAsset($exercise);

        $exercise->delete();

        return response()->noContent();
    }

    public function fork(ForkExerciseRequest $request, User $user, Exercise $exercise): JsonResponse
    {
        $exercise->load(['visibilityType', 'exerciseMuscles']);

        // Private exercises return 404 to non-creators.
        if (! Gate::allows('view', $exercise)) {
            abort(404);
        }

        Gate::authorize('fork', $exercise);

        $fork = $this->forkService->forkExercise(
            $exercise,
            (int) Auth::id(),
            explicit: true,
            name: $request->resolvedName !== '' ? $request->resolvedName : null,
        );

        return (new ExerciseResource($fork))
            ->response()
            ->setStatusCode(201);
    }

    public function star(User $user, Exercise $exercise): JsonResponse
    {
        $exercise->load('visibilityType');

        if (! Gate::allows('view', $exercise)) {
            abort(404);
        }

        $this->starService->star($exercise, Auth::id());

        return response()->json(['message' => 'Exercise starred.'], 200);
    }

    public function unstar(User $user, Exercise $exercise): JsonResponse
    {
        $exercise->load('visibilityType');

        if (! Gate::allows('view', $exercise)) {
            abort(404);
        }

        $this->starService->unstar($exercise, Auth::id());

        return response()->json(['message' => 'Exercise unstarred.'], 200);
    }
}
