<?php

namespace App\Http\Requests;

use App\Http\Requests\Concerns\ValidatesRepoSlug;
use App\Models\Exercise;
use Illuminate\Foundation\Http\FormRequest;

/**
 * Owner-only update to metadata fields (name, visibility, is_library).
 *
 * `description` is explicitly `prohibited` here so a client posting it
 * against this endpoint gets 422 instead of silently hitting the wrong
 * authorization path.
 */
class UpdateExerciseMetadataRequest extends FormRequest
{
    use ValidatesRepoSlug;

    /**
     * Resolved new slug when `name` changed in this request. Empty
     * string means the request did not change the name.
     */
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
            'name.max' => 'Exercise name must be under 255 characters.',
            'visibility_type_id.exists' => 'Invalid visibility type.',
            'description.prohibited' => 'Use the main update endpoint to change the description.',
        ];
    }

    protected function passedValidation(): void
    {
        if (!$this->has('name')) {
            return;
        }

        /** @var Exercise|null $exercise */
        $exercise = $this->route('exercise');
        $excludeId = $exercise instanceof Exercise ? $exercise->id : null;

        $this->resolvedSlug = $this->validateAndResolveSlug(
            name: (string) $this->validated('name'),
            modelClass: Exercise::class,
            assetType: 'exercise',
            excludeId: $excludeId,
        );
    }
}
