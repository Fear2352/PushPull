<?php

namespace App\Http\Requests;

use Illuminate\Foundation\Http\FormRequest;

/**
 * Resolve merge conflicts on an exercise bundle.
 *
 * Ownership note (Phase H.3.6): `exercise_id` only validates existence,
 * NOT ownership — the user may have picked a public exercise from
 * another user during conflict resolution. `ExerciseBundleCommitService::createMergeCommit`
 * auto-forks cross-owner refs before writing, so the resolved commit
 * always references the caller's forks.
 */
class MergeResolveExerciseBundleRequest extends FormRequest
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
            'exercises' => ['required', 'array'],
            'exercises.*.uuid' => ['required', 'string', 'uuid'],
            'exercises.*.exercise_id' => ['required', 'integer', 'exists:exercises,id'],
        ];
    }
}
