<?php

namespace App\Services;

use App\Models\Star;
use Illuminate\Database\Eloquent\Model;

class StarService
{
    /**
     * Star an asset. Idempotent — returns existing star if already starred.
     */
    public function star(Model $starrable, int $userId): Star
    {
        return $starrable->stars()->firstOrCreate([
            'user_id' => $userId,
        ]);
    }

    /**
     * Unstar an asset. Idempotent — no-op if not starred.
     */
    public function unstar(Model $starrable, int $userId): void
    {
        $starrable->stars()->where('user_id', $userId)->delete();
    }

    /**
     * Delete all star records for an asset (used when the asset is deleted).
     */
    public function deleteAllForAsset(Model $starrable): void
    {
        $starrable->stars()->delete();
    }
}
