<?php

namespace App\Http\Requests\Auth;

use Illuminate\Foundation\Http\FormRequest;

/**
 * Validates the email-link confirm-delete payload at
 * `POST /api/user/me/delete-confirm`.
 *
 * The token + email travel from the email URL through the
 * `/settings/account/confirm-delete` page to the API. The controller
 * runs the actual checks (Hash::check token, expiry, email matches the
 * authenticated user). This FormRequest only enforces the basic
 * shape — anything stricter would leak validation surface back to the
 * client.
 */
class DeleteAccountConfirmRequest extends FormRequest
{
    public function authorize(): bool
    {
        // The link MUST be opened in an authenticated session. The
        // email is not a magic-login — re-auth is the user's proof
        // that they own the account being deleted.
        return $this->user() !== null;
    }

    public function rules(): array
    {
        return [
            'token' => ['required', 'string'],
            'email' => ['required', 'email'],
        ];
    }
}
