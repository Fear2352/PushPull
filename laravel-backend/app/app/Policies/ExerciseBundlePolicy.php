<?php

namespace App\Policies;

use App\Models\ExerciseBundle;
use App\Models\User;

class ExerciseBundlePolicy
{
    /**
     * View: public/unlisted visible to any authenticated user, private visible to the owner only.
     * Returns false for private bundles viewed by non-owners → controller converts to 404.
     * Auth-wall unification (2026-04-28): every caller is now authenticated; nullable-$user dropped.
     */
    public function view(User $user, ExerciseBundle $bundle): bool
    {
        $visibility = $bundle->visibilityType->name;

        if ($visibility === 'public' || $visibility === 'unlisted') {
            return true;
        }

        return $bundle->isOwner($user->id);
    }

    /**
     * Update description: owner only.
     */
    public function update(User $user, ExerciseBundle $bundle): bool
    {
        return $bundle->isOwner($user->id);
    }

    /**
     * Update metadata (name, visibility, is_library): owner only.
     */
    public function updateMetadata(User $user, ExerciseBundle $bundle): bool
    {
        return $bundle->isOwner($user->id);
    }

    /**
     * Delete: owner only.
     */
    public function delete(User $user, ExerciseBundle $bundle): bool
    {
        return $bundle->isOwner($user->id);
    }

    /**
     * Create commit: owner only.
     */
    public function createCommit(User $user, ExerciseBundle $bundle): bool
    {
        return $bundle->isOwner($user->id);
    }

    /**
     * Fork: any logged-in user who can view the bundle. Cannot fork own bundle.
     */
    public function fork(User $user, ExerciseBundle $bundle): bool
    {
        if ($bundle->isOwner($user->id)) {
            return false;
        }

        $visibility = $bundle->visibilityType->name;

        return $visibility === 'public' || $visibility === 'unlisted';
    }
}
