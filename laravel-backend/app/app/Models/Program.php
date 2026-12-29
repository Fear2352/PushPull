<?php

namespace App\Models;

use App\Models\Traits\Forkable;
use App\Models\Traits\HasCommits;
use App\Models\Traits\HasSlug;
use App\Models\Traits\Starrable;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;
use Illuminate\Database\Eloquent\Relations\HasMany;
use Illuminate\Database\Eloquent\SoftDeletes;
use Illuminate\Support\Facades\DB;

class Program extends Model
{
    use SoftDeletes, HasCommits, Forkable, Starrable, HasSlug;

    protected $fillable = [
        'name',
        'slug',
        'description',
        'created_by',
        'visibility_type_id',
        'is_forked',
        'forked_origin_id',
        'is_library',
    ];

    public function repoSlugType(): string
    {
        return 'program';
    }

    protected function casts(): array
    {
        return [
            'is_forked' => 'boolean',
            'is_library' => 'boolean',
        ];
    }

    public function creator(): BelongsTo
    {
        return $this->belongsTo(User::class, 'created_by');
    }

    public function visibilityType(): BelongsTo
    {
        return $this->belongsTo(VisibilityType::class);
    }

    public function commits(): HasMany
    {
        return $this->hasMany(ProgramCommit::class);
    }

    public function isOwner(int $userId): bool
    {
        return $this->created_by === $userId;
    }

    /**
     * Check if this program has any active users (referenced in user_active_programs).
     */
    public function isActive(): bool
    {
        return DB::table('user_active_programs')
            ->whereIn('program_commit_id', $this->commits()->select('id'))
            ->exists();
    }
}
