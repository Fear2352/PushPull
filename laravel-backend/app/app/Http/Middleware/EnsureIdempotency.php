<?php

namespace App\Http\Middleware;

use Closure;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Symfony\Component\HttpFoundation\Response;

class EnsureIdempotency
{
    public function handle(Request $request, Closure $next): Response
    {
        $key = $request->header('Idempotency-Key');

        if ($key === null || $key === '') {
            return response()->json([
                'message' => 'Idempotency-Key header is required.',
            ], 422);
        }

        if (strlen($key) > 64) {
            return response()->json([
                'message' => 'Idempotency-Key must not exceed 64 characters.',
            ], 422);
        }

        $user = $request->user();
        if ($user === null) {
            abort(401);
        }
        $userId = $user->id;

        // Check for an existing cached response.
        $existing = DB::table('idempotency_keys')
            ->where('key', $key)
            ->where('user_id', $userId)
            ->first();

        if ($existing) {
            $body = $existing->response_body !== null
                ? json_decode($existing->response_body, true)
                : null;

            return $body !== null
                ? response()->json($body, $existing->status_code)
                : response()->noContent();
        }

        $response = $next($request);

        // Only cache successful responses (2xx). Don't cache validation errors
        // or server errors — the client should be able to retry with the same key.
        if ($response->getStatusCode() >= 200 && $response->getStatusCode() < 300) {
            $responseBody = $response->getContent();

            // Use insertOrIgnore to handle the race condition where two identical
            // requests pass the lookup check simultaneously. The second insert
            // silently does nothing instead of throwing a duplicate key error.
            DB::table('idempotency_keys')->insertOrIgnore([
                'key' => $key,
                'user_id' => $userId,
                'status_code' => $response->getStatusCode(),
                'response_body' => $responseBody !== '' ? $responseBody : null,
                'created_at' => now(),
            ]);
        }

        return $response;
    }
}
