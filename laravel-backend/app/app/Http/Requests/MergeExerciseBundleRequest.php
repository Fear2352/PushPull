<?php

namespace App\Http\Requests;

use Illuminate\Foundation\Http\FormRequest;

class MergeExerciseBundleRequest extends FormRequest
{
    public function authorize(): bool
    {
        return true;
    }

    public function rules(): array
    {
        return [
            'target_commit_id' => ['required', 'integer'],
            'source_commit_id' => ['required', 'integer'],
            'squash' => ['sometimes', 'boolean'],
        ];
    }
}
