<?php

namespace App\Http\Controllers;

use App\Http\Requests\DiscoverRequest;
use App\Services\Discover\DiscoverService;
use Illuminate\Http\JsonResponse;

/**
 * Authenticated discovery endpoint.
 *
 * Exposes a single `GET /discover` action that returns a mixed,
 * cursor-paginated feed of public assets across all four repo types
 * (exercise, bundle, workout, program). Every filter, sort, and
 * pagination concern lives in {@see DiscoverService} — this
 * controller is deliberately thin: validate → delegate → return.
 *
 * Auth-wall unification (2026-04-28): the route now sits inside the
 * `auth:sanctum` group, so the previously-defensive nullable-user
 * branches in `DiscoverService` / `DiscoverLegBuilder` are dead code
 * but remain in place — opportunistic cleanup deferred to keep the
 * auth-wall change scope tight.
 */
class DiscoverController extends Controller
{
    public function __construct(
        private readonly DiscoverService $discover,
    ) {}

    /**
     * `GET /discover` — unified discover feed.
     *
     * Query params are validated by {@see DiscoverRequest}. The
     * service owns normalisation (csv parsing, name → id resolution,
     * warning collection, cursor decode). Returns the service's
     * {@see \App\Services\Discover\DiscoverResponse} DTO directly —
     * Laravel serialises it via its `JsonSerializable` implementation.
     */
    public function index(DiscoverRequest $request): JsonResponse
    {
        return response()->json($this->discover->discover($request->query()));
    }
}
