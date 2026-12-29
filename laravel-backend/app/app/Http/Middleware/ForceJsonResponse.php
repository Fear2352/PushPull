<?php

namespace App\Http\Middleware;

use Closure;
use Illuminate\Http\Request;

/**
 * Force all API requests to accept JSON responses.
 *
 * This is a pure JSON API with no web routes. Without this middleware,
 * Laravel's Authenticate and EnsureEmailIsVerified middleware attempt
 * to redirect to named web routes (login, verification.notice) when
 * the request doesn't include Accept: application/json — causing 500
 * errors because those routes don't exist.
 */
class ForceJsonResponse
{
    public function handle(Request $request, Closure $next)
    {
        $request->headers->set('Accept', 'application/json');

        return $next($request);
    }
}
