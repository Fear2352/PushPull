<?php

namespace App\Http\Requests;

use Illuminate\Foundation\Http\FormRequest;

/**
 * Activate a program for the authenticated user (pin to a specific
 * commit).
 *
 * Ownership note (Phase H.4.2): `program_commit_id` only validates
 * existence, NOT ownership of the parent program. Cross-owner
 * `program_commit_id`s are legal input — `ActiveProgramController::store`
 * auto-forks the parent program via
 * `AutoForkService::findOrCreateImplicitFork` (which calls
 * `ForkService::forkProgram` recursively, forking referenced
 * workouts + their exercises) and remaps the persisted commit id to
 * the fork's tip. The stored active_program record always references
 * a program the caller owns.
 */
class StoreActiveProgramRequest extends FormRequest
{
    public function authorize(): bool
    {
        return true;
    }

    public function rules(): array
    {
        return [
            'program_commit_id' => ['required', 'integer', 'exists:program_commits,id'],
            'start_date' => ['required', 'date', 'date_format:Y-m-d'],
            'end_date' => ['nullable', 'date', 'date_format:Y-m-d', 'after_or_equal:start_date'],
            'repeat_forever' => ['sometimes', 'boolean'],
        ];
    }

    public function messages(): array
    {
        return [
            'program_commit_id.exists' => 'The specified program commit does not exist.',
            'end_date.after_or_equal' => 'The end date must be on or after the start date.',
        ];
    }
}
