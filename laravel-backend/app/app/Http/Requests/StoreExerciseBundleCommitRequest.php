<?php

namespace App\Http\Requests;

use Illuminate\Foundation\Http\FormRequest;

/**
 * Create a new commit on an exercise bundle.
 *
 * Ownership note (Phase H.3): `exercise_id` only validates existence,
 * NOT ownership. Cross-owner exercise IDs are legal input — the
 * `ExerciseBundleCommitService::createCommit` pre-flight auto-forks
 * non-owned exercises via `AutoForkService::buildExerciseForkMap`
 * before writing the snapshot. The stored commit always references
 * the caller's forks, not the origins.
 */
class StoreExerciseBundleCommitRequest extends FormRequest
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
            'exercises' => ['required', 'array'],
            'exercises.*.uuid' => ['nullable', 'string', 'uuid'],
            'exercises.*.exercise_id' => ['required', 'integer', 'exists:exercises,id'],
        ];
    }
}
