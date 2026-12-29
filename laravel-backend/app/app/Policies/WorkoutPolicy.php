<?php

namespace App\Policies;

use App\Models\User;
use App\Models\Workout;

class WorkoutPolicy
{
    /**
     * View: public/unlisted visible to any authenticated user, private visible to the owner only.
     * Returns false for private workouts viewed by non-owners → controller converts to 404.
     * Auth-wall unification (2026-04-28): every caller is now authenticated; nullable-$user dropped.
     */
    public function view(User $user, Workout $workout): bool
    {
        $visibility = $workout->visibilityType->name;

        if ($visibility === 'public' || $visibility === 'unlisted') {
            return true;
        }

        return $workout->isOwner($user->id);
    }

    /**
     * Update description: owner only.
     */
    public function update(User $user, Workout $workout): bool
    {
        return $workout->isOwner($user->id);
    }

    /**
     * Update metadata (name, visibility, is_library): owner only.
     */
    public function updateMetadata(User $user, Workout $workout): bool
    {
        return $workout->isOwner($user->id);
    }

    /**
     * Delete: owner only.
     */
    public function delete(User $user, Workout $workout): bool
    {
        return $workout->isOwner($user->id);
    }

    /**
     * Create commit: owner only.
     */
    public function createCommit(User $user, Workout $workout): bool
    {
        return $workout->isOwner($user->id);
    }

    /**
     * Fork: any logged-in user who can view the workout. Cannot fork own workout.
     */
    public function fork(User $user, Workout $workout): bool
    {
        if ($workout->isOwner($user->id)) {
            return false;
        }

        $visibility = $workout->visibilityType->name;

        return $visibility === 'public' || $visibility === 'unlisted';
    }
}
