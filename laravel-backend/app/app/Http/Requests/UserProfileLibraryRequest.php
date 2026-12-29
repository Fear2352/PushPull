<?php

namespace App\Http\Requests;

use Illuminate\Foundation\Http\FormRequest;

/**
 * FormRequest for `GET /users/{username}/library` — the creator-scoped
 * unified library feed.
 *
 * Shares vocabulary with {@see UserLibraryRequest}: strict validation,
 * identical sort / visibility / is_library whitelists, identical
 * per_page + page clamps.
 *
 * `authorize()` returns true unconditionally — the route is PUBLIC
 * (unauthenticated viewers can browse another user's public library
 * rows). The viewer-vs-profile access control that gates whether
 * `visibility` and `is_library` filter overrides are honoured lives
 * in {@see \App\Services\UserLibrary\UserProfileLibraryService::parseFilters()},
 * not here. This Request only validates the *shape* of the query
 * string — the service is responsible for silently overriding any
 * values a non-owner provided for those two fields before the filter
 * struct reaches the leg builder.
 */
class UserProfileLibraryRequest extends FormRequest
{
    public const VALID_TYPES = ['exercise', 'bundle', 'workout', 'program'];

    public const VALID_VISIBILITIES = ['public', 'unlisted', 'private'];

    public const VALID_IS_LIBRARY = ['true', 'false', 'all'];

    public const VALID_SORTS = [
        'newest',
        'oldest',
        'recently_updated',
        'alphabetical',
        'most_starred',
        'most_forked',
        'relevance',
    ];

    public const DEFAULT_SORT = 'newest';

    public const DEFAULT_IS_LIBRARY = 'true';

    public function authorize(): bool
    {
        return true;
    }

    public function rules(): array
    {
        return [
            'search' => ['nullable', 'string', 'max:200'],
            'types' => ['nullable', 'string', 'max:100'],
            'visibility' => ['nullable', 'string', 'in:' . implode(',', self::VALID_VISIBILITIES)],
            'is_library' => ['nullable', 'string', 'in:' . implode(',', self::VALID_IS_LIBRARY)],
            'sort' => ['nullable', 'string', 'in:' . implode(',', self::VALID_SORTS)],
            'is_forked' => ['nullable', 'string', 'in:true,false,1,0'],
            'created_after' => ['nullable', 'date_format:Y-m-d'],
            'created_before' => ['nullable', 'date_format:Y-m-d'],
            'exercise_muscles' => ['nullable', 'string', 'max:500'],
            'exercise_categories' => ['nullable', 'string', 'max:200'],
            'per_page' => ['nullable', 'integer', 'min:1', 'max:100'],
            'page' => ['nullable', 'integer', 'min:1'],
        ];
    }

    public function messages(): array
    {
        return [
            'visibility.in' => 'The visibility must be one of: ' . implode(', ', self::VALID_VISIBILITIES) . '.',
            'is_library.in' => 'The is_library must be one of: ' . implode(', ', self::VALID_IS_LIBRARY) . '.',
            'sort.in' => 'The sort must be one of: ' . implode(', ', self::VALID_SORTS) . '.',
            'created_after.date_format' => 'The created_after date must be in YYYY-MM-DD format.',
            'created_before.date_format' => 'The created_before date must be in YYYY-MM-DD format.',
            'per_page.min' => 'The per_page value must be at least 1.',
            'per_page.max' => 'The per_page value may not be greater than 100.',
            'page.min' => 'The page value must be at least 1.',
        ];
    }
}
