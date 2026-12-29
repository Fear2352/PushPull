<?php

namespace App\Http\Requests;

use App\Http\Requests\Concerns\ValidatesRepoSlug;
use App\Models\Program;
use Illuminate\Foundation\Http\FormRequest;

/**
 * Create a new program + its root commit.
 *
 * Ownership note (Phase H.3.5): initial-create flows through
 * `ProgramCommitService::createCommit`, which runs the H.3.3
 * auto-fork pre-flight — cross-owner `workout_commit_id`s resolve
 * to the parent workout, auto-fork recursively (exercises too)
 * into the caller's library, and remap to the fork's tip commit
 * before the snapshot rows are written.
 */
class StoreProgramRequest extends FormRequest
{
    use ValidatesRepoSlug;

    public string $resolvedSlug = '';

    public function authorize(): bool
    {
        return true;
    }

    public function rules(): array
    {
        return [
            'name' => ['required', 'string', 'max:255'],
            'description' => ['nullable', 'string', 'max:10000'],
            'visibility_type_id' => ['required', 'integer', 'exists:visibility_types,id'],
            'is_library' => ['sometimes', 'boolean'],
            'commit_name' => ['required', 'string', 'max:255'],
            'commit_message' => ['nullable', 'string', 'max:10000'],
            // Initial content is required — empty programs are not allowed.
            // Mirrors the /commits endpoint contract.
            'days' => ['required', 'array', 'min:1'],
            'days.*' => ['array'],
            'days.*.day_index' => ['required', 'integer', 'min:0'],
            'days.*.is_rest_day' => ['required', 'boolean'],
            'days.*.items' => ['sometimes', 'array'],
            'days.*.items.*.workout_commit_id' => ['required', 'integer', 'exists:workout_commits,id'],
            'days.*.items.*.workout_modifier_json' => ['nullable', 'array'],
            'days.*.items.*.workout_modifier_json.modifiers' => ['sometimes', 'array'],
            'days.*.items.*.workout_modifier_json.modifiers.*.target_uuid' => ['required', 'string', 'uuid'],
            'days.*.items.*.workout_modifier_json.modifiers.*.target_type' => ['required', 'string', 'in:block,exercise'],
            'days.*.items.*.workout_modifier_json.modifiers.*.field' => ['required', 'string', 'in:sets,rest_after_round_seconds,target_rep_range_min,target_rep_range_max'],
            'days.*.items.*.workout_modifier_json.modifiers.*.delta' => ['required', 'integer'],
        ];
    }

    public function messages(): array
    {
        return [
            'days.required' => 'A new program must contain at least one day.',
            'days.min' => 'A new program must contain at least one day.',
        ];
    }

    protected function passedValidation(): void
    {
        $this->resolvedSlug = $this->validateAndResolveSlug(
            name: (string) $this->validated('name'),
            modelClass: Program::class,
            assetType: 'program',
        );
    }
}
