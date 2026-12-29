<?php

namespace App\Http\Requests\Auth;

use Illuminate\Foundation\Http\FormRequest;

/**
 * Validates the body of:
 *   - `POST /user/me/2fa/disable`
 *   - `POST /user/me/2fa/regenerate-recovery-codes`
 *
 * Both endpoints require password re-confirmation: turning 2FA off OR
 * burning the existing recovery codes are destructive operations that
 * should fail closed against a hijacked session. Same `current_password`
 * gate as `ChangePasswordRequest` and `DeleteAccountRequestRequest`.
 *
 * Two-Factor Auth Phase C (2026-04-25).
 */
class Disable2faRequest extends FormRequest
{
    public function authorize(): bool
    {
        return $this->user() !== null;
    }

    public function rules(): array
    {
        return [
            'password' => ['required', 'string', 'current_password:web'],
        ];
    }

    public function messages(): array
    {
        return [
            'password.required' => 'Password is required.',
            'password.current_password' => 'The provided password is incorrect.',
        ];
    }
}
