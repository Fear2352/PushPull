<?php

namespace App\Http\Controllers;

use App\Http\Requests\ForkProgramRequest;
use App\Http\Requests\StoreProgramRequest;
use App\Http\Requests\UpdateProgramMetadataRequest;
use App\Http\Requests\UpdateProgramRequest;
use App\Http\Resources\ProgramResource;
use App\Models\Program;
use App\Models\User;
use App\Services\Commit\ProgramCommitService;
use App\Services\ForkService;
use App\Services\StarService;
use Illuminate\Http\JsonResponse;
use Illuminate\Support\Facades\Auth;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Gate;

class ProgramController extends Controller
{
    public function __construct(
        private readonly ForkService $forkService,
        private readonly StarService $starService,
        private readonly ProgramCommitService $commitService,
    ) {}

    /**
     * Create a new program owned by {user} with its initial commit.
     * {user} must be the authenticated user.
     */
    public function store(StoreProgramRequest $request, User $user): JsonResponse
    {
        if ($user->id !== (int) Auth::id()) {
            abort(403);
        }

        $validated = $request->validated();

        $program = DB::transaction(function () use ($validated, $request) {
            $program = Program::create([
                'name' => $validated['name'],
                'slug' => $request->resolvedSlug,
                'description' => $validated['description'] ?? null,
                'created_by' => Auth::id(),
                'visibility_type_id' => $validated['visibility_type_id'],
                'is_forked' => false,
                'is_library' => $validated['is_library'] ?? true,
            ]);

            $days = $validated['days'] ?? [];
            $commit = $this->commitService->createCommit(
                $program,
                Auth::id(),
                $validated['commit_name'],
                $validated['commit_message'] ?? '',
                null,
                $days,
            );

            $program->load(['creator', 'visibilityType']);
            $program->loadCount('stars');
            $program->setRelation('latestTipCommit', $commit);

            return $program;
        });

        return (new ProgramResource($program))
            ->response()
            ->setStatusCode(201);
    }

    /**
     * Get program metadata + latest tip commit.
     */
    public function show(User $user, Program $program): ProgramResource|JsonResponse
    {
        $program->load(['creator', 'visibilityType', 'forkedOrigin.creator']);
        $program->loadCount('stars');

        if (!Gate::allows('view', $program)) {
            abort(404);
        }

        $latestTip = $program->tipCommits()
            ->with(ProgramCommitService::COMMIT_EAGER_LOADS)
            ->latest()
            ->first();

        $program->setRelation('latestTipCommit', $latestTip);

        return new ProgramResource($program);
    }

    /**
     * Update program description. Owner only.
     */
    public function update(UpdateProgramRequest $request, User $user, Program $program): ProgramResource|JsonResponse
    {
        $program->load('visibilityType');

        if (!Gate::allows('view', $program)) {
            abort(404);
        }

        Gate::authorize('update', $program);

        $program->update($request->validated());
        $program->load(['creator', 'visibilityType']);
        $program->loadCount('stars');

        return new ProgramResource($program);
    }

    /**
     * Update program metadata (name, visibility, is_library). Owner only.
     *
     * Slug regeneration on rename is handled by the HasSlug trait's
     * `updating` hook. See ExerciseController::updateMetadata for the
     * full explanation.
     */
    public function updateMetadata(UpdateProgramMetadataRequest $request, User $user, Program $program): ProgramResource|JsonResponse
    {
        $program->load('visibilityType');

        if (!Gate::allows('view', $program)) {
            abort(404);
        }

        Gate::authorize('updateMetadata', $program);

        $program->update($request->validated());
        $program->load(['creator', 'visibilityType']);
        $program->loadCount('stars');

        return new ProgramResource($program);
    }

    /**
     * Soft-delete program. Owner only. Blocked if active.
     */
    public function destroy(User $user, Program $program): \Illuminate\Http\Response|JsonResponse
    {
        $program->load('visibilityType');

        if (!Gate::allows('view', $program)) {
            abort(404);
        }

        Gate::authorize('delete', $program);

        if ($program->isActive()) {
            return response()->json([
                'message' => 'Cannot delete a program that is currently active. Deactivate it first.',
            ], 409);
        }

        $this->starService->deleteAllForAsset($program);

        $program->delete();

        return response()->noContent();
    }

    /**
     * Fork a public/unlisted program.
     */
    public function fork(ForkProgramRequest $request, User $user, Program $program): JsonResponse
    {
        $program->load('visibilityType');

        if (!Gate::allows('view', $program)) {
            abort(404);
        }

        Gate::authorize('fork', $program);

        $fork = $this->forkService->forkProgram(
            $program,
            (int) Auth::id(),
            explicit: true,
            name: $request->resolvedName !== '' ? $request->resolvedName : null,
        );

        return (new ProgramResource($fork))
            ->response()
            ->setStatusCode(201);
    }

    /**
     * Star a program. Idempotent.
     */
    public function star(User $user, Program $program): JsonResponse
    {
        $program->load('visibilityType');

        if (!Gate::allows('view', $program)) {
            abort(404);
        }

        $this->starService->star($program, Auth::id());

        return response()->json(['message' => 'Program starred.'], 200);
    }

    /**
     * Unstar a program. Idempotent.
     */
    public function unstar(User $user, Program $program): JsonResponse
    {
        $program->load('visibilityType');

        if (!Gate::allows('view', $program)) {
            abort(404);
        }

        $this->starService->unstar($program, Auth::id());

        return response()->json(['message' => 'Program unstarred.'], 200);
    }
}
