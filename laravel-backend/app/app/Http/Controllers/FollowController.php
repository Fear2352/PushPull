<?php

namespace App\Http\Controllers;

use App\Http\Resources\FollowResource;
use App\Models\Follow;
use App\Models\User;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Resources\Json\AnonymousResourceCollection;
use Illuminate\Support\Facades\Auth;

class FollowController extends Controller
{
    public function store(string $username): JsonResponse
    {
        $target = User::where('username', $username)->firstOrFail();

        if ($target->id === Auth::id()) {
            return response()->json(['message' => 'You cannot follow yourself.'], 422);
        }

        Follow::firstOrCreate([
            'follower_id' => Auth::id(),
            'following_id' => $target->id,
        ]);

        return response()->json(['message' => 'Following ' . $target->username . '.'], 200);
    }

    public function destroy(string $username): JsonResponse
    {
        $target = User::where('username', $username)->firstOrFail();

        Follow::where('follower_id', Auth::id())
            ->where('following_id', $target->id)
            ->delete();

        return response()->json(['message' => 'Unfollowed ' . $target->username . '.'], 200);
    }

    public function followers(string $username): AnonymousResourceCollection
    {
        $user = User::where('username', $username)->firstOrFail();

        $query = User::query()
            ->select('users.*')
            ->whereIn('id', function ($query) use ($user) {
                $query->select('follower_id')
                    ->from('follows')
                    ->where('following_id', $user->id);
            })
            ->orderBy('username');

        $this->withViewerFollowState($query);

        $followers = $query->paginate(
            perPage: min(request()->integer('per_page', 20), 100),
        );

        return FollowResource::collection($followers);
    }

    public function following(string $username): AnonymousResourceCollection
    {
        $user = User::where('username', $username)->firstOrFail();

        $query = User::query()
            ->select('users.*')
            ->whereIn('id', function ($query) use ($user) {
                $query->select('following_id')
                    ->from('follows')
                    ->where('follower_id', $user->id);
            })
            ->orderBy('username');

        $this->withViewerFollowState($query);

        $following = $query->paginate(
            perPage: min(request()->integer('per_page', 20), 100),
        );

        return FollowResource::collection($following);
    }

    /**
     * Project a per-row `is_following` boolean onto a `users` query — true
     * when the auth viewer follows the row's user. Auth-wall unification
     * (2026-04-28): the route is auth:sanctum-gated, so `$viewer` is always
     * present; the previous nullable-viewer skip branch is removed.
     */
    private function withViewerFollowState(\Illuminate\Database\Eloquent\Builder $query): void
    {
        $viewer = Auth::user();

        $query->selectRaw(
            'EXISTS (SELECT 1 FROM follows WHERE follows.following_id = users.id AND follows.follower_id = ?) AS is_following',
            [$viewer->id]
        );
    }
}
