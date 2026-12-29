<?php

namespace App\Http\Requests;

use Illuminate\Foundation\Http\FormRequest;

/**
 * Description-only update. Accessible to the owner only (gated by
 * ExerciseBundlePolicy::update).
 *
 * Metadata fields (name, visibility_type_id, is_library) are
 * explicitly `prohibited` so a client posting them against this
 * endpoint gets 422 instead of a silent pass-through to the wrong
 * authorization path.
 */
class UpdateExerciseBundleRequest extends FormRequest
{
    public function authorize(): bool
    {
        return true;
    }

    public function rules(): array
    {
        return [
            'description' => ['sometimes', 'string', 'max:10000'],
            'name' => ['prohibited'],
            'visibility_type_id' => ['prohibited'],
            'is_library' => ['prohibited'],
        ];
    }

    public function messages(): array
    {
        return [
            'description.max' => 'Bundle description must be under 10,000 characters.',
            'name.prohibited' => 'Use the metadata endpoint to rename the bundle.',
            'visibility_type_id.prohibited' => 'Use the metadata endpoint to change visibility.',
            'is_library.prohibited' => 'Use the metadata endpoint to change library status.',
        ];
    }
}
