<?php

namespace App\Http\Requests\Auth;

use Illuminate\Foundation\Http\FormRequest;

class UpdateProfileRequest extends FormRequest
{
    public function authorize(): bool
    {
        // Route is protected by auth:sanctum + verified middleware; the
        // controller only ever updates the authenticated user, so any
        // logged-in caller is authorized to update their own profile.
        return $this->user() !== null;
    }

    public function rules(): array
    {
        return [
            // `nullable` lets the user clear their bio (set to empty string or
            // null). 500 chars matches the architecture spec; the column is
            // `text` so we can grow this without a migration.
            'bio' => ['sometimes', 'nullable', 'string', 'max:500'],
        ];
    }

    public function messages(): array
    {
        return [
            'bio.string' => 'Bio must be plain text.',
            'bio.max' => 'Bio cannot exceed 500 characters.',
        ];
    }
}
