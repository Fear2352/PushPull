<?php

namespace App\Exceptions;

use Illuminate\Database\Eloquent\Model;
use RuntimeException;

class DuplicateCommitException extends RuntimeException
{
    public function __construct(
        private readonly Model $existingCommit,
    ) {
        parent::__construct('A commit with this hash already exists.');
    }

    public function getExistingCommit(): Model
    {
        return $this->existingCommit;
    }
}
