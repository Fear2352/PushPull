<?php

namespace App\Services;

use App\Models\WorkoutExerciseLog;
use Illuminate\Support\Facades\DB;

class MuscleVolumeService
{
    /**
     * Engagement weighting by category name.
     */
    private const ENGAGEMENT_WEIGHTS = [
        'primary' => 1.0,
        'secondary' => 0.5,
        'stabilizer' => 0.25,
    ];

    /**
     * Calculate weighted and raw muscle volume for a user within a date range.
     *
     * Volume = weight * reps per set, distributed to muscles by engagement weight.
     *
     * Returns:
     *   {
     *     "muscle_volumes": [ { muscle_id, muscle_name, muscle_display_name,
     *                           muscle_group_id, muscle_group_name,
     *                           muscle_group_display_name, svg_region_id,
     *                           weighted_volume, raw_volume } ... ],
     *     "group_volumes":  [ { muscle_group_id, muscle_group_name,
     *                           muscle_group_display_name, svg_region_id,
     *                           weighted_volume, raw_volume } ... ],
     *   }
     *
     * Group volume is derived via SUM(per_muscle_volume) GROUP BY
     * muscle_group_id — atomic muscles stay the unit of truth and the
     * engagement weights are applied at the per-muscle stage.
     */
    public function getVolume(int $userId, string $from, string $to): array
    {
        // Join exercise logs -> workout logs (user + date filter)
        // -> exercise_muscle -> muscles -> muscle_groups + category.
        $rows = WorkoutExerciseLog::query()
            ->join('workout_logs', 'workout_exercise_logs.workout_log_id', '=', 'workout_logs.id')
            ->join('exercise_muscle', 'workout_exercise_logs.exercise_id', '=', 'exercise_muscle.exercise_id')
            ->join('muscles', 'exercise_muscle.muscle_id', '=', 'muscles.id')
            ->join('muscle_groups', 'muscles.muscle_group_id', '=', 'muscle_groups.id')
            ->join('category', 'exercise_muscle.category_id', '=', 'category.id')
            ->where('workout_logs.user_id', $userId)
            ->where('workout_logs.performed_at', '>=', $from)
            ->where('workout_logs.performed_at', '<=', $to . ' 23:59:59')
            ->select(
                'muscles.id as muscle_id',
                'muscles.name as muscle_name',
                'muscles.display_name as muscle_display_name',
                'muscle_groups.id as muscle_group_id',
                'muscle_groups.name as muscle_group_name',
                'muscle_groups.display_name as muscle_group_display_name',
                'muscle_groups.svg_region_id as svg_region_id',
                'muscle_groups.sort_order as group_sort_order',
                'category.name as category_name',
                DB::raw('SUM(workout_exercise_logs.weight * workout_exercise_logs.reps) as raw_volume'),
            )
            // Postgres treats functionally-dependent non-aggregated columns
            // as group-by-safe when the table's primary key is in the GROUP BY
            // (SQL:1999 functional-dependency rule). `muscles.id` and
            // `muscle_groups.id` below carry `muscles.name` / `.display_name`
            // / `muscle_groups.name` / `.display_name` / `.svg_region_id` /
            // `.sort_order`; they stay in SELECT without appearing here.
            // Reaudit Features 01–09 / M3 trimmed `muscle_groups.svg_region_id`
            // + `muscle_groups.sort_order` from this list — the rest of the
            // redundancy is kept as deliberate readability parity with SELECT.
            ->groupBy(
                'muscles.id',
                'muscles.name',
                'muscles.display_name',
                'muscle_groups.id',
                'muscle_groups.name',
                'muscle_groups.display_name',
                'category.name',
            )
            ->get();

        $muscleData = [];
        $groupData = [];

        foreach ($rows as $row) {
            $muscleId = $row->muscle_id;
            $groupId = $row->muscle_group_id;
            $rawVolume = (float) $row->raw_volume;
            $weight = self::ENGAGEMENT_WEIGHTS[$row->category_name] ?? 0;
            $weightedVolume = $rawVolume * $weight;

            if (!isset($muscleData[$muscleId])) {
                $muscleData[$muscleId] = [
                    'muscle_id' => $muscleId,
                    'muscle_name' => $row->muscle_name,
                    'muscle_display_name' => $row->muscle_display_name,
                    'muscle_group_id' => $groupId,
                    'muscle_group_name' => $row->muscle_group_name,
                    'muscle_group_display_name' => $row->muscle_group_display_name,
                    'svg_region_id' => $row->svg_region_id,
                    'weighted_volume' => 0,
                    'raw_volume' => 0,
                    '_group_sort_order' => (int) $row->group_sort_order,
                ];
            }

            $muscleData[$muscleId]['weighted_volume'] += $weightedVolume;
            $muscleData[$muscleId]['raw_volume'] += $rawVolume;

            if (!isset($groupData[$groupId])) {
                $groupData[$groupId] = [
                    'muscle_group_id' => $groupId,
                    'muscle_group_name' => $row->muscle_group_name,
                    'muscle_group_display_name' => $row->muscle_group_display_name,
                    'svg_region_id' => $row->svg_region_id,
                    'weighted_volume' => 0,
                    'raw_volume' => 0,
                    '_sort_order' => (int) $row->group_sort_order,
                ];
            }

            $groupData[$groupId]['weighted_volume'] += $weightedVolume;
            $groupData[$groupId]['raw_volume'] += $rawVolume;
        }

        $muscleVolumes = collect($muscleData)
            ->map(function ($m) {
                unset($m['_group_sort_order']);
                $m['weighted_volume'] = round($m['weighted_volume'], 2);
                $m['raw_volume'] = round($m['raw_volume'], 2);
                return $m;
            })
            ->sortBy([['muscle_group_id', 'asc'], ['muscle_id', 'asc']])
            ->values()
            ->all();

        $groupVolumes = collect($groupData)
            ->sortBy('_sort_order')
            ->map(function ($g) {
                unset($g['_sort_order']);
                $g['weighted_volume'] = round($g['weighted_volume'], 2);
                $g['raw_volume'] = round($g['raw_volume'], 2);
                return $g;
            })
            ->values()
            ->all();

        return [
            'muscle_volumes' => $muscleVolumes,
            'group_volumes' => $groupVolumes,
        ];
    }
}
