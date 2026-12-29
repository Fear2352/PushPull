<?php

namespace App\Http\Controllers;

use App\Http\Requests\SearchUsersRequest;
use App\Http\Resources\UserProfileResource;
use App\Models\User;
use App\Models\VisibilityType;
use Illuminate\Http\Resources\Json\AnonymousResourceCollection;
use Illuminate\Support\Facades\Auth;

class UserController extends Controller
{
    public function index(SearchUsersRequest $request): AnonymousResourceCollection
    {
        $users = User::where('username', 'ilike', '%' . $request->validated('search') . '%')
            ->orderBy('username')
            ->paginate(
                perPage: min($request->integer('per_page', 20), 100),
            );

        return UserProfileResource::collection($users);
    }

    public function show(string $username): UserProfileResource
    {
        // Auth-wall unification (2026-04-28): the route is auth:sanctum-gated,
        // so $authUser is never null. The library-count closures used to carry
        // a `! $authUser ||` branch for the anonymous-viewer case; that branch
        // is gone — the only question now is "is the viewer the profile owner?".
        $authUser = Auth::user();

        // Resolve the public visibility id up front. The library-asset
        // counts below mirror the list-endpoint filter: own-profile
        // viewers see every library asset; everyone else sees public
        // library assets only. Resolving the id once keeps the
        // `withCount` closures pure-Eloquent (no inner lookups per
        // relation).
        $publicVisibilityId = VisibilityType::where('name', 'public')
            ->value('id');

        $user = User::where('username', $username)
            ->withCount([
                'followers',
                'following',
                'exercises as exercise_count' => function ($query) use (
                    $authUser,
                    $publicVisibilityId,
                    $username
                ) {
                    $query->where('is_library', true);
                    if ($authUser->username !== $username) {
                        $query->where('visibility_type_id', $publicVisibilityId);
                    }
                },
                'bundles as exercise_bundle_count' => function ($query) use (
                    $authUser,
                    $publicVisibilityId,
                    $username
                ) {
                    $query->where('is_library', true);
                    if ($authUser->username !== $username) {
                        $query->where('visibility_type_id', $publicVisibilityId);
                    }
                },
                'workouts as workout_count' => function ($query) use (
                    $authUser,
                    $publicVisibilityId,
                    $username
                ) {
                    $query->where('is_library', true);
                    if ($authUser->username !== $username) {
                        $query->where('visibility_type_id', $publicVisibilityId);
                    }
                },
                'programs as program_count' => function ($query) use (
                    $authUser,
                    $publicVisibilityId,
                    $username
                ) {
                    $query->where('is_library', true);
                    if ($authUser->username !== $username) {
                        $query->where('visibility_type_id', $publicVisibilityId);
                    }
                },
            ])
            ->firstOrFail();

        $user->is_following = $user->followers()
            ->where('follower_id', $authUser->id)
            ->exists();

        return new UserProfileResource($user);
    }
}
