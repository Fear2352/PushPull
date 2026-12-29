<?php

namespace App\Http\Requests;

use Illuminate\Foundation\Http\FormRequest;

/**
 * Log a workout session.
 *
 * Ownership note (Phase H.4.1): `workout_commit_id` and the per-log
 * `exercise_id` fields only validate existence, NOT ownership.
 * Cross-owner refs are legal input — `WorkoutLogController::store`
 * runs an auto-fork pre-flight inside the create transaction:
 * cross-owner workouts recursive-fork via
 * `AutoForkService::findOrCreateImplicitForkedWorkout` and remap to
 * the fork's tip commit; cross-owner log exercise IDs remap via
 * `AutoForkService::buildExerciseForkMap`. The stored log always
 * references the caller's own assets.
 */
class StoreWorkoutLogRequest extends FormRequest
{
    public function authorize(): bool
    {
        return true;
    }

    public function rules(): array
    {
        return [
            'workout_commit_id' => ['nullable', 'integer', 'exists:workout_commits,id'],
            'user_active_program_id' => ['nullable', 'integer', 'exists:user_active_programs,id'],
            'performed_at' => ['required', 'date'],
            'notes' => ['nullable', 'string', 'max:5000'],
            'rpe' => ['nullable', 'integer', 'min:1', 'max:10'],

            'exercises' => ['sometimes', 'array'],
            'exercises.*.workout_block_exercise_uuid' => ['nullable', 'uuid'],
            'exercises.*.exercise_id' => ['required_with:exercises', 'integer', 'exists:exercises,id'],
            'exercises.*.order_index' => ['required_with:exercises', 'integer', 'min:0'],
            'exercises.*.set_index' => ['required_with:exercises', 'integer', 'min:0'],
            'exercises.*.reps' => ['required_with:exercises', 'integer', 'min:0'],
            'exercises.*.weight' => ['required_with:exercises', 'numeric', 'min:0'],
            'exercises.*.rir' => ['nullable', 'integer', 'min:0'],
        ];
    }

    public function messages(): array
    {
        return [
            'rpe.min' => 'RPE must be between 1 and 10.',
            'rpe.max' => 'RPE must be between 1 and 10.',
        ];
    }
}
