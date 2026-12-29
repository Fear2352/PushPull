<?php

namespace App\Http\Requests;

use Illuminate\Foundation\Http\FormRequest;

/**
 * Update a workout log's metadata.
 *
 * Ownership note (Phase H.4.1): `workout_commit_id` — the only
 * cross-owner-capable field on this request — auto-forks in
 * `WorkoutLogController::update` before the row is written.
 * Exercise_id fields on the log's `workout_exercise_logs` children
 * are immutable via this endpoint (only log metadata is updateable),
 * so no exercise-level auto-fork runs here.
 */
class UpdateWorkoutLogRequest extends FormRequest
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
            'performed_at' => ['sometimes', 'date'],
            'notes' => ['nullable', 'string', 'max:5000'],
            'rpe' => ['nullable', 'integer', 'min:1', 'max:10'],
        ];
    }
}
