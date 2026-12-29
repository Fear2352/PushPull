<?php

namespace App\Http\Requests;

use App\Http\Requests\Concerns\ValidatesRepoSlug;
use App\Models\ExerciseBundle;
use Illuminate\Foundation\Http\FormRequest;
use Illuminate\Support\Facades\Gate;

class ForkExerciseBundleRequest extends FormRequest
{
    use ValidatesRepoSlug;

    public string $resolvedName = '';
    public string $resolvedSlug = '';

    public function authorize(): bool
    {
        /** @var ExerciseBundle|null $bundle */
        $bundle = $this->route('bundle');
        if (!$bundle instanceof ExerciseBundle) {
            return true;
        }
        if (!Gate::allows('view', $bundle)) {
            abort(404);
        }
        return Gate::allows('fork', $bundle);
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
        /** @var ExerciseBundle|null $bundle */
        $bundle = $this->route('bundle');
        $name = (string) ($this->validated('name') ?? ($bundle->name ?? ''));

        $this->resolvedName = $name;
        $this->resolvedSlug = $this->validateAndResolveSlug(
            name: $name,
            modelClass: ExerciseBundle::class,
            assetType: 'exercise bundle',
        );
    }
}
