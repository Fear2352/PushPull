<?php

namespace App\Http\Requests;

use Illuminate\Foundation\Http\FormRequest;

class StoreWorkoutExerciseLogRequest extends FormRequest
{
    public function authorize(): bool
    {
        return true;
    }

    public function rules(): array
    {
        return [
            'exercises' => ['required', 'array', 'min:1'],
            'exercises.*.workout_block_exercise_uuid' => ['nullable', 'uuid'],
            'exercises.*.exercise_id' => ['required', 'integer', 'exists:exercises,id'],
            'exercises.*.order_index' => ['required', 'integer', 'min:0'],
            'exercises.*.set_index' => ['required', 'integer', 'min:0'],
            'exercises.*.reps' => ['required', 'integer', 'min:0'],
            'exercises.*.weight' => ['required', 'numeric', 'min:0'],
            'exercises.*.rir' => ['nullable', 'integer', 'min:0'],
        ];
    }
}
