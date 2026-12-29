<?php

namespace App\Services;

use App\Models\Exercise;
use App\Models\WorkoutExerciseLog;
use Illuminate\Support\Facades\DB;

class ExerciseStatsService
{
    /**
     * Get comprehensive stats for a specific exercise and user.
     *
     * Returns: volume_over_time, estimated_1rm_progression, personal_records, recent_sets.
     */
    public function getStats(int $exerciseId, int $userId, ?string $from = null, ?string $to = null): array
    {
        return [
            'volume_over_time' => $this->volumeOverTime($exerciseId, $userId, $from, $to),
            'estimated_1rm_progression' => $this->estimated1rmProgression($exerciseId, $userId, $from, $to),
            'personal_records' => $this->personalRecords($exerciseId, $userId),
            'recent_sets' => $this->recentSets($exerciseId, $userId),
        ];
    }

    /**
     * Per-exercise summary list for the stats page exercise performance section.
     *
     * Returns one row per exercise the user has logged sets against within the
     * date range (or ever if no range), sorted by total_volume DESC. Each row
     * carries the exercise identity (id, name, deleted_at, muscles with
     * engagement category) plus aggregates: total_volume, total_sets,
     * last_logged_at, best_set (heaviest weight, then most reps at that
     * weight), true_1rm (heaviest 1-rep set or null), and estimated_1rm
     * (best Epley set).
     *
     * Soft-deleted exercises are included via `withTrashed()` so the
     * frontend can render them with a muted "[deleted]" label. Only sets
     * with reps > 0 contribute — same rule as `recentSets`/`personalRecords`.
     * All weights are kg at the API boundary.
     */
    public function getSummaryForUser(int $userId, ?string $from = null, ?string $to = null): array
    {
        // Reaudit 1 L-BE5: aggregation happens in SQL so the method uses
        // bounded memory regardless of how many sets the user has logged.
        // One GROUP BY query computes scalar aggregates plus JSON-encoded
        // "best" rows via ordered ARRAY_AGG (PostgreSQL 9.4+). One further
        // query loads exercise metadata for the returned rows.
        $bindings = [$userId];
        $rangeSql = '';
        if ($from) {
            $rangeSql .= ' AND wl.performed_at >= ?';
            $bindings[] = $from;
        }
        if ($to) {
            $rangeSql .= ' AND wl.performed_at <= ?';
            $bindings[] = $to.' 23:59:59';
        }

        $sql = <<<SQL
            SELECT
              el.exercise_id,
              SUM(el.weight * el.reps) AS total_volume,
              COUNT(*) AS total_sets,
              MAX(DATE(wl.performed_at)) AS last_logged_at,
              (ARRAY_AGG(
                jsonb_build_object('weight', el.weight, 'reps', el.reps, 'date', DATE(wl.performed_at))
                ORDER BY el.weight DESC, el.reps DESC, wl.performed_at DESC
              ))[1] AS best_set,
              (ARRAY_AGG(
                jsonb_build_object('weight', el.weight, 'date', DATE(wl.performed_at))
                ORDER BY el.weight DESC, wl.performed_at DESC
              ) FILTER (WHERE el.reps = 1))[1] AS true_1rm,
              (ARRAY_AGG(
                jsonb_build_object('weight', el.weight, 'reps', el.reps, 'date', DATE(wl.performed_at))
                ORDER BY el.weight * (1 + el.reps::numeric / 30) DESC, wl.performed_at DESC
              ))[1] AS estimated_1rm_set
            FROM workout_exercise_logs el
            INNER JOIN workout_logs wl ON wl.id = el.workout_log_id
            WHERE wl.user_id = ? AND el.reps > 0{$rangeSql}
            GROUP BY el.exercise_id
            ORDER BY total_volume DESC
            SQL;

        $rows = DB::select($sql, $bindings);

        if (empty($rows)) {
            return [];
        }

        $exerciseIds = array_map(fn ($r) => (int) $r->exercise_id, $rows);

        // Include soft-deleted exercises so stats survive exercise deletion.
        // Eager-load `creator` (username only) so the per-row payload
        // can expose enough data for the frontend to build the new
        // /users/{username}/exercises/{slug}/stats detail URL without
        // a second fetch.
        $exercises = Exercise::withTrashed()
            ->whereIn('id', $exerciseIds)
            ->with([
                'creator:id,username',
                'exerciseMuscles.muscle.muscleGroup',
                'exerciseMuscles.category',
            ])
            ->get()
            ->keyBy('id');

        $summaries = [];

        foreach ($rows as $row) {
            $exercise = $exercises->get((int) $row->exercise_id);
            if (! $exercise) {
                continue; // Defensive: orphan log row shouldn't happen via FK.
            }

            $bestSet = $this->decodeAggregateJson($row->best_set);
            $trueOneRm = $this->decodeAggregateJson($row->true_1rm);
            $estimatedSet = $this->decodeAggregateJson($row->estimated_1rm_set);

            $summaries[] = [
                'exercise' => [
                    'id' => $exercise->id,
                    'name' => $exercise->name,
                    'slug' => $exercise->slug,
                    'creator' => $exercise->creator ? [
                        'username' => $exercise->creator->username,
                    ] : null,
                    'deleted_at' => $exercise->deleted_at?->toIso8601String(),
                    'muscles' => $exercise->exerciseMuscles->map(fn ($em) => [
                        'muscle_id' => $em->muscle_id,
                        'muscle_name' => $em->muscle->name,
                        'category_id' => $em->category_id,
                        'category_name' => $em->category->name,
                    ])->values()->all(),
                ],
                'total_volume' => round((float) $row->total_volume, 2),
                'total_sets' => (int) $row->total_sets,
                'last_logged_at' => $row->last_logged_at,
                'best_set' => [
                    'weight' => (float) $bestSet['weight'],
                    'reps' => (int) $bestSet['reps'],
                    'date' => $bestSet['date'],
                ],
                'true_1rm' => $trueOneRm ? [
                    'weight' => (float) $trueOneRm['weight'],
                    'reps' => 1,
                    'date' => $trueOneRm['date'],
                ] : null,
                'estimated_1rm' => [
                    'weight' => (float) $estimatedSet['weight'],
                    'reps' => (int) $estimatedSet['reps'],
                    'estimated_1rm' => round(
                        (float) $estimatedSet['weight'] * (1 + (int) $estimatedSet['reps'] / 30),
                        2,
                    ),
                    'date' => $estimatedSet['date'],
                ],
            ];
        }

        return $summaries;
    }

    /**
     * Decode a jsonb_build_object column. PostgreSQL returns jsonb as a
     * string under the default PDO driver — decode to array. Returns null
     * when the aggregate produced no row (e.g. true_1rm with no 1-rep sets).
     *
     * @return array<string, mixed>|null
     */
    private function decodeAggregateJson(mixed $value): ?array
    {
        if ($value === null) {
            return null;
        }

        if (is_array($value)) {
            return $value;
        }

        return json_decode((string) $value, true);
    }

    /**
     * Total volume (weight * reps) per day for the exercise.
     */
    private function volumeOverTime(int $exerciseId, int $userId, ?string $from, ?string $to): array
    {
        $query = WorkoutExerciseLog::query()
            ->join('workout_logs', 'workout_exercise_logs.workout_log_id', '=', 'workout_logs.id')
            ->where('workout_exercise_logs.exercise_id', $exerciseId)
            ->where('workout_logs.user_id', $userId)
            ->select(
                DB::raw('DATE(workout_logs.performed_at) as date'),
                DB::raw('SUM(workout_exercise_logs.weight * workout_exercise_logs.reps) as total_volume'),
                DB::raw('COUNT(*) as total_sets'),
            )
            ->groupBy(DB::raw('DATE(workout_logs.performed_at)'))
            ->orderBy('date', 'asc');

        if ($from) {
            $query->where('workout_logs.performed_at', '>=', $from);
        }
        if ($to) {
            $query->where('workout_logs.performed_at', '<=', $to . ' 23:59:59');
        }

        return $query->get()->map(fn ($row) => [
            'date' => $row->date,
            'total_volume' => round((float) $row->total_volume, 2),
            'total_sets' => (int) $row->total_sets,
        ])->all();
    }

    /**
     * Estimated 1RM progression over time using the Epley formula: weight * (1 + reps / 30).
     * Takes the best estimated 1RM per day.
     */
    private function estimated1rmProgression(int $exerciseId, int $userId, ?string $from, ?string $to): array
    {
        $query = WorkoutExerciseLog::query()
            ->join('workout_logs', 'workout_exercise_logs.workout_log_id', '=', 'workout_logs.id')
            ->where('workout_exercise_logs.exercise_id', $exerciseId)
            ->where('workout_logs.user_id', $userId)
            ->where('workout_exercise_logs.reps', '>', 0)
            ->select(
                DB::raw('DATE(workout_logs.performed_at) as date'),
                DB::raw('MAX(workout_exercise_logs.weight * (1 + workout_exercise_logs.reps::numeric / 30)) as estimated_1rm'),
            )
            ->groupBy(DB::raw('DATE(workout_logs.performed_at)'))
            ->orderBy('date', 'asc');

        if ($from) {
            $query->where('workout_logs.performed_at', '>=', $from);
        }
        if ($to) {
            $query->where('workout_logs.performed_at', '<=', $to . ' 23:59:59');
        }

        return $query->get()->map(fn ($row) => [
            'date' => $row->date,
            'estimated_1rm' => round((float) $row->estimated_1rm, 2),
        ])->all();
    }

    /**
     * All-time personal records for the exercise.
     * Heaviest weight, most reps at any weight, highest volume set, best estimated 1RM.
     */
    private function personalRecords(int $exerciseId, int $userId): array
    {
        $logs = WorkoutExerciseLog::query()
            ->join('workout_logs', 'workout_exercise_logs.workout_log_id', '=', 'workout_logs.id')
            ->where('workout_exercise_logs.exercise_id', $exerciseId)
            ->where('workout_logs.user_id', $userId)
            ->where('workout_exercise_logs.reps', '>', 0)
            ->select(
                'workout_exercise_logs.reps',
                'workout_exercise_logs.weight',
                DB::raw('DATE(workout_logs.performed_at) as date'),
            )
            ->get();

        if ($logs->isEmpty()) {
            return [
                'heaviest_weight' => null,
                'most_reps' => null,
                'highest_volume_set' => null,
                'best_estimated_1rm' => null,
            ];
        }

        $heaviest = $logs->sortByDesc('weight')->first();
        $mostReps = $logs->sortByDesc('reps')->first();
        $highestVolume = $logs->sortByDesc(fn ($l) => (float) $l->weight * $l->reps)->first();
        $best1rm = $logs->sortByDesc(fn ($l) => (float) $l->weight * (1 + $l->reps / 30))->first();

        return [
            'heaviest_weight' => [
                'weight' => (float) $heaviest->weight,
                'reps' => $heaviest->reps,
                'date' => $heaviest->date,
            ],
            'most_reps' => [
                'weight' => (float) $mostReps->weight,
                'reps' => $mostReps->reps,
                'date' => $mostReps->date,
            ],
            'highest_volume_set' => [
                'weight' => (float) $highestVolume->weight,
                'reps' => $highestVolume->reps,
                'volume' => round((float) $highestVolume->weight * $highestVolume->reps, 2),
                'date' => $highestVolume->date,
            ],
            'best_estimated_1rm' => [
                'weight' => (float) $best1rm->weight,
                'reps' => $best1rm->reps,
                'estimated_1rm' => round((float) $best1rm->weight * (1 + $best1rm->reps / 30), 2),
                'date' => $best1rm->date,
            ],
        ];
    }

    /**
     * Last 10 sets for the exercise.
     */
    private function recentSets(int $exerciseId, int $userId): array
    {
        return WorkoutExerciseLog::query()
            ->join('workout_logs', 'workout_exercise_logs.workout_log_id', '=', 'workout_logs.id')
            ->where('workout_exercise_logs.exercise_id', $exerciseId)
            ->where('workout_logs.user_id', $userId)
            ->select(
                'workout_exercise_logs.reps',
                'workout_exercise_logs.weight',
                'workout_exercise_logs.rir',
                'workout_exercise_logs.set_index',
                DB::raw('DATE(workout_logs.performed_at) as date'),
            )
            ->orderBy('workout_logs.performed_at', 'desc')
            ->orderBy('workout_exercise_logs.order_index', 'asc')
            ->orderBy('workout_exercise_logs.set_index', 'asc')
            ->limit(10)
            ->get()
            ->map(fn ($row) => [
                'date' => $row->date,
                'set_index' => $row->set_index,
                'reps' => $row->reps,
                'weight' => (float) $row->weight,
                'rir' => $row->rir,
            ])
            ->all();
    }
}
