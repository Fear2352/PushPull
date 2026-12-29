<?php

namespace App\Http\Requests;

use Illuminate\Foundation\Http\FormRequest;

class UpdateWorkoutExerciseLogRequest extends FormRequest
{
    public function authorize(): bool
    {
        return true;
    }

    public function rules(): array
    {
        return [
            'workout_block_exercise_uuid' => ['nullable', 'uuid'],
            'exercise_id' => ['sometimes', 'integer', 'exists:exercises,id'],
            'order_index' => ['sometimes', 'integer', 'min:0'],
            'set_index' => ['sometimes', 'integer', 'min:0'],
            'reps' => ['sometimes', 'integer', 'min:0'],
            'weight' => ['sometimes', 'numeric', 'min:0'],
            'rir' => ['nullable', 'integer', 'min:0'],
        ];
    }
}
