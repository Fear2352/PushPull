<?php

namespace App\Http\Requests;

use Illuminate\Foundation\Http\FormRequest;

class UpdateExerciseMusclesRequest extends FormRequest
{
    public function authorize(): bool
    {
        return true;
    }

    public function rules(): array
    {
        return [
            'muscles' => ['required', 'array'],
            'muscles.*.muscle_id' => ['required', 'integer', 'exists:muscles,id'],
            'muscles.*.category_id' => ['required', 'integer', 'exists:category,id'],
        ];
    }

    public function messages(): array
    {
        return [
            'muscles.required' => 'At least one muscle target is required.',
            'muscles.*.muscle_id.required' => 'Each muscle entry must specify a muscle.',
            'muscles.*.muscle_id.exists' => 'Invalid muscle selected.',
            'muscles.*.category_id.required' => 'Each muscle entry must specify a category.',
            'muscles.*.category_id.exists' => 'Invalid muscle category selected.',
        ];
    }
}
