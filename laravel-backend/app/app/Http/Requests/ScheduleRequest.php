<?php

namespace App\Http\Requests;

use Illuminate\Foundation\Http\FormRequest;

class ScheduleRequest extends FormRequest
{
    public function authorize(): bool
    {
        return true;
    }

    public function rules(): array
    {
        return [
            'from' => ['required', 'date', 'date_format:Y-m-d'],
            'to' => ['required', 'date', 'date_format:Y-m-d', 'after_or_equal:from'],
        ];
    }

    /**
     * Additional validation: max 6 months (183 days) range.
     */
    public function withValidator($validator): void
    {
        $validator->after(function ($validator) {
            if ($validator->errors()->isNotEmpty()) {
                return;
            }

            $from = \Carbon\Carbon::parse($this->input('from'));
            $to = \Carbon\Carbon::parse($this->input('to'));

            if ($from->diffInDays($to) > 183) {
                $validator->errors()->add('to', 'The schedule range cannot exceed 6 months (183 days).');
            }
        });
    }

    public function messages(): array
    {
        return [
            'from.required' => 'The from date is required.',
            'to.required' => 'The to date is required.',
            'to.after_or_equal' => 'The to date must be on or after the from date.',
        ];
    }
}
