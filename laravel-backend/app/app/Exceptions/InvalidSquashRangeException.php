<?php

namespace App\Exceptions;

use Symfony\Component\HttpKernel\Exception\HttpException;

class InvalidSquashRangeException extends HttpException
{
    public function __construct(string $message = 'The specified commit range is not a valid linear path for squashing.')
    {
        parent::__construct(422, $message);
    }
}
