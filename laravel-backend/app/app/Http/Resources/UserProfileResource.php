<?php

namespace App\Http\Resources;

use Illuminate\Http\Request;
use Illuminate\Http\Resources\Json\JsonResource;

class UserProfileResource extends JsonResource
{
    public function toArray(Request $request): array
    {
        return [
            'id' => $this->id,
            'username' => $this->username,
            'bio' => $this->bio,
            'created_at' => $this->created_at,
            'exercise_count' => $this->when(isset($this->exercise_count), $this->exercise_count, 0),
            'exercise_bundle_count' => $this->when(isset($this->exercise_bundle_count), $this->exercise_bundle_count, 0),
            'workout_count' => $this->when(isset($this->workout_count), $this->workout_count, 0),
            'program_count' => $this->when(isset($this->program_count), $this->program_count, 0),
            'follower_count' => $this->followers_count ?? 0,
            'following_count' => $this->following_count ?? 0,
            'is_following' => $this->when(isset($this->is_following), (bool) $this->is_following),
        ];
    }
}
