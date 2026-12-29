<?php

namespace App\Http\Requests;

use App\Http\Requests\Concerns\ValidatesRepoSlug;
use App\Models\Program;
use Illuminate\Foundation\Http\FormRequest;
use Illuminate\Support\Facades\Gate;

class ForkProgramRequest extends FormRequest
{
    use ValidatesRepoSlug;

    public string $resolvedName = '';
    public string $resolvedSlug = '';

    public function authorize(): bool
    {
        /** @var Program|null $program */
        $program = $this->route('program');
        if (!$program instanceof Program) {
            return true;
        }
        if (!Gate::allows('view', $program)) {
            abort(404);
        }
        return Gate::allows('fork', $program);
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
        /** @var Program|null $program */
        $program = $this->route('program');
        $name = (string) ($this->validated('name') ?? ($program->name ?? ''));

        $this->resolvedName = $name;
        $this->resolvedSlug = $this->validateAndResolveSlug(
            name: $name,
            modelClass: Program::class,
            assetType: 'program',
        );
    }
}
