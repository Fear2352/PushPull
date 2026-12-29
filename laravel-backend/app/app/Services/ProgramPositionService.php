<?php

namespace App\Services;

use App\Models\ProgramCommit;
use App\Models\ProgramDay;
use App\Models\UserActiveProgram;
use Carbon\Carbon;
use Illuminate\Support\Facades\Log;

class ProgramPositionService
{
    /**
     * Get the program day for today.
     * Returns null if the program is complete (past end, non-repeating).
     */
    public function getToday(UserActiveProgram $activeProgram): ?ProgramDay
    {
        return $this->getDayForDate($activeProgram, Carbon::today());
    }

    /**
     * Get the program day for a specific date.
     * Returns null if the date is before start, after end (non-repeating), or no days in commit.
     *
     * **Tolerant read for MT-165:** if `program_commit_days` contains
     * multiple rows with the same `(program_commit_id, day_index)` —
     * the corrupt-merge artifact this code path was previously
     * vulnerable to — we deterministically pick the oldest row by
     * `id ASC` and emit a `Log::warning` so post-fix audits can spot
     * any commits the data-fix migration missed. New corrupt rows can
     * no longer be written (`ProgramMergeService::renumberDayIndices`,
     * vcs_engine_fixes.md Phase B).
     */
    public function getDayForDate(UserActiveProgram $activeProgram, Carbon $date): ?ProgramDay
    {
        $dayIndex = $this->calculateDayIndex($activeProgram, $date);

        if ($dayIndex === null) {
            return null;
        }

        $candidates = ProgramDay::where('program_commit_id', $activeProgram->program_commit_id)
            ->where('day_index', $dayIndex)
            ->orderBy('id')
            ->get();

        if ($candidates->count() > 1) {
            Log::warning('Tolerant read: duplicate program_commit_days row encountered', [
                'program_commit_id' => $activeProgram->program_commit_id,
                'day_index' => $dayIndex,
                'count' => $candidates->count(),
            ]);
        }

        return $candidates->first();
    }

    /**
     * Get the schedule for a date range.
     * Returns an array of [date => ProgramDay|null] entries.
     * Max range: 6 months (183 days).
     */
    public function getSchedule(UserActiveProgram $activeProgram, Carbon $from, Carbon $to): array
    {
        $totalDays = $this->getTotalDays($activeProgram->program_commit_id);

        if ($totalDays === 0) {
            return [];
        }

        // Pre-load all days for this commit, indexed by day_index.
        // **Tolerant read for MT-165:** order by `id ASC` first so the
        // manual `keyBy`-equivalent loop deterministically keeps the
        // oldest row when duplicates exist; the prior `->keyBy(...)`
        // call clobbered earlier rows with later ones, producing
        // non-deterministic schedule contents on corrupt commits.
        $rows = ProgramDay::where('program_commit_id', $activeProgram->program_commit_id)
            ->orderBy('id')
            ->get();

        $daysByIndex = collect();
        $duplicateLog = [];
        foreach ($rows as $row) {
            if ($daysByIndex->has($row->day_index)) {
                $duplicateLog[$row->day_index] = ($duplicateLog[$row->day_index] ?? 1) + 1;
                continue;
            }
            $daysByIndex->put($row->day_index, $row);
        }
        if (!empty($duplicateLog)) {
            Log::warning('Tolerant read: duplicate program_commit_days during schedule build', [
                'program_commit_id' => $activeProgram->program_commit_id,
                'collisions' => $duplicateLog,
            ]);
        }

        $schedule = [];
        $current = $from->copy();

        while ($current->lte($to)) {
            $dayIndex = $this->calculateDayIndex($activeProgram, $current, $totalDays);

            $schedule[] = [
                'date' => $current->toDateString(),
                'day_index' => $dayIndex,
                'day' => $dayIndex !== null ? ($daysByIndex->get($dayIndex) ?? null) : null,
            ];

            $current->addDay();
        }

        return $schedule;
    }

    /**
     * Calculate the day_index for a given date within an active program.
     *
     * Returns null when:
     *   (a) the date is before `start_date`,
     *   (b) the date is after `end_date` (when set),
     *   (c) the date is past `start_date + totalDays - 1` AND no `end_date`
     *       is set AND `repeat_forever` is false (linear walk completes),
     *   (d) the program commit has zero days.
     *
     * Bounded cycling (Phase 69 / MT-188): when `end_date` is set and
     * `repeat_forever` is false, the program cycles inside
     * `[start_date, end_date]` rather than completing at `totalDays`. The
     * `end_date` upper-bound check above already gates the outer window.
     * `repeat_forever=true` continues to short-circuit to indefinite
     * cycling regardless of `end_date`.
     */
    public function calculateDayIndex(UserActiveProgram $activeProgram, Carbon $date, ?int $totalDays = null): ?int
    {
        $startDate = $activeProgram->start_date;

        // Before start date — no day.
        if ($date->lt($startDate)) {
            return null;
        }

        // After end date (if set) — no day.
        if ($activeProgram->end_date !== null && $date->gt($activeProgram->end_date)) {
            return null;
        }

        $totalDays ??= $this->getTotalDays($activeProgram->program_commit_id);

        if ($totalDays === 0) {
            return null;
        }

        $daysElapsed = $startDate->diffInDays($date);

        if ($activeProgram->repeat_forever) {
            return $daysElapsed % $totalDays;
        }

        // Past the linear walk's natural end.
        if ($daysElapsed >= $totalDays) {
            // Bounded cycling — when an end_date is set, treat it as a
            // target and cycle the program inside [start_date, end_date].
            // End_date null means "linear, done after one cycle" (the
            // original status quo).
            if ($activeProgram->end_date !== null) {
                return $daysElapsed % $totalDays;
            }
            return null;
        }

        return $daysElapsed;
    }

    /**
     * Get the total number of days in a program commit's snapshot.
     * This is the count of distinct day_index values (max day_index + 1).
     *
     * **Tolerant read for MT-165:** uses
     * `COUNT(DISTINCT day_index)` (interpreted as "how many distinct
     * positions can a user land on") instead of the prior
     * `MAX(day_index) + 1`. The two are equal when rows are
     * contiguous; on a corrupt-merge commit with duplicate rows they
     * still agree (duplicates reuse the same `day_index`). This
     * reformulation also defends against post-renumber gaps if a
     * future cascade ever leaves a hole.
     */
    public function getTotalDays(int $programCommitId): int
    {
        return (int) ProgramDay::where('program_commit_id', $programCommitId)
            ->distinct('day_index')
            ->count('day_index');
    }

    /**
     * Batched version of `getTotalDays` — returns a map of
     * `[programCommitId => totalDays]` in a single query. Used by
     * `ActiveProgramController::index` to avoid an N+1 (Reaudit 1 L-BE4).
     *
     * Same tolerant-read contract as `getTotalDays` — counts distinct
     * `day_index` values per commit (MT-165, Phase D.1.2).
     *
     * @param  array<int>  $programCommitIds
     * @return array<int, int>
     */
    public function getTotalDaysBatch(array $programCommitIds): array
    {
        if (empty($programCommitIds)) {
            return [];
        }

        $countByCommit = ProgramDay::whereIn('program_commit_id', $programCommitIds)
            ->selectRaw('program_commit_id, COUNT(DISTINCT day_index) as total_days')
            ->groupBy('program_commit_id')
            ->pluck('total_days', 'program_commit_id');

        $result = [];
        foreach ($programCommitIds as $id) {
            $result[$id] = (int) ($countByCommit->get($id) ?? 0);
        }

        return $result;
    }
}
