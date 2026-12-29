<?php

namespace App\Http\Controllers;

use App\Http\Requests\UserLibraryRequest;
use App\Services\UserLibrary\UserLibraryService;
use Illuminate\Http\Resources\Json\ResourceCollection;

/**
 * Authed `/library` endpoint — unified, offset-paginated feed of every
 * asset the authenticated user created (`created_by = authUser`)
 * across all four repo types.
 *
 * Thin controller — all filter parsing, leg assembly, pagination,
 * Resource serialisation, and envelope construction live in
 * {@see UserLibraryService}.
 */
class UserLibraryController extends Controller
{
    public function __construct(
        private readonly UserLibraryService $library,
    ) {}

    /**
     * `GET /library` — unified library feed.
     *
     * Query params are validated by {@see UserLibraryRequest}. The
     * service returns a Resource collection wrapped around a
     * `LengthAwarePaginator`, which serialises to the canonical
     * `{data, links:{first,last,prev,next}, meta:{current_page, ...}}`
     * envelope. Each item in `data` is a `{type, data: {...}}`
     * discriminated-union entry.
     */
    public function index(UserLibraryRequest $request): ResourceCollection
    {
        return $this->library->library($request->query());
    }
}
