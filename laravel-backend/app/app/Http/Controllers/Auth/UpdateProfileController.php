<?php

namespace App\Http\Controllers\Auth;

use App\Http\Controllers\Controller;
use App\Http\Requests\Auth\UpdateProfileRequest;
use App\Http\Resources\UserResource;

class UpdateProfileController extends Controller
{
    /**
     * Update the authenticated user's editable profile fields.
     *
     * Currently exposes only `bio`. Username and email are intentionally
     * read-only on the frontend and not accepted here. The route is
     * idempotent (PUT) so it does not need an Idempotency-Key.
     */
    public function __invoke(UpdateProfileRequest $request): UserResource
    {
        $user = $request->user();

        // `validated()` only contains keys the request actually sent (because
        // the rule uses `sometimes`). An empty string for bio is preserved as
        // an empty string; an explicit null clears the column.
        $user->fill($request->validated())->save();

        return new UserResource($user->fresh());
    }
}
