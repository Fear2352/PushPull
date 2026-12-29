<?php

namespace App\Http\Controllers;

use App\Http\Requests\UpdateExerciseMusclesRequest;
use App\Http\Resources\ExerciseMuscleResource;
use App\Models\Exercise;
use App\Models\ExerciseMuscle;
use App\Models\User;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Resources\Json\AnonymousResourceCollection;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Gate;

class ExerciseMuscleController extends Controller
{
    public function index(User $user, Exercise $exercise): AnonymousResourceCollection
    {
        $exercise->load('visibilityType');

        // Private exercises return 404 to non-creators.
        if (! Gate::allows('view', $exercise)) {
            abort(404);
        }

        $exercise->load(['exerciseMuscles.muscle.muscleGroup', 'exerciseMuscles.category']);

        return ExerciseMuscleResource::collection($exercise->exerciseMuscles);
    }

    /**
     * Replace all muscle targets for an exercise.
     */
    public function update(UpdateExerciseMusclesRequest $request, User $user, Exercise $exercise): AnonymousResourceCollection|JsonResponse
    {
        $exercise->load('visibilityType');

        // Private exercises return 404 to non-creators.
        if (! Gate::allows('view', $exercise)) {
            abort(404);
        }

        Gate::authorize('update', $exercise);

        $validated = $request->validated();

        DB::transaction(function () use ($exercise, $validated) {
            $exercise->exerciseMuscles()->delete();

            $muscleMappings = array_map(fn ($m) => [
                'exercise_id' => $exercise->id,
                'muscle_id' => $m['muscle_id'],
                'category_id' => $m['category_id'],
                'created_at' => now(),
                'updated_at' => now(),
            ], $validated['muscles']);

            ExerciseMuscle::insert($muscleMappings);
        });

        $exercise->load(['exerciseMuscles.muscle.muscleGroup', 'exerciseMuscles.category']);

        return ExerciseMuscleResource::collection($exercise->exerciseMuscles);
    }
}
