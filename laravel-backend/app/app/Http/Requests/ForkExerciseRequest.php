<?php

namespace App\Http\Requests;

use App\Http\Requests\Concerns\ValidatesRepoSlug;
use App\Models\Exercise;
use Illuminate\Foundation\Http\FormRequest;
use Illuminate\Support\Facades\Gate;

/**
 * Request validation for POST
 * `/users/{user:username}/exercises/{exercise:slug}/fork`.
 *
 * Accepts an optional `name` override in the request body. If omitted,
 * the fork uses the origin's current name. Collision handling mirrors
 * a create: hard-reject with 422 so the frontend can surface a rename
 * dialog and retry with a user-provided name.
 */
class ForkExerciseRequest extends FormRequest
{
    use ValidatesRepoSlug;

    /** Name the fork will be created with (resolved here). */
    public string $resolvedName = '';

    /** Slug the fork will be created with (resolved here). */
    public string $resolvedSlug = '';

    public function authorize(): bool
    {
        // Visibility + policy checks must run BEFORE slug validation,
        // otherwise a forker trying to duplicate their own name would
        // get a misleading 422 (slug collision) instead of the
        // correct 403 (owner can't fork own). Similarly, private
        // repos the user can't view must return 404, not 403 — same
        // contract as the rest of the repo surface.
        /** @var Exercise|null $exercise */
        $exercise = $this->route('exercise');
        if (!$exercise instanceof Exercise) {
            return true; // Let route-model binding handle it.
        }
        // Private repos return 404 to non-viewers (don't leak existence).
        if (!Gate::allows('view', $exercise)) {
            abort(404);
        }
        return Gate::allows('fork', $exercise);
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
        // If no override was supplied, fall back to the origin's
        // current name. The origin is route-model-bound as `exercise`.
        /** @var Exercise|null $exercise */
        $exercise = $this->route('exercise');

        $name = (string) ($this->validated('name') ?? ($exercise->name ?? ''));

        $this->resolvedName = $name;
        $this->resolvedSlug = $this->validateAndResolveSlug(
            name: $name,
            modelClass: Exercise::class,
            assetType: 'exercise',
        );
    }
}
