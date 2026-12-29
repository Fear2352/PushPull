<?php

namespace App\Http\Controllers;

use App\Http\Requests\UserProfileLibraryRequest;
use App\Services\UserLibrary\UserProfileLibraryService;
use Illuminate\Http\Resources\Json\ResourceCollection;

/**
 * Authenticated `GET /users/{username}/library` endpoint — unified,
 * offset-paginated feed of every asset the named profile user
 * CREATED, across all four repo types.
 *
 * Auth-wall unification (2026-04-28): route now sits in the
 * `auth:sanctum` group. Viewer-vs-profile access control (force
 * `visibility=public` + `is_library=true` for non-owners, regardless
 * of user-provided query params) lives in
 * {@see UserProfileLibraryService::parseFilters()}.
 *
 * Thin controller — all filter parsing, leg assembly, pagination,
 * Resource serialisation, and envelope construction live in the
 * service.
 */
class UserProfileLibraryController extends Controller
{
    public function __construct(
        private readonly UserProfileLibraryService $library,
    ) {}

    /**
     * `GET /users/{username}/library` — creator-scoped library feed.
     *
     * Query params are validated by {@see UserProfileLibraryRequest}
     * (same vocabulary as `/library`). The service returns a
     * Resource collection wrapped around a `LengthAwarePaginator`,
     * which serialises to the canonical `{data, links, meta}`
     * envelope with each item shaped as a `{type, data}`
     * discriminated-union entry.
     */
    public function index(UserProfileLibraryRequest $request, string $username): ResourceCollection
    {
        return $this->library->library($username, $request->query());
    }
}
