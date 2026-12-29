<?php

use App\Exceptions\DuplicateCommitException;
use App\Exceptions\MergeConflictException;
use App\Http\Resources\ExerciseBundleCommitResource;
use App\Http\Resources\ProgramCommitResource;
use App\Http\Resources\WorkoutCommitResource;
use App\Models\ExerciseBundleCommit;
use App\Models\ProgramCommit;
use App\Models\WorkoutCommit;
use Illuminate\Foundation\Application;
use Illuminate\Foundation\Configuration\Exceptions;
use Illuminate\Foundation\Configuration\Middleware;
use Illuminate\Http\Request;

return Application::configure(basePath: dirname(__DIR__))
    ->withRouting(
        web: __DIR__.'/../routes/web.php',
        api: __DIR__.'/../routes/api.php',
        apiPrefix: '',
        commands: __DIR__.'/../routes/console.php',
        health: '/up',
    )
    ->withMiddleware(function (Middleware $middleware): void {
        $middleware->statefulApi();
        $middleware->appendToGroup('web', \Illuminate\Session\Middleware\AuthenticateSession::class);
        $middleware->prependToGroup('api', \App\Http\Middleware\ForceJsonResponse::class);
        // Progressive rate-limiting in the Laravel layer (api_read for GET/HEAD,
        // api_write for mutations, via the 'auto' parameter). Complements the
        // per-IP nginx limits configured in nginx.conf + laravel-backend.conf.template.
        $middleware->appendToGroup('api', \App\Http\Middleware\ProgressiveThrottle::class . ':auto');
        $middleware->alias([
            'idempotent' => \App\Http\Middleware\EnsureIdempotency::class,
            'progressive' => \App\Http\Middleware\ProgressiveThrottle::class,
        ]);
    })
    ->withExceptions(function (Exceptions $exceptions): void {
        $exceptions->shouldRenderJsonWhen(fn () => true);

        $exceptions->render(function (MergeConflictException $e, Request $request) {
            return response()->json([
                'message' => $e->getMessage(),
                'conflicts' => $e->getConflicts(),
            ], 409);
        });

        $exceptions->render(function (DuplicateCommitException $e, Request $request) {
            $commit = $e->getExistingCommit();

            $resource = match (true) {
                $commit instanceof ExerciseBundleCommit => new ExerciseBundleCommitResource($commit),
                $commit instanceof WorkoutCommit => new WorkoutCommitResource($commit),
                $commit instanceof ProgramCommit => new ProgramCommitResource($commit),
            };

            return $resource->response()->setStatusCode(200);
        });
    })->create();
