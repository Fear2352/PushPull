<?php

namespace App\Http\Controllers;

use App\Http\Resources\ExerciseBundleResource;
use App\Http\Resources\ExerciseResource;
use App\Http\Resources\ProgramResource;
use App\Http\Resources\WorkoutResource;
use App\Models\Exercise;
use App\Models\ExerciseBundle;
use App\Models\Follow;
use App\Models\Program;
use App\Models\VisibilityType;
use App\Models\Workout;
use Illuminate\Http\JsonResponse;
use Illuminate\Support\Facades\Auth;
use Illuminate\Support\Facades\DB;

class FeedController extends Controller
{
    private const RESOURCE_MAP = [
        'exercise' => ExerciseResource::class,
        'exercise_bundle' => ExerciseBundleResource::class,
        'workout' => WorkoutResource::class,
        'program' => ProgramResource::class,
    ];

    public function __invoke(): JsonResponse
    {
        $userId = Auth::id();
        $perPage = min(request()->integer('per_page', 20), 100);

        $followingIds = Follow::where('follower_id', $userId)->pluck('following_id');

        if ($followingIds->isEmpty()) {
            return response()->json(['data' => [], 'next_cursor' => null, 'has_more' => false]);
        }

        $publicId = VisibilityType::where('name', 'public')->value('id');

        // Build union of all public library assets from followed users.
        // DB::table() bypasses Eloquent global scopes, so soft-deletes are filtered manually.
        $exercises = DB::table('exercises')
            ->select('id', DB::raw("'exercise' as type"), 'created_at')
            ->whereIn('created_by', $followingIds)
            ->where('visibility_type_id', $publicId)
            ->where('is_library', true)
            ->whereNull('deleted_at');

        $bundles = DB::table('exercise_bundles')
            ->select('id', DB::raw("'exercise_bundle' as type"), 'created_at')
            ->whereIn('created_by', $followingIds)
            ->where('visibility_type_id', $publicId)
            ->where('is_library', true)
            ->whereNull('deleted_at');

        $workouts = DB::table('workouts')
            ->select('id', DB::raw("'workout' as type"), 'created_at')
            ->whereIn('created_by', $followingIds)
            ->where('visibility_type_id', $publicId)
            ->where('is_library', true)
            ->whereNull('deleted_at');

        $programs = DB::table('programs')
            ->select('id', DB::raw("'program' as type"), 'created_at')
            ->whereIn('created_by', $followingIds)
            ->where('visibility_type_id', $publicId)
            ->where('is_library', true)
            ->whereNull('deleted_at');

        $union = $exercises->unionAll($bundles)->unionAll($workouts)->unionAll($programs);

        $feed = DB::query()->fromSub($union, 'feed')
            ->orderBy('created_at', 'desc')
            ->cursorPaginate($perPage);

        // Hydrate raw rows into full Eloquent models grouped by type.
        $grouped = collect($feed->items())->groupBy('type');
        $models = [];

        if ($grouped->has('exercise')) {
            $models['exercise'] = Exercise::whereIn('id', $grouped['exercise']->pluck('id'))
                ->with(['creator', 'visibilityType', 'exerciseMuscles.muscle.muscleGroup', 'exerciseMuscles.category'])
                ->withCount('stars')
                ->withIsStarred($userId)
                ->get()
                ->keyBy('id');
        }

        if ($grouped->has('exercise_bundle')) {
            $models['exercise_bundle'] = ExerciseBundle::whereIn('id', $grouped['exercise_bundle']->pluck('id'))
                ->with(['creator', 'visibilityType'])
                ->withCount('stars')
                ->withIsStarred($userId)
                ->get()
                ->keyBy('id');
        }

        if ($grouped->has('workout')) {
            $models['workout'] = Workout::whereIn('id', $grouped['workout']->pluck('id'))
                ->with(['creator', 'visibilityType'])
                ->withCount('stars')
                ->withIsStarred($userId)
                ->get()
                ->keyBy('id');
        }

        if ($grouped->has('program')) {
            $models['program'] = Program::whereIn('id', $grouped['program']->pluck('id'))
                ->with(['creator', 'visibilityType'])
                ->withCount('stars')
                ->withIsStarred($userId)
                ->get()
                ->keyBy('id');
        }

        // Map feed rows back to typed resources, preserving cursor order.
        $data = collect($feed->items())->map(function ($row) use ($models) {
            $model = $models[$row->type][$row->id] ?? null;
            if (!$model) {
                return null;
            }
            $resourceClass = self::RESOURCE_MAP[$row->type];
            return [
                'type' => $row->type,
                'created_at' => $row->created_at,
                'item' => new $resourceClass($model),
            ];
        })->filter()->values();

        // Envelope: `{data, next_cursor, has_more}` — the bespoke flat
        // cursor shape the frontend `useCursorPagination` hook +
        // `CursorPaginatedResponse<T>` TS interface read at root. NOT
        // Laravel's stock `meta.next_cursor` wrapper — keeping the
        // flat shape means the frontend hook doesn't need a custom
        // adapter. Pinned by `ApiEnvelopeContractTest::test_feed_*`.
        return response()->json([
            'data' => $data,
            'next_cursor' => $feed->nextCursor()?->encode(),
            'has_more' => $feed->hasMorePages(),
        ]);
    }
}
