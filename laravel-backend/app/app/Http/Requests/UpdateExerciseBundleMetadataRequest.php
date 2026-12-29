<?php

namespace App\Http\Requests;

use App\Http\Requests\Concerns\ValidatesRepoSlug;
use App\Models\ExerciseBundle;
use Illuminate\Foundation\Http\FormRequest;

/**
 * Owner-only update to metadata fields (name, visibility, is_library).
 *
 * `description` is explicitly `prohibited` here so a client posting it
 * against this endpoint gets 422 instead of silently hitting the wrong
 * authorization path.
 */
class UpdateExerciseBundleMetadataRequest extends FormRequest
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
            'name' => ['sometimes', 'string', 'max:255'],
            'visibility_type_id' => ['sometimes', 'integer', 'exists:visibility_types,id'],
            'is_library' => ['sometimes', 'boolean'],
            'description' => ['prohibited'],
        ];
    }

    public function messages(): array
    {
        return [
            'name.max' => 'Bundle name must be under 255 characters.',
            'visibility_type_id.exists' => 'Invalid visibility type.',
            'description.prohibited' => 'Use the main update endpoint to change the description.',
        ];
    }

    protected function passedValidation(): void
    {
        if (!$this->has('name')) {
            return;
        }

        /** @var ExerciseBundle|null $bundle */
        $bundle = $this->route('bundle');
        $excludeId = $bundle instanceof ExerciseBundle ? $bundle->id : null;

        $this->resolvedSlug = $this->validateAndResolveSlug(
            name: (string) $this->validated('name'),
            modelClass: ExerciseBundle::class,
            assetType: 'exercise bundle',
            excludeId: $excludeId,
        );
    }
}
