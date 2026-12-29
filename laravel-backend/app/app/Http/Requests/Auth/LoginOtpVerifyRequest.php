<?php

namespace App\Http\Requests\Auth;

use Illuminate\Foundation\Http\FormRequest;

/**
 * Validates the body of `POST /auth/login/otp-verify`.
 *
 * The endpoint is reached after a `POST /auth/login` succeeded against
 * the user's password but the user has `email_otp_enabled = true`, so
 * no session was issued and the frontend is now submitting the 6-digit
 * code from the user's inbox. The request is anonymous — anti-
 * enumeration relies on collapsing every failure (unknown email,
 * wrong code, expired code, no outstanding token) into the same 422
 * body shape. See `LoginOtpVerifyController`.
 */
class LoginOtpVerifyRequest extends FormRequest
{
    public function authorize(): bool
    {
        return true;
    }

    public function rules(): array
    {
        return [
            'email' => ['required', 'string', 'email'],
            'code' => ['required', 'string', 'digits:6'],
        ];
    }

    public function messages(): array
    {
        return [
            'email.required' => 'Email is required.',
            'email.email' => 'Please enter a valid email address.',
            'code.required' => 'Code is required.',
            'code.digits' => 'Code must be a 6-digit number.',
        ];
    }
}
