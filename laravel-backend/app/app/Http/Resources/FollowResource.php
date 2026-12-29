<?php

namespace App\Http\Resources;

use Illuminate\Http\Request;
use Illuminate\Http\Resources\Json\JsonResource;

class FollowResource extends JsonResource
{
    public function toArray(Request $request): array
    {
        return [
            'id' => $this->id,
            'username' => $this->username,
            'created_at' => $this->pivot_created_at ?? $this->created_at,
            // Phase 65 (MT-172): true when the auth viewer follows this row's
            // user. The controller projects the EXISTS subquery only when a
            // viewer is authenticated; for guests the column is absent and we
            // default to false (the row can't be "already followed" without
            // an auth context).
            'is_following' => (bool) ($this->is_following ?? false),
        ];
    }
}
