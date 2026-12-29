<?php

namespace App\Http\Controllers;

use App\Http\Requests\StoreWorkoutLogRequest;
use App\Http\Requests\UpdateWorkoutLogRequest;
use App\Http\Resources\WorkoutLogResource;
use App\Models\WorkoutCommit;
use App\Models\WorkoutExerciseLog;
use App\Models\WorkoutLog;
use App\Services\AutoForkService;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Resources\Json\AnonymousResourceCollection;
use Illuminate\Support\Facades\Auth;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Gate;

class WorkoutLogController extends Controller
{
    public function __construct(
        private readonly AutoForkService $autoForkService,
    ) {}


    private const LOG_EAGER_LOADS = [
        'workoutCommit.workout.creator',
        'exerciseLogs.exercise.creator',
        'exerciseLogs.exercise.exerciseMuscles.muscle.muscleGroup',
        'exerciseLogs.exercise.exerciseMuscles.category',
    ];

    /**
     * List the authenticated user's workout logs with optional date/exercise filtering.
     */
    public function index(): AnonymousResourceCollection
    {
        $userId = Auth::id();

        $query = WorkoutLog::where('user_id', $userId)
            ->with(self::LOG_EAGER_LOADS);

        // Date range filtering.
        if (request()->filled('from')) {
            $query->where('performed_at', '>=', request('from'));
        }
        if (request()->filled('to')) {
            $query->where('performed_at', '<=', request('to') . ' 23:59:59');
        }

        // Exercise filter: show logs that contain sets for a specific exercise.
        if (request()->filled('exercise_id')) {
            $exerciseIds = array_map('intval', explode(',', request('exercise_id')));
            $query->whereHas('exerciseLogs', function ($q) use ($exerciseIds) {
                $q->whereIn('exercise_id', $exerciseIds);
            });
        }

        $logs = $query->orderBy('performed_at', 'desc')
            ->paginate(
                perPage: min(request()->integer('per_page', 20), 100),
            );

        return WorkoutLogResource::collection($logs);
    }

    /**
     * Log a workout session with optional exercise sets.
     */
    public function store(StoreWorkoutLogRequest $request): JsonResponse
    {
        $validated = $request->validated();

        // If user_active_program_id is provided, verify ownership.
        if (!empty($validated['user_active_program_id'])) {
            $activeProgram = \App\Models\UserActiveProgram::find($validated['user_active_program_id']);
            if (!$activeProgram || $activeProgram->user_id !== Auth::id()) {
                abort(422, 'The selected active program does not belong to you.');
            }
        }

        $log = DB::transaction(function () use ($validated) {
            // Auto-fork cross-owner refs before persisting (Phase H.4).
            // Remaps workout_commit_id + any log exercise_ids to the
            // caller's forks so the log never references another
            // user's asset.
            $validated = $this->autoForkLogRefs($validated, Auth::id());

            $log = WorkoutLog::create([
                'user_id' => Auth::id(),
                'workout_commit_id' => $validated['workout_commit_id'] ?? null,
                'user_active_program_id' => $validated['user_active_program_id'] ?? null,
                'performed_at' => $validated['performed_at'],
                'notes' => $validated['notes'] ?? null,
                'rpe' => $validated['rpe'] ?? null,
            ]);

            if (!empty($validated['exercises'])) {
                $now = now();
                $rows = array_map(fn (array $e) => [
                    'workout_log_id' => $log->id,
                    'workout_block_exercise_uuid' => $e['workout_block_exercise_uuid'] ?? null,
                    'exercise_id' => $e['exercise_id'],
                    'order_index' => $e['order_index'],
                    'set_index' => $e['set_index'],
                    'reps' => $e['reps'],
                    'weight' => $e['weight'],
                    'rir' => $e['rir'] ?? null,
                    'created_at' => $now,
                    'updated_at' => $now,
                ], $validated['exercises']);

                WorkoutExerciseLog::insert($rows);
            }

            return $log;
        });

        $log->load(self::LOG_EAGER_LOADS);

        return (new WorkoutLogResource($log))
            ->response()
            ->setStatusCode(201);
    }

    /**
     * Resolve the per-user `user_log_index` from the URL to the underlying
     * WorkoutLog scoped to the auth user. Misses 404 (not 403) so the
     * presence of another user's log at the same index can't be enumerated.
     */
    private function resolveLog(int $logIndex): WorkoutLog
    {
        return WorkoutLog::where('user_id', Auth::id())
            ->where('user_log_index', $logIndex)
            ->firstOrFail();
    }

    /**
     * Get a single workout log with exercise entries.
     */
    public function show(int $logIndex): WorkoutLogResource|JsonResponse
    {
        $log = $this->resolveLog($logIndex);

        // Defense in depth — resolveLog already enforces ownership, but the
        // policy stays so internal admin tooling that may resolve logs
        // through the model directly still goes through the same gate.
        if (!Gate::allows('view', $log)) {
            abort(404);
        }

        $log->load(self::LOG_EAGER_LOADS);

        return new WorkoutLogResource($log);
    }

    /**
     * Update workout log metadata.
     */
    public function update(UpdateWorkoutLogRequest $request, int $logIndex): WorkoutLogResource|JsonResponse
    {
        $log = $this->resolveLog($logIndex);

        if (!Gate::allows('update', $log)) {
            abort(404);
        }

        $validated = $request->validated();

        // If user_active_program_id is being changed, verify ownership.
        if (array_key_exists('user_active_program_id', $validated) && $validated['user_active_program_id'] !== null) {
            $activeProgram = \App\Models\UserActiveProgram::find($validated['user_active_program_id']);
            if (!$activeProgram || $activeProgram->user_id !== Auth::id()) {
                abort(422, 'The selected active program does not belong to you.');
            }
        }

        DB::transaction(function () use (&$validated, $log) {
            // If update changes workout_commit_id to a cross-owner ref,
            // auto-fork the workout and remap before writing (Phase H.4).
            // Exercise_ids on WorkoutExerciseLog rows are immutable via
            // update (UpdateWorkoutLogRequest only touches log metadata),
            // so only the workout_commit_id branch applies here.
            $validated = $this->autoForkLogRefs($validated, Auth::id());
            $log->update($validated);
        });

        $log->load(self::LOG_EAGER_LOADS);

        return new WorkoutLogResource($log);
    }

    /**
     * Auto-fork cross-owner workout + exercise refs on a log payload
     * (Phase H.4). If the log cites a cross-owner `workout_commit_id`,
     * implicit-fork the parent workout (recursive — exercises too) and
     * remap to the fork's tip commit. If the log has exercise entries
     * citing cross-owner `exercise_id`s, auto-fork those too. The
     * exercise fork map from the workout fork is threaded into the
     * log-level exercise remap so duplicate cross-owner exercises
     * between the workout commit and the log don't double-fork.
     *
     * Runs inside the caller's `DB::transaction` — fresh implicit
     * forks and the log row land atomically.
     */
    private function autoForkLogRefs(array $validated, int $userId): array
    {
        $exerciseForkMap = [];

        if (!empty($validated['workout_commit_id'])) {
            $commit = WorkoutCommit::with('workout')->find($validated['workout_commit_id']);
            if ($commit && $commit->workout && !$commit->workout->isOwner($userId)) {
                $fork = $this->autoForkService->findOrCreateImplicitForkedWorkout(
                    $commit->workout,
                    $userId,
                    $exerciseForkMap,
                );
                $tip = $fork->tipCommits()->latest()->first();
                if ($tip) {
                    $validated['workout_commit_id'] = $tip->id;
                }
            }
        }

        if (!empty($validated['exercises'])) {
            $ids = array_column($validated['exercises'], 'exercise_id');
            $this->autoForkService->buildExerciseForkMap(array_values(array_unique($ids)), $userId, $exerciseForkMap);
            $validated['exercises'] = array_map(function (array $ex) use ($exerciseForkMap) {
                if (isset($exerciseForkMap[$ex['exercise_id']])) {
                    $ex['exercise_id'] = $exerciseForkMap[$ex['exercise_id']];
                }
                return $ex;
            }, $validated['exercises']);
        }

        return $validated;
    }

    /**
     * Delete a workout log (cascades to exercise logs via DB).
     */
    public function destroy(int $logIndex): \Illuminate\Http\Response|JsonResponse
    {
        $log = $this->resolveLog($logIndex);

        if (!Gate::allows('delete', $log)) {
            abort(404);
        }

        $log->delete();

        return response()->noContent();
    }

    /**
     * Calendar view: dates with workout counts for the authenticated user.
     */
    public function calendar(): JsonResponse
    {
        $userId = Auth::id();

        $query = WorkoutLog::where('user_id', $userId)
            ->select(
                DB::raw('DATE(performed_at) as date'),
                DB::raw('COUNT(*) as count'),
            )
            ->groupBy(DB::raw('DATE(performed_at)'))
            ->orderBy('date', 'desc');

        // Date range filtering.
        if (request()->filled('from')) {
            $query->where('performed_at', '>=', request('from'));
        }
        if (request()->filled('to')) {
            $query->where('performed_at', '<=', request('to') . ' 23:59:59');
        }

        $days = $query->get();

        return response()->json([
            'data' => $days->map(fn ($day) => [
                'date' => $day->date,
                'count' => (int) $day->count,
            ]),
        ]);
    }
}
