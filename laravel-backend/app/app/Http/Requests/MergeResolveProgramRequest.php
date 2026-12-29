<?php

namespace App\Http\Requests;

use Illuminate\Foundation\Http\FormRequest;

class MergeResolveProgramRequest extends FormRequest
{
    public function authorize(): bool
    {
        return true;
    }

    public function rules(): array
    {
        return [
            'target_commit_id' => ['required', 'integer'],
            'source_commit_id' => ['required', 'integer'],
            'days' => ['required', 'array'],
            'days.*.uuid' => ['required', 'string', 'uuid'],
            'days.*.day_index' => ['required', 'integer', 'min:0'],
            'days.*.is_rest_day' => ['required', 'boolean'],
            'days.*.items' => ['sometimes', 'array'],
            'days.*.items.*.uuid' => ['required', 'string', 'uuid'],
            'days.*.items.*.workout_commit_id' => ['required', 'integer', 'exists:workout_commits,id'],
            'days.*.items.*.workout_modifier_json' => ['nullable', 'array'],
            'days.*.items.*.workout_modifier_json.modifiers' => ['sometimes', 'array'],
            'days.*.items.*.workout_modifier_json.modifiers.*.target_uuid' => ['required', 'string', 'uuid'],
            'days.*.items.*.workout_modifier_json.modifiers.*.target_type' => ['required', 'string', 'in:block,exercise'],
            'days.*.items.*.workout_modifier_json.modifiers.*.field' => ['required', 'string', 'in:sets,rest_after_round_seconds,target_rep_range_min,target_rep_range_max'],
            'days.*.items.*.workout_modifier_json.modifiers.*.delta' => ['required', 'integer'],
        ];
    }
}
