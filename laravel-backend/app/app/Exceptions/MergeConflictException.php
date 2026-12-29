<?php

namespace App\Exceptions;

use Symfony\Component\HttpKernel\Exception\HttpException;

class MergeConflictException extends HttpException
{
    protected array $conflicts;

    public function __construct(array $conflicts, string $message = 'Merge conflicts detected. Please resolve the conflicts and try again.')
    {
        $this->conflicts = $conflicts;
        parent::__construct(409, $message);
    }

    public function getConflicts(): array
    {
        return $this->conflicts;
    }
}
