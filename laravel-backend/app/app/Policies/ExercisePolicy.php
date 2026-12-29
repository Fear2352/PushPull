<?php

namespace App\Policies;

use App\Models\Exercise;
use App\Models\User;

class ExercisePolicy
{
    /**
     * View: public/unlisted visible to any authenticated user, private visible to creator only.
     * Returns false for private exercises viewed by non-creators → controller converts to 404.
     * Auth-wall unification (2026-04-28): the route layer guarantees a logged-in user, so the
     * nullable-$user branch is gone — every caller has an identity.
     */
    public function view(User $user, Exercise $exercise): bool
    {
        $visibility = $exercise->visibilityType->name;

        if ($visibility === 'public' || $visibility === 'unlisted') {
            return true;
        }

        // Private: creator only. Return false → controller converts to 404.
        return $user->id === $exercise->created_by;
    }

    /**
     * Update description: creator only. update() and updateMetadata()
     * collapse to the same check; the split exists to keep the API
     * contract uniform across all four repo types.
     */
    public function update(User $user, Exercise $exercise): bool
    {
        return $user->id === $exercise->created_by;
    }

    /**
     * Update metadata (name, visibility, is_library): creator only.
     */
    public function updateMetadata(User $user, Exercise $exercise): bool
    {
        return $user->id === $exercise->created_by;
    }

    public function delete(User $user, Exercise $exercise): bool
    {
        return $user->id === $exercise->created_by;
    }

    /**
     * Fork: any logged-in user who can view the exercise.
     * Cannot fork your own exercise.
     */
    public function fork(User $user, Exercise $exercise): bool
    {
        if ($user->id === $exercise->created_by) {
            return false;
        }

        $visibility = $exercise->visibilityType->name;

        return $visibility === 'public' || $visibility === 'unlisted';
    }
}
