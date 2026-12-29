<?php

namespace App\Http\Controllers;

use App\Http\Requests\ScheduleRequest;
use App\Http\Requests\StoreActiveProgramRequest;
use App\Http\Requests\TodayRequest;
use App\Http\Requests\UpdateActiveProgramRequest;
use App\Http\Resources\ActiveProgramResource;
use App\Http\Resources\ScheduleDayResource;
use App\Models\ProgramCommit;
use App\Models\ProgramDay;
use App\Models\UserActiveProgram;
use App\Services\AutoForkService;
use App\Services\Commit\WorkoutCommitService;
use App\Services\ProgramPositionService;
use App\Services\WorkoutModifierService;
use Carbon\Carbon;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Resources\Json\AnonymousResourceCollection;
use Illuminate\Support\Facades\Auth;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Gate;

class ActiveProgramController extends Controller
{
    public function __construct(
        private readonly ProgramPositionService $positionService,
        private readonly WorkoutModifierService $modifierService,
        private readonly AutoForkService $autoForkService,
    ) {}

    /**
     * List the authenticated user's active programs with current position.
     */
    public function index(): AnonymousResourceCollection
    {
        $userId = Auth::id();

        $activePrograms = UserActiveProgram::where('user_id', $userId)
            ->with(['programCommit.program.creator'])
            ->orderBy('created_at', 'desc')
            ->paginate(
                perPage: min(request()->integer('per_page', 20), 100),
            );

        // Reaudit 1 L-BE4: batch-preload totalDays for every page item in
        // a single query instead of N per-row lookups.
        $commitIds = $activePrograms->pluck('program_commit_id')->unique()->all();
        $totalDaysMap = $this->positionService->getTotalDaysBatch($commitIds);

        foreach ($activePrograms as $ap) {
            $this->enrichWithPosition($ap, $totalDaysMap[$ap->program_commit_id] ?? 0);
        }

        return ActiveProgramResource::collection($activePrograms);
    }

    /**
     * Activate a program (pin to a specific commit).
     */
    public function store(StoreActiveProgramRequest $request): JsonResponse
    {
        $validated = $request->validated();

        // Verify the user can view the program this commit belongs to.
        $programCommit = ProgramCommit::with('program.visibilityType')
            ->findOrFail($validated['program_commit_id']);

        $program = $programCommit->program;

        // Program could be null if soft-deleted.
        if (!$program || !Gate::allows('view', $program)) {
            abort(404);
        }

        $activeProgram = DB::transaction(function () use ($validated, $program) {
            // Auto-fork cross-owner program ref before persisting
            // (Phase H.4). `ForkService::forkProgram` recursively forks
            // referenced workouts + their exercises, so the resulting
            // active_program record anchors to a fully-owned tree.
            $programCommitId = $this->autoForkProgramCommitId(
                $validated['program_commit_id'],
                $program,
                Auth::id(),
            );

            return UserActiveProgram::create([
                'user_id' => Auth::id(),
                'program_commit_id' => $programCommitId,
                'start_date' => $validated['start_date'],
                'end_date' => $validated['end_date'] ?? null,
                'repeat_forever' => $validated['repeat_forever'] ?? false,
            ]);
        });

        $activeProgram->load(['programCommit.program.creator']);
        $this->enrichWithPosition($activeProgram);

        return (new ActiveProgramResource($activeProgram))
            ->response()
            ->setStatusCode(201);
    }

    /**
     * Auto-fork the parent program of a `program_commit_id` if the
     * caller doesn't own it (Phase H.4.2). Returns the (potentially
     * remapped) commit id to persist.
     *
     * `ForkService::forkProgram` (via
     * `AutoForkService::findOrCreateImplicitFork`) recursively forks
     * referenced workouts + their exercises, so a single call sets up
     * the entire tree. Decision 8 (ratified 2026-04-24) extends this
     * invariant to activation — every stored
     * `user_active_programs.program_commit_id` references a program
     * the caller owns.
     */
    private function autoForkProgramCommitId(int $commitId, \App\Models\Program $program, int $userId): int
    {
        if ($program->isOwner($userId)) {
            return $commitId;
        }

        /** @var \App\Models\Program $fork */
        $fork = $this->autoForkService->findOrCreateImplicitFork($program, $userId);
        $tip = $fork->tipCommits()->latest()->first();
        if (!$tip) {
            // Defensive: a fork should always have a tip commit.
            abort(422, 'Auto-forked program has no tip commit. Please retry.');
        }
        return $tip->id;
    }

    /**
     * Get a single active program with current position.
     */
    public function show(UserActiveProgram $activeProgram): ActiveProgramResource|JsonResponse
    {
        if (!Gate::allows('view', $activeProgram)) {
            abort(404);
        }

        $activeProgram->load(['programCommit.program.creator']);
        $this->enrichWithPosition($activeProgram);

        return new ActiveProgramResource($activeProgram);
    }

    /**
     * Update an active program (end_date, repeat_forever).
     */
    public function update(UpdateActiveProgramRequest $request, UserActiveProgram $activeProgram): ActiveProgramResource|JsonResponse
    {
        if (!Gate::allows('update', $activeProgram)) {
            abort(404);
        }

        $validated = $request->validated();

        // Validate end_date is after start_date if provided.
        if (isset($validated['end_date']) && $validated['end_date'] !== null) {
            $endDate = Carbon::parse($validated['end_date']);
            if ($endDate->lt($activeProgram->start_date)) {
                return response()->json([
                    'message' => 'The end date must be on or after the start date.',
                ], 422);
            }
        }

        $activeProgram->update($validated);
        $activeProgram->load(['programCommit.program.creator']);
        $this->enrichWithPosition($activeProgram);

        return new ActiveProgramResource($activeProgram);
    }

    /**
     * Deactivate (hard delete) an active program.
     */
    public function destroy(UserActiveProgram $activeProgram): \Illuminate\Http\Response|JsonResponse
    {
        if (!Gate::allows('delete', $activeProgram)) {
            abort(404);
        }

        $activeProgram->delete();

        return response()->noContent();
    }

    /**
     * Get today's prescribed workout(s) with modifiers applied.
     *
     * Accepts an optional `?date=YYYY-MM-DD` query parameter so the
     * browser can pass its local date instead of using the server's
     * UTC clock (Reaudit 1 L-BE3).
     */
    public function today(TodayRequest $request, UserActiveProgram $activeProgram): JsonResponse
    {
        if (!Gate::allows('view', $activeProgram)) {
            abort(404);
        }

        $date = $request->filled('date')
            ? Carbon::parse($request->validated('date'))
            : Carbon::today();

        $day = $this->positionService->getDayForDate($activeProgram, $date);

        if ($day === null) {
            // Frontend Zod union variant `TodayWorkoutResponseSchema`
            // "complete" branch requires `{date, day_index: null, day: null,
            // message}`. The pre-MT-187 controller emitted only `{message,
            // day: null}`, missing both `date` and `day_index`, so the union
            // failed and `ApiShapeError` fired on every request to a program
            // past `total_days` (or before `start_date`, or past `end_date`).
            // Key order matches the union declaration.
            return response()->json([
                'date' => $date->toDateString(),
                'day_index' => null,
                'day' => null,
                'message' => 'No workout scheduled for today. The program may be complete.',
            ]);
        }

        // Load items with full workout commit data for modifier application.
        $day->load([
            'items.workoutCommit' => function ($query) {
                $query->with(WorkoutCommitService::commitEagerLoads());
            },
            'items.workoutCommit.workout.creator',
        ]);

        // Apply modifiers to each item's workout.
        $items = $day->items->map(function ($item) {
            $result = [
                'uuid' => $item->uuid,
                'workout_commit_id' => $item->workout_commit_id,
                'workout_modifier_json' => $item->workout_modifier_json,
                'workout_commit' => null,
            ];

            if ($item->workoutCommit) {
                $commit = $item->workoutCommit;

                // Build block tree from the workout commit.
                $blockTree = $this->buildBlockTree($commit);

                // Apply modifiers.
                $modifiedTree = $this->modifierService->apply($blockTree, $item->workout_modifier_json);

                $result['workout_commit'] = [
                    'id' => $commit->id,
                    'name' => $commit->name,
                    'hash' => $commit->hash,
                    'workout_id' => $commit->workout_id,
                    'workout_name' => $commit->workout?->name,
                    'workout_slug' => $commit->workout?->slug,
                    'workout_creator' => $commit->workout?->creator ? [
                        'id' => $commit->workout->creator->id,
                        'username' => $commit->workout->creator->username,
                    ] : null,
                    'blocks' => $modifiedTree,
                ];
            }

            return $result;
        });

        return response()->json([
            'date' => $date->toDateString(),
            'day_index' => $day->day_index,
            'is_rest_day' => $day->is_rest_day,
            'items' => $items,
        ]);
    }

    /**
     * Get the schedule for a single active program within a date range.
     */
    public function schedule(ScheduleRequest $request, UserActiveProgram $activeProgram): JsonResponse
    {
        if (!Gate::allows('view', $activeProgram)) {
            abort(404);
        }

        $from = Carbon::parse($request->validated('from'));
        $to = Carbon::parse($request->validated('to'));

        $schedule = $this->positionService->getSchedule($activeProgram, $from, $to);

        // Eager-load items for non-null days.
        $this->eagerLoadScheduleDays($schedule);

        return response()->json([
            'data' => ScheduleDayResource::collection(collect($schedule)),
        ]);
    }

    /**
     * Get the aggregate schedule across ALL active programs for the authenticated user.
     */
    public function aggregateSchedule(ScheduleRequest $request): JsonResponse
    {
        $from = Carbon::parse($request->validated('from'));
        $to = Carbon::parse($request->validated('to'));

        $activePrograms = UserActiveProgram::where('user_id', Auth::id())
            ->with('programCommit.program.creator')
            ->get();

        $allScheduleEntries = [];

        foreach ($activePrograms as $ap) {
            $schedule = $this->positionService->getSchedule($ap, $from, $to);

            foreach ($schedule as &$entry) {
                $entry['active_program_id'] = $ap->id;
                $entry['program_name'] = $ap->programCommit?->program?->name;
            }

            $allScheduleEntries = array_merge($allScheduleEntries, $schedule);
        }

        // Sort by date.
        usort($allScheduleEntries, fn ($a, $b) => strcmp($a['date'], $b['date']));

        // Eager-load items for non-null days.
        $this->eagerLoadScheduleDays($allScheduleEntries);

        return response()->json([
            'data' => ScheduleDayResource::collection(collect($allScheduleEntries)),
        ]);
    }

    /**
     * Enrich an active program with position metadata.
     *
     * The optional `$preloadedTotalDays` short-circuits the per-row
     * `getTotalDays` query when the caller has already batched lookups
     * upfront (Reaudit 1 L-BE4).
     */
    private function enrichWithPosition(UserActiveProgram $activeProgram, ?int $preloadedTotalDays = null): void
    {
        $totalDays = $preloadedTotalDays
            ?? $this->positionService->getTotalDays($activeProgram->program_commit_id);
        $dayIndex = $this->positionService->calculateDayIndex($activeProgram, Carbon::today(), $totalDays);

        $activeProgram->total_days = $totalDays;
        $activeProgram->current_day_index = $dayIndex;
        $activeProgram->is_complete = !$activeProgram->repeat_forever && $dayIndex === null && Carbon::today()->gte($activeProgram->start_date);
    }

    /**
     * Build a plain array block tree from a WorkoutCommit for modifier application.
     */
    private function buildBlockTree($commit): array
    {
        $topLevelBlocks = $commit->blocks
            ->whereNull('parent_block_id')
            ->sortBy('order_index')
            ->values();

        return $topLevelBlocks->map(fn ($block) => $this->blockToArray($block))->all();
    }

    /**
     * Convert a WorkoutBlock model to a plain array (recursive).
     */
    private function blockToArray($block): array
    {
        $result = [
            'uuid' => $block->uuid,
            'block_type_id' => $block->block_type_id,
            'block_type' => $block->relationLoaded('blockType') ? $block->blockType->name : null,
            'order_index' => $block->order_index,
            'sets' => $block->sets,
            'rest_after_round_seconds' => $block->rest_after_round_seconds,
        ];

        if ($block->relationLoaded('exercises')) {
            $result['exercises'] = $block->exercises
                ->sortBy('order_index')
                ->values()
                ->map(fn ($exercise) => [
                    'uuid' => $exercise->uuid,
                    'order_index' => $exercise->order_index,
                    'target_rep_range_min' => $exercise->target_rep_range_min,
                    'target_rep_range_max' => $exercise->target_rep_range_max,
                    'exercise' => $exercise->relationLoaded('exercise') && $exercise->exercise ? [
                        'id' => $exercise->exercise->id,
                        'name' => $exercise->exercise->name,
                        'creator' => $exercise->exercise->relationLoaded('creator') ? [
                            'id' => $exercise->exercise->creator->id,
                            'username' => $exercise->exercise->creator->username,
                        ] : null,
                        'muscles' => $exercise->exercise->relationLoaded('exerciseMuscles')
                            ? $exercise->exercise->exerciseMuscles->map(fn ($em) => [
                                'muscle_id' => $em->muscle_id,
                                'muscle_name' => $em->relationLoaded('muscle') ? $em->muscle->name : null,
                                'category_id' => $em->category_id,
                                'category_name' => $em->relationLoaded('category') ? $em->category->name : null,
                            ])->all()
                            : [],
                    ] : null,
                ])->all();
        }

        if ($block->relationLoaded('childBlocks')) {
            $result['children'] = $block->childBlocks
                ->sortBy('order_index')
                ->values()
                ->map(fn ($child) => $this->blockToArray($child))
                ->all();
        }

        return $result;
    }

    /**
     * Eager-load items with workout commit relations on schedule day entries.
     */
    private function eagerLoadScheduleDays(array &$schedule): void
    {
        // Collect all unique ProgramDay IDs that need items loaded.
        $dayIds = [];
        foreach ($schedule as $entry) {
            if ($entry['day'] !== null && !$entry['day']->relationLoaded('items')) {
                $dayIds[] = $entry['day']->id;
            }
        }

        if (empty($dayIds)) {
            return;
        }

        // Batch load items for all days.
        $days = ProgramDay::whereIn('id', array_unique($dayIds))
            ->with([
                'items.workoutCommit.workout.creator',
                'items.workoutCommit.creator',
            ])
            ->get()
            ->keyBy('id');

        // Replace day references with eager-loaded versions.
        foreach ($schedule as &$entry) {
            if ($entry['day'] !== null && isset($days[$entry['day']->id])) {
                $entry['day'] = $days[$entry['day']->id];
            }
        }
    }
}
