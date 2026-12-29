<?php

namespace App\Http\Controllers;

use App\Http\Requests\StoreWorkoutExerciseLogRequest;
use App\Http\Requests\UpdateWorkoutExerciseLogRequest;
use App\Http\Resources\WorkoutExerciseLogResource;
use App\Models\WorkoutExerciseLog;
use App\Models\WorkoutLog;
use Illuminate\Http\JsonResponse;
use Illuminate\Support\Facades\Auth;
use Illuminate\Support\Facades\Gate;

class WorkoutExerciseLogController extends Controller
{
    private const EXERCISE_LOG_EAGER_LOADS = [
        'exercise.creator',
        'exercise.exerciseMuscles.muscle.muscleGroup',
        'exercise.exerciseMuscles.category',
    ];

    /**
     * Resolve the per-user `user_log_index` from the URL to the underlying
     * WorkoutLog scoped to the auth user. Misses 404 — same contract as
     * WorkoutLogController::resolveLog (Phase B, log_user_index.md).
     */
    private function resolveLog(int $logIndex): WorkoutLog
    {
        return WorkoutLog::where('user_id', Auth::id())
            ->where('user_log_index', $logIndex)
            ->firstOrFail();
    }

    /**
     * Add exercise log entries to a workout log.
     */
    public function store(StoreWorkoutExerciseLogRequest $request, int $logIndex): JsonResponse
    {
        $log = $this->resolveLog($logIndex);

        if (!Gate::allows('update', $log)) {
            abort(404);
        }

        $validated = $request->validated();

        $created = [];
        foreach ($validated['exercises'] as $exerciseData) {
            $created[] = WorkoutExerciseLog::create([
                'workout_log_id' => $log->id,
                'workout_block_exercise_uuid' => $exerciseData['workout_block_exercise_uuid'] ?? null,
                'exercise_id' => $exerciseData['exercise_id'],
                'order_index' => $exerciseData['order_index'],
                'set_index' => $exerciseData['set_index'],
                'reps' => $exerciseData['reps'],
                'weight' => $exerciseData['weight'],
                'rir' => $exerciseData['rir'] ?? null,
            ]);
        }

        // Eager-load relationships for the response.
        $ids = array_map(fn ($el) => $el->id, $created);
        $exerciseLogs = WorkoutExerciseLog::whereIn('id', $ids)
            ->with(self::EXERCISE_LOG_EAGER_LOADS)
            ->get()
            ->sortBy(['order_index', 'set_index'])
            ->values();

        return WorkoutExerciseLogResource::collection($exerciseLogs)
            ->response()
            ->setStatusCode(201);
    }

    /**
     * Update a single exercise log entry.
     */
    public function update(
        UpdateWorkoutExerciseLogRequest $request,
        int $logIndex,
        WorkoutExerciseLog $exerciseLog,
    ): WorkoutExerciseLogResource|JsonResponse {
        $log = $this->resolveLog($logIndex);

        // Verify exerciseLog belongs to the log.
        if ($exerciseLog->workout_log_id !== $log->id) {
            abort(404);
        }

        if (!Gate::allows('update', $log)) {
            abort(404);
        }

        $exerciseLog->update($request->validated());
        $exerciseLog->load(self::EXERCISE_LOG_EAGER_LOADS);

        return new WorkoutExerciseLogResource($exerciseLog);
    }

    /**
     * Delete a single exercise log entry.
     */
    public function destroy(int $logIndex, WorkoutExerciseLog $exerciseLog): \Illuminate\Http\Response|JsonResponse
    {
        $log = $this->resolveLog($logIndex);

        // Verify exerciseLog belongs to the log.
        if ($exerciseLog->workout_log_id !== $log->id) {
            abort(404);
        }

        if (!Gate::allows('update', $log)) {
            abort(404);
        }

        $exerciseLog->delete();

        return response()->noContent();
    }
}
