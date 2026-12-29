<?php

namespace App\Http\Requests;

use Illuminate\Foundation\Http\FormRequest;

class MuscleVolumeRequest extends FormRequest
{
    public function authorize(): bool
    {
        return true;
    }

    public function rules(): array
    {
        return [
            'from' => ['required', 'date_format:Y-m-d'],
            'to' => ['required', 'date_format:Y-m-d', 'after_or_equal:from'],
        ];
    }

    public function messages(): array
    {
        return [
            'from.required' => 'A start date is required for muscle volume stats.',
            'to.required' => 'An end date is required for muscle volume stats.',
            'to.after_or_equal' => 'The end date must be on or after the start date.',
        ];
    }
}
