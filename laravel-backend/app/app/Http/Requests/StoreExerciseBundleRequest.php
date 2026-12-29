<?php

namespace App\Http\Requests;

use App\Http\Requests\Concerns\ValidatesRepoSlug;
use App\Models\ExerciseBundle;
use Illuminate\Foundation\Http\FormRequest;

/**
 * Create a new exercise bundle + its root commit.
 *
 * Ownership note (Phase H.3.5): initial-create flows through
 * `ExerciseBundleCommitService::createCommit`, which runs the H.3
 * auto-fork pre-flight — cross-owner `exercise_id`s auto-fork
 * into the caller's library before the snapshot rows are written.
 */
class StoreExerciseBundleRequest extends FormRequest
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
            // Initial content is required — empty repos are not allowed.
            // Mirrors the /commits endpoint contract, which also rejects
            // empty child commits. Every repo has exactly one non-empty
            // root commit, atomically created with the repo itself.
            'exercises' => ['required', 'array', 'min:1'],
            'exercises.*.exercise_id' => ['required', 'integer', 'exists:exercises,id'],
        ];
    }

    public function messages(): array
    {
        return [
            'exercises.required' => 'A new bundle must contain at least one exercise.',
            'exercises.min' => 'A new bundle must contain at least one exercise.',
        ];
    }

    protected function passedValidation(): void
    {
        $this->resolvedSlug = $this->validateAndResolveSlug(
            name: (string) $this->validated('name'),
            modelClass: ExerciseBundle::class,
            assetType: 'exercise bundle',
        );
    }
}
