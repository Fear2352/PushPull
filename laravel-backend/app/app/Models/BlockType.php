<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;

class BlockType extends Model
{
    protected $fillable = ['name', 'is_default'];

    protected $casts = [
        'is_default' => 'boolean',
    ];
}
