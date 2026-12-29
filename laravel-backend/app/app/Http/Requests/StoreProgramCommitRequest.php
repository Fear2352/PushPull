<?php

namespace App\Http\Requests;

use Illuminate\Foundation\Http\FormRequest;

/**
 * Create a new commit on a program.
 *
 * Ownership note (Phase H.3.3): `workout_commit_id` only validates
 * existence, NOT ownership of the parent workout. Cross-owner
 * `workout_commit_id`s are legal input — the
 * `ProgramCommitService::createCommit` pre-flight resolves each
 * commit's parent workout, auto-forks cross-owner workouts (recursive
 * fork via `ForkService::forkWorkout`, which also auto-forks
 * referenced exercises), and remaps the item's `workout_commit_id`
 * to the caller's fork's tip commit. The stored commit always
 * references the caller's forks, not the origins.
 */
class StoreProgramCommitRequest extends FormRequest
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
            'days' => ['required', 'array'],
            'days.*.uuid' => ['nullable', 'string', 'uuid'],
            'days.*.day_index' => ['required', 'integer', 'min:0'],
            'days.*.is_rest_day' => ['required', 'boolean'],
            'days.*.items' => ['sometimes', 'array'],
            'days.*.items.*.uuid' => ['nullable', 'string', 'uuid'],
            'days.*.items.*.workout_commit_id' => ['required', 'integer', 'exists:workout_commits,id'],
            'days.*.items.*.workout_modifier_json' => ['nullable', 'array'],
            'days.*.items.*.workout_modifier_json.modifiers' => ['sometimes', 'array'],
            'days.*.items.*.workout_modifier_json.modifiers.*.target_uuid' => ['required', 'string', 'uuid'],
            'days.*.items.*.workout_modifier_json.modifiers.*.target_type' => ['required', 'string', 'in:block,exercise'],
            'days.*.items.*.workout_modifier_json.modifiers.*.field' => ['required', 'string', 'in:sets,rest_after_round_seconds,target_rep_range_min,target_rep_range_max'],
            'days.*.items.*.workout_modifier_json.modifiers.*.delta' => ['required', 'integer'],
        ];
    }
}
