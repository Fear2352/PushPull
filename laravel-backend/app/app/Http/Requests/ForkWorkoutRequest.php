<?php

namespace App\Http\Requests;

use App\Http\Requests\Concerns\ValidatesRepoSlug;
use App\Models\Workout;
use Illuminate\Foundation\Http\FormRequest;
use Illuminate\Support\Facades\Gate;

class ForkWorkoutRequest extends FormRequest
{
    use ValidatesRepoSlug;

    public string $resolvedName = '';
    public string $resolvedSlug = '';

    public function authorize(): bool
    {
        /** @var Workout|null $workout */
        $workout = $this->route('workout');
        if (!$workout instanceof Workout) {
            return true;
        }
        if (!Gate::allows('view', $workout)) {
            abort(404);
        }
        return Gate::allows('fork', $workout);
    }

    public function rules(): array
    {
        return [
            'name' => ['sometimes', 'string', 'max:255'],
        ];
    }

    public function messages(): array
    {
        return [
            'name.max' => 'Fork name must be under 255 characters.',
        ];
    }

    protected function passedValidation(): void
    {
        /** @var Workout|null $workout */
        $workout = $this->route('workout');
        $name = (string) ($this->validated('name') ?? ($workout->name ?? ''));

        $this->resolvedName = $name;
        $this->resolvedSlug = $this->validateAndResolveSlug(
            name: $name,
            modelClass: Workout::class,
            assetType: 'workout',
        );
    }
}
