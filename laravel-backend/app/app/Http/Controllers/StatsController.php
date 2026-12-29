<?php

namespace App\Http\Controllers;

use App\Http\Requests\ExerciseSummariesRequest;
use App\Http\Requests\MuscleVolumeRequest;
use App\Models\Exercise;
use App\Models\User;
use App\Services\ExerciseStatsService;
use App\Services\MuscleVolumeService;
use Illuminate\Http\JsonResponse;
use Illuminate\Support\Facades\Auth;
use Illuminate\Support\Facades\Gate;

class StatsController extends Controller
{
    public function __construct(
        private readonly ExerciseStatsService $exerciseStatsService,
        private readonly MuscleVolumeService $muscleVolumeService,
    ) {}

    /**
     * Per-exercise performance stats for the authenticated user.
     */
    public function exerciseStats(User $user, Exercise $exercise): JsonResponse
    {
        // Private exercises return 404 to non-creators.
        if (! Gate::allows('view', $exercise)) {
            abort(404);
        }

        $stats = $this->exerciseStatsService->getStats(
            exerciseId: $exercise->id,
            userId: Auth::id(),
            from: request('from'),
            to: request('to'),
        );

        return response()->json(['data' => $stats]);
    }

    /**
     * Per-exercise summary list for the stats page exercise performance
     * section. One row per exercise the user has logged within the optional
     * date range, sorted by total_volume DESC, including soft-deleted
     * exercises so historical stats survive exercise deletion.
     */
    public function exerciseSummaries(ExerciseSummariesRequest $request): JsonResponse
    {
        $validated = $request->validated();

        $summaries = $this->exerciseStatsService->getSummaryForUser(
            userId: Auth::id(),
            from: $validated['from'] ?? null,
            to: $validated['to'] ?? null,
        );

        return response()->json(['data' => $summaries]);
    }

    /**
     * Weighted muscle volume across all logged exercises.
     * Requires ?from= and ?to= date range.
     */
    public function muscleVolume(MuscleVolumeRequest $request): JsonResponse
    {
        $validated = $request->validated();

        $volume = $this->muscleVolumeService->getVolume(
            userId: Auth::id(),
            from: $validated['from'],
            to: $validated['to'],
        );

        return response()->json(['data' => $volume]);
    }
}
