<?php

namespace App\Http\Controllers;

use App\Http\Resources\ExerciseBundleResource;
use App\Http\Resources\ExerciseResource;
use App\Http\Resources\ProgramResource;
use App\Http\Resources\WorkoutResource;
use App\Models\Exercise;
use App\Models\ExerciseBundle;
use App\Models\Program;
use App\Models\Star;
use App\Models\Workout;
use Illuminate\Http\JsonResponse;
use Illuminate\Support\Facades\Auth;

class StarController extends Controller
{
    /**
     * Valid starrable types and their model classes.
     */
    /**
     * Morph alias → model class. Must match the morph map in AppServiceProvider.
     */
    private const TYPE_MAP = [
        'exercise' => Exercise::class,
        'exercise_bundle' => ExerciseBundle::class,
        'workout' => Workout::class,
        'program' => Program::class,
    ];

    /**
     * Morph alias → resource class for transforming results.
     */
    private const RESOURCE_MAP = [
        'exercise' => ExerciseResource::class,
        'exercise_bundle' => ExerciseBundleResource::class,
        'workout' => WorkoutResource::class,
        'program' => ProgramResource::class,
    ];

    /**
     * List all assets the authenticated user has starred.
     * Optional ?type= filter (comma-separated: exercise,workout,program,exercise_bundle).
     */
    public function index(): JsonResponse
    {
        $userId = Auth::id();

        $query = Star::where('user_id', $userId)
            ->orderBy('created_at', 'desc');

        // Filter by type(s) if provided. With enforceMorphMap, starrable_type stores aliases.
        if (request()->filled('type')) {
            $requestedTypes = explode(',', request('type'));
            $morphTypes = [];

            foreach ($requestedTypes as $type) {
                $type = trim($type);
                if (isset(self::TYPE_MAP[$type])) {
                    $morphTypes[] = $type;
                }
            }

            if (!empty($morphTypes)) {
                $query->whereIn('starrable_type', $morphTypes);
            }
        }

        $perPage = min(request()->integer('per_page', 20), 100);
        $stars = $query->paginate($perPage);

        // Group starrable IDs by morph alias for batch loading with counts.
        $grouped = collect($stars->items())->groupBy('starrable_type');
        $models = [];

        $eagerMap = [
            'exercise' => ['creator', 'visibilityType', 'exerciseMuscles.muscle.muscleGroup', 'exerciseMuscles.category'],
            'exercise_bundle' => ['creator', 'visibilityType'],
            'workout' => ['creator', 'visibilityType'],
            'program' => ['creator', 'visibilityType'],
        ];

        foreach ($eagerMap as $morphAlias => $relations) {
            if (!$grouped->has($morphAlias)) {
                continue;
            }

            $modelClass = self::TYPE_MAP[$morphAlias];
            $ids = $grouped[$morphAlias]->pluck('starrable_id');
            $loaded = $modelClass::whereIn('id', $ids)
                ->with($relations)
                ->withCount('stars')
                ->get()
                ->keyBy('id');

            // All items in a starred list are starred by the current user.
            foreach ($loaded as $model) {
                $model->setAttribute('is_starred', true);
            }

            $models[$morphAlias] = $loaded;
        }

        // Transform each starred item into its proper resource format.
        $items = $stars->getCollection()->map(function (Star $star) use ($models) {
            $model = $models[$star->starrable_type][$star->starrable_id] ?? null;

            // Skip if the asset was deleted (soft-delete makes query return null).
            if (!$model) {
                return null;
            }

            $resourceClass = self::RESOURCE_MAP[$star->starrable_type] ?? null;
            if (!$resourceClass) {
                return null;
            }

            return [
                'starred_at' => $star->created_at,
                'type' => $star->starrable_type,
                'item' => new $resourceClass($model),
            ];
        })->filter()->values();

        return response()->json([
            'data' => $items,
            'meta' => [
                'current_page' => $stars->currentPage(),
                'last_page' => $stars->lastPage(),
                'per_page' => $stars->perPage(),
                'total' => $stars->total(),
            ],
            'links' => [
                'next' => $stars->nextPageUrl(),
                'prev' => $stars->previousPageUrl(),
            ],
        ]);
    }
}
