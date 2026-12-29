<?php

namespace App\Http\Requests;

use Illuminate\Foundation\Http\FormRequest;

class SquashProgramRequest extends FormRequest
{
    public function authorize(): bool
    {
        return true;
    }

    public function rules(): array
    {
        return [
            'from_commit_id' => ['required', 'integer'],
            'to_commit_id' => ['required', 'integer'],
        ];
    }
}
