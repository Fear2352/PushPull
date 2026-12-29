<?php

namespace App\Http\Requests;

use Illuminate\Foundation\Http\FormRequest;

/**
 * Create a new commit on a workout.
 *
 * Ownership note (Phase H.3): `exercise_id` only validates existence,
 * NOT ownership. Cross-owner exercise IDs are legal input — the
 * `WorkoutCommitService::createCommit` pre-flight auto-forks
 * non-owned exercises via `AutoForkService::buildExerciseForkMap`
 * before writing the snapshot. The stored commit always references
 * the caller's forks, not the origins.
 */
class StoreWorkoutCommitRequest extends FormRequest
{
    public function authorize(): bool
    {
        return true;
    }

    public function rules(): array
    {
        return [
            'name' => ['required', 'string', 'max:255'],
            'message' => ['nullable', 'string', 'max:10000'],
            'parent_commit_id' => ['required', 'integer'],
            'blocks' => ['required', 'array'],
            'blocks.*.uuid' => ['nullable', 'string', 'uuid'],
            'blocks.*.block_type_id' => ['required', 'integer', 'exists:block_types,id'],
            'blocks.*.order_index' => ['required', 'integer', 'min:0'],
            'blocks.*.sets' => ['sometimes', 'integer', 'min:1'],
            'blocks.*.rest_after_round_seconds' => ['required', 'integer', 'min:0'],
            'blocks.*.exercises' => ['sometimes', 'array'],
            'blocks.*.exercises.*.uuid' => ['nullable', 'string', 'uuid'],
            'blocks.*.exercises.*.exercise_id' => ['required', 'integer', 'exists:exercises,id'],
            'blocks.*.exercises.*.order_index' => ['required', 'integer', 'min:0'],
            'blocks.*.exercises.*.target_rep_range_min' => ['required', 'integer', 'min:0'],
            'blocks.*.exercises.*.target_rep_range_max' => ['required', 'integer', 'min:0'],
            'blocks.*.children' => ['sometimes', 'array'],
        ];
    }
}
