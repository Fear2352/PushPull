<?php

namespace App\Http\Requests;

use Illuminate\Foundation\Http\FormRequest;

class TodayRequest extends FormRequest
{
    public function authorize(): bool
    {
        return true;
    }

    public function rules(): array
    {
        return [
            // Optional override for "today". The endpoint otherwise uses
            // Carbon::today() (server UTC). Frontend passes the browser's
            // local date as YYYY-MM-DD so a user in PST doesn't get
            // bumped a day ahead by the server clock.
            'date' => ['nullable', 'date', 'date_format:Y-m-d'],
        ];
    }

    public function messages(): array
    {
        return [
            'date.date_format' => 'The date must be in YYYY-MM-DD format.',
        ];
    }
}
