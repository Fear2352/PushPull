<?php

namespace App\Http\Requests;

use App\Http\Requests\Concerns\ValidatesRepoSlug;
use App\Models\Workout;
use Illuminate\Foundation\Http\FormRequest;

/**
 * Create a new workout + its root commit.
 *
 * Ownership note (Phase H.3.5): initial-create flows through
 * `WorkoutCommitService::createCommit`, which runs the same H.3
 * auto-fork pre-flight as subsequent commits — cross-owner
 * `exercise_id`s auto-fork into the caller's library before the
 * snapshot rows are written.
 */
class StoreWorkoutRequest extends FormRequest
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
            // Initial content is required — empty workouts are not allowed.
            // Mirrors the /commits endpoint contract.
            'blocks' => ['required', 'array', 'min:1'],
            'blocks.*' => ['array'],
            'blocks.*.block_type_id' => ['required', 'integer', 'exists:block_types,id'],
            'blocks.*.order_index' => ['required', 'integer', 'min:0'],
            'blocks.*.sets' => ['sometimes', 'integer', 'min:1'],
            'blocks.*.rest_after_round_seconds' => ['required', 'integer', 'min:0'],
            'blocks.*.exercises' => ['sometimes', 'array'],
            'blocks.*.exercises.*.exercise_id' => ['required', 'integer', 'exists:exercises,id'],
            'blocks.*.exercises.*.order_index' => ['required', 'integer', 'min:0'],
            'blocks.*.exercises.*.target_rep_range_min' => ['required', 'integer', 'min:0'],
            'blocks.*.exercises.*.target_rep_range_max' => ['required', 'integer', 'min:0'],
            'blocks.*.children' => ['sometimes', 'array'],
        ];
    }

    public function messages(): array
    {
        return [
            'blocks.required' => 'A new workout must contain at least one block.',
            'blocks.min' => 'A new workout must contain at least one block.',
        ];
    }

    protected function passedValidation(): void
    {
        $this->resolvedSlug = $this->validateAndResolveSlug(
            name: (string) $this->validated('name'),
            modelClass: Workout::class,
            assetType: 'workout',
        );
    }
}
