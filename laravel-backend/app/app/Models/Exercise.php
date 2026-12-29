<?php

namespace App\Models;

use App\Models\Traits\Forkable;
use App\Models\Traits\HasSlug;
use App\Models\Traits\Starrable;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;
use Illuminate\Database\Eloquent\Relations\HasMany;
use Illuminate\Database\Eloquent\SoftDeletes;

class Exercise extends Model
{
    use SoftDeletes, Forkable, Starrable, HasSlug;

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
        return 'exercise';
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

    public function exerciseMuscles(): HasMany
    {
        return $this->hasMany(ExerciseMuscle::class);
    }
}
