<?php

namespace App\Http\Controllers;

use App\Http\Resources\Export\ExportExerciseBundleResource;
use App\Http\Resources\Export\ExportExerciseResource;
use App\Http\Resources\Export\ExportProgramResource;
use App\Http\Resources\Export\ExportWorkoutLogResource;
use App\Http\Resources\Export\ExportWorkoutResource;
use App\Models\Exercise;
use App\Models\ExerciseBundle;
use App\Models\Program;
use App\Models\User;
use App\Models\Workout;
use App\Models\WorkoutLog;
use App\Services\Commit\ExerciseBundleCommitService;
use App\Services\Commit\ProgramCommitService;
use App\Services\Commit\WorkoutCommitService;
use Illuminate\Http\JsonResponse;
use Illuminate\Support\Facades\Auth;
use Illuminate\Support\Facades\Gate;

/**
 * Export endpoints — `delete_account.md` Phase C neutral schema rework
 * (2026-04-25). Every method emits the `{export_version, exported_at,
 * asset_type, data}` envelope around an `Export*Resource` payload that
 * has been scrubbed of identifiers, creator info, timestamps, slugs,
 * and commit hashes.
 *
 * Per-asset endpoints emit `commits[]` (full history) — the per-commit
 * `?commit_id` filter remains supported for surgical export of a single
 * commit. The profile-bundle endpoint composes all five per-asset shapes
 * into a single JSON file scoped to the authed user.
 *
 * Filenames use `slug + date` (per-asset) or `username + date` (profile)
 * — never internal IDs.
 */
class ExportController extends Controller
{
    private const EXPORT_VERSION = '1';

    public function exercise(User $user, Exercise $exercise): JsonResponse
    {
        $exercise->load([
            'visibilityType',
            'exerciseMuscles.muscle.muscleGroup',
            'exerciseMuscles.category',
        ]);

        if (! Gate::allows('view', $exercise)) {
            abort(404);
        }

        return $this->exportResponse(
            'exercise',
            new ExportExerciseResource($exercise),
            "exercise-{$exercise->slug}-".now()->format('Y-m-d').'.json',
        );
    }

    public function exerciseBundle(User $user, ExerciseBundle $bundle): JsonResponse
    {
        if (! Gate::allows('view', $bundle)) {
            abort(404);
        }

        $bundle->load(['visibilityType']);

        $commitsQuery = $this->scopedCommitsQuery($bundle, request('commit_id'));
        if ($commitsQuery === null) {
            abort(404, 'No commits found for this exercise bundle.');
        }
        $bundle->setRelation(
            'commits',
            $commitsQuery->with(ExerciseBundleCommitService::COMMIT_EAGER_LOADS)->get(),
        );

        return $this->exportResponse(
            'exercise_bundle',
            new ExportExerciseBundleResource($bundle),
            "exercise-bundle-{$bundle->slug}-".now()->format('Y-m-d').'.json',
        );
    }

    public function workout(User $user, Workout $workout): JsonResponse
    {
        if (! Gate::allows('view', $workout)) {
            abort(404);
        }

        $workout->load(['visibilityType']);

        $commitsQuery = $this->scopedCommitsQuery($workout, request('commit_id'));
        if ($commitsQuery === null) {
            abort(404, 'No commits found for this workout.');
        }
        $workout->setRelation(
            'commits',
            $commitsQuery->with(WorkoutCommitService::commitEagerLoads())->get(),
        );

        return $this->exportResponse(
            'workout',
            new ExportWorkoutResource($workout),
            "workout-{$workout->slug}-".now()->format('Y-m-d').'.json',
        );
    }

    public function program(User $user, Program $program): JsonResponse
    {
        if (! Gate::allows('view', $program)) {
            abort(404);
        }

        $program->load(['visibilityType']);

        $commitsQuery = $this->scopedCommitsQuery($program, request('commit_id'));
        if ($commitsQuery === null) {
            abort(404, 'No commits found for this program.');
        }

        $program->setRelation(
            'commits',
            $commitsQuery
                ->with(array_merge(ProgramCommitService::COMMIT_EAGER_LOADS, [
                    'days.items.workoutCommit' => fn ($q) => $q->with(WorkoutCommitService::commitEagerLoads()),
                    'days.items.workoutCommit.workout.visibilityType',
                ]))
                ->get(),
        );

        return $this->exportResponse(
            'program',
            new ExportProgramResource($program),
            "program-{$program->slug}-".now()->format('Y-m-d').'.json',
        );
    }

    public function workoutLogs(): JsonResponse
    {
        $validated = request()->validate([
            'from' => ['required', 'date_format:Y-m-d'],
            'to' => ['required', 'date_format:Y-m-d', 'after_or_equal:from'],
        ]);

        $logs = WorkoutLog::where('user_id', Auth::id())
            ->where('performed_at', '>=', $validated['from'])
            ->where('performed_at', '<=', $validated['to'].' 23:59:59')
            ->with([
                'workoutCommit' => fn ($q) => $q->with(WorkoutCommitService::commitEagerLoads()),
                'workoutCommit.workout.visibilityType',
                'exerciseLogs.exercise.visibilityType',
                'exerciseLogs.exercise.exerciseMuscles.muscle.muscleGroup',
                'exerciseLogs.exercise.exerciseMuscles.category',
            ])
            ->orderBy('performed_at', 'desc')
            ->get();

        return $this->exportResponse(
            'workout_logs',
            ExportWorkoutLogResource::collection($logs),
            "workout-logs-{$validated['from']}-to-{$validated['to']}.json",
        );
    }

    /**
     * `GET /user/me/export` — profile bundle (`delete_account.md` Phase C.3).
     *
     * Composes every owned exercise / bundle / workout / program / log into
     * a single JSON file. Synchronous response — typical user payloads land
     * in the low-hundreds-of-KB range and finish in well under the request
     * timeout. If telemetry shows long requests later, escalate to a
     * background-job + emailed-link pattern.
     */
    public function userBundle(): JsonResponse
    {
        $user = Auth::user();

        $exercises = $user->exercises()
            ->with(['visibilityType', 'exerciseMuscles.muscle.muscleGroup', 'exerciseMuscles.category'])
            ->get();

        $bundles = $user->bundles()
            ->with(['visibilityType', 'commits' => fn ($q) => $q->with(ExerciseBundleCommitService::COMMIT_EAGER_LOADS)])
            ->get();

        $workouts = $user->workouts()
            ->with(['visibilityType', 'commits' => fn ($q) => $q->with(WorkoutCommitService::commitEagerLoads())])
            ->get();

        $programs = $user->programs()
            ->with([
                'visibilityType',
                'commits' => fn ($q) => $q->with(array_merge(
                    ProgramCommitService::COMMIT_EAGER_LOADS,
                    [
                        'days.items.workoutCommit' => fn ($q2) => $q2->with(WorkoutCommitService::commitEagerLoads()),
                        'days.items.workoutCommit.workout.visibilityType',
                    ],
                )),
            ])
            ->get();

        $logs = WorkoutLog::where('user_id', $user->id)
            ->with([
                'workoutCommit' => fn ($q) => $q->with(WorkoutCommitService::commitEagerLoads()),
                'workoutCommit.workout.visibilityType',
                'exerciseLogs.exercise.visibilityType',
                'exerciseLogs.exercise.exerciseMuscles.muscle.muscleGroup',
                'exerciseLogs.exercise.exerciseMuscles.category',
            ])
            ->orderBy('performed_at', 'desc')
            ->get();

        $bundle = [
            'export_version' => self::EXPORT_VERSION,
            'exported_at' => now()->toIso8601String(),
            'username_at_export' => $user->username,
            'exercises' => ExportExerciseResource::collection($exercises)->toArray(request()),
            'exercise_bundles' => ExportExerciseBundleResource::collection($bundles)->toArray(request()),
            'workouts' => ExportWorkoutResource::collection($workouts)->toArray(request()),
            'programs' => ExportProgramResource::collection($programs)->toArray(request()),
            'workout_logs' => ExportWorkoutLogResource::collection($logs)->toArray(request()),
        ];

        return response()->json($bundle)
            ->header(
                'Content-Disposition',
                'attachment; filename="pushpull-export-'.$user->username.'-'.now()->format('Y-m-d').'.json"',
            );
    }

    /**
     * Pin to a single commit if `?commit_id=` is supplied, else return the
     * full ordered commit history. Returns null when the repo has no
     * commits (controller maps to 404).
     */
    private function scopedCommitsQuery($repo, ?string $commitId)
    {
        if ($commitId !== null) {
            $query = $repo->commits()->where('id', $commitId);
            if (! $query->exists()) {
                return null;
            }
            return $query;
        }

        if (! $repo->commits()->exists()) {
            return null;
        }
        return $repo->commits();
    }

    /**
     * Wrap a payload in the neutral export envelope and attach the
     * `Content-Disposition: attachment` header so the browser triggers
     * a download instead of rendering the JSON inline.
     */
    private function exportResponse(string $assetType, mixed $data, string $filename): JsonResponse
    {
        $envelope = [
            'export_version' => self::EXPORT_VERSION,
            'exported_at' => now()->toIso8601String(),
            'asset_type' => $assetType,
            'data' => $data,
        ];

        return response()->json($envelope)
            ->header('Content-Disposition', 'attachment; filename="'.$filename.'"');
    }
}
