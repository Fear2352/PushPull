<?php

namespace App\Http\Requests\Auth;

use Illuminate\Foundation\Http\FormRequest;
use Illuminate\Validation\Rules\Password;

class ChangePasswordRequest extends FormRequest
{
    public function authorize(): bool
    {
        // Route is auth:sanctum + verified protected. The controller only
        // ever changes the authenticated user's own password.
        return $this->user() !== null;
    }

    public function rules(): array
    {
        return [
            // `current_password` is a built-in Laravel rule that checks the
            // value matches the auth user's hashed password without exposing
            // the hash. Returns 422 with a clean validation error otherwise.
            'current_password' => ['required', 'string', 'current_password'],
            // `confirmed` requires a `password_confirmation` field equal to
            // `password`, mirroring the register flow.
            'password' => ['required', 'string', Password::min(8), 'confirmed'],
        ];
    }

    public function messages(): array
    {
        return [
            'current_password.required' => 'Current password is required.',
            'current_password.current_password' => 'Current password is incorrect.',
            'password.required' => 'New password is required.',
            'password.min' => 'New password must be at least 8 characters.',
            'password.confirmed' => 'Passwords do not match.',
        ];
    }
}
