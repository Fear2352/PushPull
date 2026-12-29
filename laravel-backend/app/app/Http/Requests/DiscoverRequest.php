<?php

namespace App\Http\Requests;

use Illuminate\Foundation\Http\FormRequest;

/**
 * FormRequest for `GET /discover` — the unified discover + search
 * endpoint.
 *
 * Validation is intentionally lenient: only format / range errors
 * (malformed dates, `per_page` out of bounds, unknown `sort`) surface
 * as 422. Unresolved muscle / category names and unknown type enum
 * values flow through to the service, which drops them silently and
 * surfaces a warning in the response payload. This keeps the URL
 * forgiving while still trapping the mistakes a typical caller would
 * actually want loud feedback on.
 *
 * `authorize()` returns true unconditionally — the route is public.
 */
class DiscoverRequest extends FormRequest
{
    public function authorize(): bool
    {
        return true;
    }

    public function rules(): array
    {
        // `is_forked` and `is_starred` accept the string forms `true`/
        // `false` in addition to `1`/`0` — HTTP query strings are
        // always strings, and Laravel's stock `boolean` rule only
        // allows `"1"`/`"0"`. The service layer normalises further.
        return [
            'types' => ['nullable', 'string', 'max:100'],
            'search' => ['nullable', 'string', 'max:200'],
            'user' => ['nullable', 'string', 'max:50'],
            'sort' => ['nullable', 'string', 'in:newest,most_starred,most_forked,relevance'],
            'is_forked' => ['nullable', 'string', 'in:true,false,1,0'],
            'is_starred' => ['nullable', 'string', 'in:true,false,1,0'],
            'created_after' => ['nullable', 'date_format:Y-m-d'],
            'created_before' => ['nullable', 'date_format:Y-m-d'],
            'exercise_muscles' => ['nullable', 'string', 'max:500'],
            'exercise_categories' => ['nullable', 'string', 'max:200'],
            'cursor' => ['nullable', 'string', 'max:500'],
            'per_page' => ['nullable', 'integer', 'min:1', 'max:100'],
        ];
    }

    public function messages(): array
    {
        return [
            'sort.in' => 'The sort must be one of: newest, most_starred, most_forked, relevance.',
            'created_after.date_format' => 'The created_after date must be in YYYY-MM-DD format.',
            'created_before.date_format' => 'The created_before date must be in YYYY-MM-DD format.',
            'per_page.min' => 'The per_page value must be at least 1.',
            'per_page.max' => 'The per_page value may not be greater than 100.',
        ];
    }
}
