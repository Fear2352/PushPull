<?php

namespace App\Http\Requests;

use Illuminate\Foundation\Http\FormRequest;

/**
 * Update an active program's metadata.
 *
 * Ownership note (Phase H.4.3): the request schema today only
 * accepts `end_date` + `repeat_forever` — both caller-scoped
 * metadata, no cross-owner exposure. The `program_commit_id` is NOT
 * updateable, so no auto-fork pre-flight is needed. If a future
 * revision adds `program_commit_id` to the accepted fields (e.g., a
 * "swap program" flow) it must run the same auto-fork pre-flight as
 * `StoreActiveProgramRequest` — see `ActiveProgramController::autoForkProgramCommitId`.
 */
class UpdateActiveProgramRequest extends FormRequest
{
    public function authorize(): bool
    {
        return true;
    }

    public function rules(): array
    {
        return [
            'end_date' => ['nullable', 'date', 'date_format:Y-m-d'],
            'repeat_forever' => ['sometimes', 'boolean'],
        ];
    }

    public function withValidator($validator): void
    {
        $validator->after(function ($validator) {
            $endDate = $this->input('end_date');
            if ($endDate === null) {
                return;
            }

            $activeProgram = $this->route('activeProgram');
            if ($activeProgram && $endDate < $activeProgram->start_date->format('Y-m-d')) {
                $validator->errors()->add('end_date', 'The end date must be on or after the start date.');
            }
        });
    }
}
