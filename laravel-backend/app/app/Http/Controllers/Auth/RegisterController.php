<?php

namespace App\Http\Controllers\Auth;

use App\Http\Controllers\Controller;
use App\Http\Requests\Auth\RegisterRequest;
use App\Http\Resources\UserResource;
use App\Models\User;
use Illuminate\Auth\Events\Registered;
use Illuminate\Http\JsonResponse;
use Illuminate\Support\Facades\Auth;

class RegisterController extends Controller
{
    public function __invoke(RegisterRequest $request): JsonResponse
    {
        // `terms_accepted` is a transient validation-only field — its
        // presence is the whole point of the check; we persist the
        // moment of acceptance rather than the boolean itself.
        $payload = $request->safe()->except('terms_accepted');
        $payload['terms_accepted_at'] = now();

        $user = User::create($payload);

        event(new Registered($user));

        Auth::login($user);

        return (new UserResource($user))
            ->response()
            ->setStatusCode(201);
    }
}
