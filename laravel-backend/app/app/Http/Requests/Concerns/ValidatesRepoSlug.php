<?php

namespace App\Http\Requests\Concerns;

use App\Services\Slug\Slugger;
use Illuminate\Support\Facades\Auth;
use Illuminate\Validation\ValidationException;

/**
 * Shared slug resolution + validation logic for repo FormRequests
 * (StoreXxxRequest / UpdateXxxRequest / ForkXxxRequest).
 *
 * Centralises the four-check repo name validation so every caller gets
 * consistent 422 messages. Failure modes, in order of check:
 *
 * 1. The normalised slug is empty (e.g. a name of only emojis). The
 *    user is told the name contains no URL-safe characters.
 * 2. The normalised slug matches a reserved route keyword
 *    (`new`, `edit`, `fork`, etc.). The user is told to pick a
 *    different name.
 * 3. The normalised slug fails the safety-net format check (should
 *    never fire in practice — Slugger::slug's output is always valid
 *    or empty by construction — but catches bugs fast if Str::slug
 *    ever starts producing unexpected characters).
 * 4. Another repo owned by the same user already has the same slug
 *    (checked against the `(created_by, slug)` partial unique index;
 *    soft-deleted rows are excluded to match the index predicate).
 *
 * On success, the trait returns the resolved slug so the caller can
 * write it to the request's validated data or directly onto the model.
 */
trait ValidatesRepoSlug
{
    /**
     * Validate a repo name and return its normalised slug.
     *
     * @param string $name User-supplied name (already validated as a
     *                     non-empty string by the request's rules()).
     * @param class-string<\Illuminate\Database\Eloquent\Model> $modelClass
     * @param string $assetType Human label used in error messages:
     *                          'exercise', 'exercise bundle',
     *                          'workout', 'program'.
     * @param int|null $excludeId If updating, the id of the row being
     *                            updated (excluded from the collision
     *                            check so a no-op rename doesn't
     *                            self-collide).
     * @param int|null $ownerId Owner to scope the collision check to.
     *                          Defaults to Auth::id(). Callers can
     *                          override (currently unused — fork and
     *                          create both scope to the authenticated
     *                          user, but the override keeps the
     *                          signature future-proof).
     *
     * @throws ValidationException with `name` field errors on any of
     *                              the four failure modes.
     */
    protected function validateAndResolveSlug(
        string $name,
        string $modelClass,
        string $assetType,
        ?int $excludeId = null,
        ?int $ownerId = null,
    ): string {
        $slugger = app(Slugger::class);
        $slug = $slugger->slug($name);

        if ($slug === '') {
            throw ValidationException::withMessages([
                'name' => [
                    'The name contains no characters that can be used in a URL. '
                    . 'Please choose a different name.',
                ],
            ]);
        }

        if ($slugger->isReserved($slug)) {
            throw ValidationException::withMessages([
                'name' => [
                    "The name '{$name}' conflicts with a reserved system keyword. "
                    . 'Please choose a different name.',
                ],
            ]);
        }

        if (!$slugger->isValid($slug)) {
            throw ValidationException::withMessages([
                'name' => [
                    'Could not generate a valid URL from that name. '
                    . 'Please choose a different name.',
                ],
            ]);
        }

        $ownerId ??= (int) Auth::id();
        $query = $modelClass::query()
            ->where('created_by', $ownerId)
            ->where('slug', $slug);

        if ($excludeId !== null) {
            $query->where('id', '!=', $excludeId);
        }

        if ($query->exists()) {
            $article = $this->articleFor($assetType);
            throw ValidationException::withMessages([
                'name' => [
                    "You already have {$article} {$assetType} named '{$name}'. "
                    . 'Please choose a different name, or rename/delete the existing one first.',
                ],
            ]);
        }

        return $slug;
    }

    private function articleFor(string $assetType): string
    {
        $firstChar = strtolower($assetType[0] ?? '');
        return in_array($firstChar, ['a', 'e', 'i', 'o', 'u'], true) ? 'an' : 'a';
    }
}
