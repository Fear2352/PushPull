<?php

namespace App\Policies;

use App\Models\User;
use App\Models\UserActiveProgram;

class ActiveProgramPolicy
{
    /**
     * View: own active programs only.
     */
    public function view(User $user, UserActiveProgram $activeProgram): bool
    {
        return $activeProgram->user_id === $user->id;
    }

    /**
     * Update: own active programs only.
     */
    public function update(User $user, UserActiveProgram $activeProgram): bool
    {
        return $activeProgram->user_id === $user->id;
    }

    /**
     * Delete (deactivate): own active programs only.
     */
    public function delete(User $user, UserActiveProgram $activeProgram): bool
    {
        return $activeProgram->user_id === $user->id;
    }
}
