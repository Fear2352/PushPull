<?php

namespace App\Policies;

use App\Models\User;
use App\Models\WorkoutLog;

class WorkoutLogPolicy
{
    public function view(User $user, WorkoutLog $workoutLog): bool
    {
        return $workoutLog->user_id === $user->id;
    }

    public function update(User $user, WorkoutLog $workoutLog): bool
    {
        return $workoutLog->user_id === $user->id;
    }

    public function delete(User $user, WorkoutLog $workoutLog): bool
    {
        return $workoutLog->user_id === $user->id;
    }
}
