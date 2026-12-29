<?php

namespace App\Http\Requests\Auth;

use Illuminate\Foundation\Http\FormRequest;

/**
 * Validates the body of `POST /auth/login/2fa-verify`.
 *
 * Reached after `POST /auth/login` succeeded against the user's
 * password but the user has `two_factor_confirmed_at != NULL`, so no
 * session was issued and the frontend is now submitting either:
 *   - a 6-digit TOTP code from the user's authenticator app, OR
 *   - a 10-character recovery code if the user has lost their
 *     authenticator.
 *
 * The single `code` field carries either form — the controller
 * distinguishes by attempting TOTP verification first and falling
 * through to recovery-code consumption on miss. The shape rule
 * (`6-12 chars, alphanumeric`) is loose on purpose so an attacker
 * can't tell the two formats apart from the validator's response.
 *
 * Anti-enumeration: every failure path (unknown email, no 2FA
 * configured, wrong TOTP, used recovery code) collapses to the same
 * 422 surface in the controller.
 *
 * Two-Factor Auth Phase C (2026-04-25).
 */
class Login2faVerifyRequest extends FormRequest
{
    public function authorize(): bool
    {
        return true;
    }

    public function rules(): array
    {
        return [
            'email' => ['required', 'string', 'email'],
            // 6 chars covers a TOTP code (digits only); 10 covers a
            // recovery code (alphanumeric). Allow 6-12 to give a small
            // amount of slack without leaking which form is which.
            'code' => ['required', 'string', 'between:6,12', 'alpha_num'],
        ];
    }

    public function messages(): array
    {
        return [
            'email.required' => 'Email is required.',
            'email.email' => 'Please enter a valid email address.',
            'code.required' => 'Code is required.',
            'code.between' => 'Invalid or expired code.',
            'code.alpha_num' => 'Invalid or expired code.',
        ];
    }
}
