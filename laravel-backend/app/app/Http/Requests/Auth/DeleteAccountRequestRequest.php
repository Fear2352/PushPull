<?php

namespace App\Http\Requests\Auth;

use Illuminate\Contracts\Validation\Validator;
use Illuminate\Foundation\Http\FormRequest;

/**
 * Validates the in-app Danger Zone dialog payload at
 * `POST /api/user/me/delete-request`.
 *
 * Two gates:
 *  1. `current_password` (Laravel built-in rule, scoped to the `web`
 *     guard — same gate as `ChangePasswordController`). Constant-time
 *     hash check; 422 with field `password` on mismatch.
 *  2. `confirmation` must equal the literal string `delete <username>`
 *     (lowercase, exact). The frontend mirrors this client-side so the
 *     server-side error path is rare in practice; it exists so the
 *     server is the source of truth for the contract.
 *
 * Both gates fail closed — neither leaks information about the other.
 */
class DeleteAccountRequestRequest extends FormRequest
{
    public function authorize(): bool
    {
        // Route is auth:sanctum protected. Authorisation is implicit:
        // the user can only request deletion of their own account.
        return $this->user() !== null;
    }

    public function rules(): array
    {
        return [
            'password' => ['required', 'string', 'current_password:web'],
            'confirmation' => ['required', 'string'],
        ];
    }

    public function withValidator(Validator $validator): void
    {
        $validator->after(function ($v) {
            $expected = 'delete '.$this->user()->username;
            if ($this->input('confirmation') !== $expected) {
                $v->errors()->add('confirmation', 'Type "'.$expected.'" exactly to confirm.');
            }
        });
    }
}
