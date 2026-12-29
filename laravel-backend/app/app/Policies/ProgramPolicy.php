<?php

namespace App\Policies;

use App\Models\Program;
use App\Models\User;

class ProgramPolicy
{
    /**
     * View: public/unlisted visible to any authenticated user, private visible to the owner only.
     * Returns false for private programs viewed by non-owners -> controller converts to 404.
     * Auth-wall unification (2026-04-28): every caller is now authenticated; nullable-$user dropped.
     */
    public function view(User $user, Program $program): bool
    {
        $visibility = $program->visibilityType->name;

        if ($visibility === 'public' || $visibility === 'unlisted') {
            return true;
        }

        return $program->isOwner($user->id);
    }

    /**
     * Update description: owner only.
     */
    public function update(User $user, Program $program): bool
    {
        return $program->isOwner($user->id);
    }

    /**
     * Update metadata (name, visibility, is_library): owner only.
     */
    public function updateMetadata(User $user, Program $program): bool
    {
        return $program->isOwner($user->id);
    }

    /**
     * Delete: owner only.
     */
    public function delete(User $user, Program $program): bool
    {
        return $program->isOwner($user->id);
    }

    /**
     * Create commit: owner only.
     */
    public function createCommit(User $user, Program $program): bool
    {
        return $program->isOwner($user->id);
    }

    /**
     * Fork: any logged-in user who can view the program. Cannot fork own program.
     */
    public function fork(User $user, Program $program): bool
    {
        if ($program->isOwner($user->id)) {
            return false;
        }

        $visibility = $program->visibilityType->name;

        return $visibility === 'public' || $visibility === 'unlisted';
    }
}
