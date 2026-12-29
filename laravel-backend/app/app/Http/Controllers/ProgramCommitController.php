<?php

namespace App\Http\Controllers;

use App\Http\Requests\MergeResolveProgramRequest;
use App\Http\Requests\MergeProgramRequest;
use App\Http\Requests\SquashProgramRequest;
use App\Http\Requests\StoreProgramCommitRequest;
use App\Http\Resources\ProgramCommitResource;
use App\Models\Program;
use App\Models\ProgramCommit;
use App\Models\User;
use App\Services\Commit\ProgramCommitService;
use App\Services\Merge\ProgramMergeService;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Resources\Json\AnonymousResourceCollection;
use Illuminate\Support\Facades\Auth;
use Illuminate\Support\Facades\Gate;

class ProgramCommitController extends Controller
{
    public function __construct(
        private readonly ProgramCommitService $commitService,
        private readonly ProgramMergeService $mergeService,
    ) {}

    /**
     * List commits for a program (DAG order, newest first).
     */
    public function index(User $user, Program $program): AnonymousResourceCollection
    {
        $program->load('visibilityType');

        if (!Gate::allows('view', $program)) {
            abort(404);
        }

        // MT-186 / Phase 68 — `withCount('days')` populates the
        // `days_count` magic attribute so `ProgramCommitResource` emits
        // the count in one query per page instead of N+1.
        $commits = $program->commits()
            ->with('creator')
            ->withCount('days')
            ->orderBy('created_at', 'desc')
            ->paginate(
                perPage: min(request()->integer('per_page', 20), 100),
            );

        return ProgramCommitResource::collection($commits);
    }

    /**
     * Create a new commit on a program.
     */
    public function store(StoreProgramCommitRequest $request, User $user, Program $program): JsonResponse
    {
        $program->load('visibilityType');

        if (!Gate::allows('view', $program)) {
            abort(404);
        }

        Gate::authorize('createCommit', $program);

        $validated = $request->validated();

        $commit = $this->commitService->createCommit(
            $program,
            Auth::id(),
            $validated['name'],
            $validated['message'] ?? '',
            $validated['parent_commit_id'],
            $validated['days'],
        );

        return (new ProgramCommitResource($commit))
            ->response()
            ->setStatusCode(201);
    }

    /**
     * Get a specific commit with full day/item tree.
     */
    public function show(User $user, Program $program, ProgramCommit $commit): ProgramCommitResource|JsonResponse
    {
        $program->load('visibilityType');

        if (!Gate::allows('view', $program)) {
            abort(404);
        }

        if ($commit->program_id !== $program->id) {
            abort(404);
        }

        $commit->load(ProgramCommitService::COMMIT_EAGER_LOADS);

        return new ProgramCommitResource($commit);
    }

    /**
     * Diff two commits. Returns added, removed, modified days and items by UUID.
     */
    public function diff(User $user, Program $program, ProgramCommit $commit, ProgramCommit $target): JsonResponse
    {
        $program->load('visibilityType');

        if (!Gate::allows('view', $program)) {
            abort(404);
        }

        if ($commit->program_id !== $program->id || $target->program_id !== $program->id) {
            abort(404);
        }

        // Load full day/item tree for both commits.
        $commit->load(['days.items']);
        $target->load(['days.items']);

        // Flatten both commits to UUID-keyed maps.
        $sourceDays = $this->flattenDays($commit);
        $targetDays = $this->flattenDays($target);

        // Diff days and items.
        $dayDiff = $this->computeDiff($sourceDays['days'], $targetDays['days']);
        $itemDiff = $this->computeDiff($sourceDays['items'], $targetDays['items']);

        return response()->json([
            'data' => [
                'source_commit_id' => $commit->id,
                'target_commit_id' => $target->id,
                'days' => $dayDiff,
                'items' => $itemDiff,
            ],
        ]);
    }

    /**
     * Merge two commits.
     */
    public function merge(MergeProgramRequest $request, User $user, Program $program): JsonResponse
    {
        $program->load('visibilityType');

        if (!Gate::allows('view', $program)) {
            abort(404);
        }

        Gate::authorize('createCommit', $program);

        $validated = $request->validated();

        [$commit, $wasFastForward] = $this->mergeService->merge(
            $program,
            $validated['target_commit_id'],
            $validated['source_commit_id'],
            Auth::id(),
            squash: $validated['squash'] ?? false,
        );

        return (new ProgramCommitResource($commit))
            ->response()
            ->setStatusCode($wasFastForward ? 200 : 201);
    }

    /**
     * Submit resolved conflicts and create the merge commit.
     */
    public function mergeResolve(MergeResolveProgramRequest $request, User $user, Program $program): JsonResponse
    {
        $program->load('visibilityType');

        if (!Gate::allows('view', $program)) {
            abort(404);
        }

        Gate::authorize('createCommit', $program);

        $validated = $request->validated();

        $commit = $this->mergeService->mergeResolve(
            $program,
            $validated['target_commit_id'],
            $validated['source_commit_id'],
            Auth::id(),
            $validated['days'],
        );

        return (new ProgramCommitResource($commit))
            ->response()
            ->setStatusCode(201);
    }

    /**
     * Squash a range of commits. Owner only.
     */
    public function squash(SquashProgramRequest $request, User $user, Program $program): ProgramCommitResource|JsonResponse
    {
        $program->load('visibilityType');

        if (!Gate::allows('view', $program)) {
            abort(404);
        }

        Gate::authorize('delete', $program);

        $validated = $request->validated();

        $commit = $this->mergeService->squash(
            $program,
            $validated['from_commit_id'],
            $validated['to_commit_id'],
        );

        return new ProgramCommitResource($commit);
    }

    /**
     * Flatten a commit's days and items into UUID-keyed maps for diffing.
     */
    private function flattenDays(ProgramCommit $commit): array
    {
        $days = [];
        $items = [];

        foreach ($commit->days as $day) {
            $days[$day->uuid] = [
                'day_index' => $day->day_index,
                'is_rest_day' => $day->is_rest_day,
            ];

            foreach ($day->items as $item) {
                $items[$item->uuid] = [
                    'parent_day_uuid' => $day->uuid,
                    'workout_commit_id' => $item->workout_commit_id,
                    'workout_modifier_json' => $item->workout_modifier_json,
                ];
            }
        }

        return ['days' => $days, 'items' => $items];
    }

    /**
     * Compute diff between two UUID-keyed maps.
     */
    private function computeDiff(array $sourceMap, array $targetMap): array
    {
        $added = [];
        $removed = [];
        $modified = [];
        $unchanged = [];

        foreach ($sourceMap as $uuid => $sourceVal) {
            if (!isset($targetMap[$uuid])) {
                $removed[] = array_merge(['uuid' => $uuid], $sourceVal);
            }
        }

        foreach ($targetMap as $uuid => $targetVal) {
            if (!isset($sourceMap[$uuid])) {
                $added[] = array_merge(['uuid' => $uuid], $targetVal);
            } elseif ($sourceMap[$uuid] !== $targetVal) {
                $modified[] = [
                    'uuid' => $uuid,
                    'from' => $sourceMap[$uuid],
                    'to' => $targetVal,
                ];
            } else {
                $unchanged[] = array_merge(['uuid' => $uuid], $targetVal);
            }
        }

        return [
            'added' => $added,
            'removed' => $removed,
            'modified' => $modified,
            'unchanged' => $unchanged,
        ];
    }
}
