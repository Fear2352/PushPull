<?php

namespace App\Http\Requests;

use Illuminate\Foundation\Http\FormRequest;

/**
 * Resolve merge conflicts on a workout.
 *
 * Ownership note (Phase H.3.6): `exercise_id` only validates existence,
 * NOT ownership — the user may have picked a public exercise from
 * another user during conflict resolution. `WorkoutCommitService::createMergeCommit`
 * auto-forks cross-owner refs before writing, so the resolved commit
 * always references the caller's forks.
 */
class MergeResolveWorkoutRequest extends FormRequest
{
    public function authorize(): bool
    {
        return true;
    }

    public function rules(): array
    {
        return [
            'target_commit_id' => ['required', 'integer'],
            'source_commit_id' => ['required', 'integer'],
            'blocks' => ['required', 'array'],
            'blocks.*.uuid' => ['required', 'string', 'uuid'],
            'blocks.*.block_type_id' => ['required', 'integer', 'exists:block_types,id'],
            'blocks.*.order_index' => ['required', 'integer', 'min:0'],
            'blocks.*.sets' => ['sometimes', 'integer', 'min:1'],
            'blocks.*.rest_after_round_seconds' => ['required', 'integer', 'min:0'],
            'blocks.*.exercises' => ['sometimes', 'array'],
            'blocks.*.exercises.*.uuid' => ['required', 'string', 'uuid'],
            'blocks.*.exercises.*.exercise_id' => ['required', 'integer', 'exists:exercises,id'],
            'blocks.*.exercises.*.order_index' => ['required', 'integer', 'min:0'],
            'blocks.*.exercises.*.target_rep_range_min' => ['required', 'integer', 'min:0'],
            'blocks.*.exercises.*.target_rep_range_max' => ['required', 'integer', 'min:0'],
            'blocks.*.children' => ['sometimes', 'array'],
        ];
    }
}
