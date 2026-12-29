<?php

namespace App\Http\Requests;

use App\Http\Requests\Concerns\ValidatesRepoSlug;
use App\Models\Exercise;
use Illuminate\Foundation\Http\FormRequest;

class StoreExerciseRequest extends FormRequest
{
    use ValidatesRepoSlug;

    /**
     * The slug resolved from `name` by passedValidation(). Read by
     * the controller when creating the Exercise model.
     */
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
            'muscles' => ['sometimes', 'array'],
            'muscles.*.muscle_id' => ['required_with:muscles', 'integer', 'exists:muscles,id'],
            'muscles.*.category_id' => ['required_with:muscles', 'integer', 'exists:category,id'],
        ];
    }

    public function messages(): array
    {
        return [
            'name.required' => 'Exercise name is required.',
            'name.max' => 'Exercise name must be under 255 characters.',
            'description.max' => 'Exercise description must be under 10,000 characters.',
            'visibility_type_id.required' => 'Visibility type is required.',
            'visibility_type_id.exists' => 'Invalid visibility type.',
            'muscles.*.muscle_id.exists' => 'Invalid muscle selected.',
            'muscles.*.category_id.exists' => 'Invalid muscle category selected.',
        ];
    }

    /**
     * After the built-in rules pass, resolve the slug from the
     * validated name. A ValidationException here results in a 422
     * with a `name` field error — same shape as any other validation
     * failure so the frontend renders it inline under the name input.
     */
    protected function passedValidation(): void
    {
        $this->resolvedSlug = $this->validateAndResolveSlug(
            name: (string) $this->validated('name'),
            modelClass: Exercise::class,
            assetType: 'exercise',
        );
    }
}
