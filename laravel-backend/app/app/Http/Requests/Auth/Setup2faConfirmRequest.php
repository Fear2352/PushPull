<?php

namespace App\Http\Requests\Auth;

use Illuminate\Foundation\Http\FormRequest;

/**
 * Validates the body of `POST /user/me/2fa/setup-confirm`.
 *
 * Reached after `setup-start` has persisted a TOTP secret on the user
 * (with `two_factor_confirmed_at` still NULL). The user has scanned the
 * QR code with their authenticator app and is now submitting the
 * 6-digit code the app produced.
 *
 * Two-Factor Auth Phase C (2026-04-25).
 */
class Setup2faConfirmRequest extends FormRequest
{
    public function authorize(): bool
    {
        return $this->user() !== null;
    }

    public function rules(): array
    {
        return [
            'code' => ['required', 'string', 'digits:6'],
        ];
    }

    public function messages(): array
    {
        return [
            'code.required' => 'Code is required.',
            'code.digits' => 'Code must be a 6-digit number.',
        ];
    }
}
