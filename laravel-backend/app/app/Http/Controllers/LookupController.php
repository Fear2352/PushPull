<?php

namespace App\Http\Controllers;

use App\Http\Resources\BlockTypeResource;
use App\Http\Resources\CategoryResource;
use App\Http\Resources\MuscleGroupResource;
use App\Http\Resources\MuscleResource;
use App\Http\Resources\VisibilityTypeResource;
use App\Models\BlockType;
use App\Models\Category;
use App\Models\Muscle;
use App\Models\MuscleGroup;
use App\Models\VisibilityType;
use Illuminate\Http\Request;
use Illuminate\Http\Resources\Json\AnonymousResourceCollection;

class LookupController extends Controller
{
    /**
     * List atomic muscles. By default returns every muscle with its
     * muscle group snippet embedded. Optional `?group=<name>` filters
     * to one group (case-insensitive match on muscle_groups.name).
     */
    public function muscles(Request $request): AnonymousResourceCollection
    {
        $query = Muscle::query()
            ->with('muscleGroup')
            ->join('muscle_groups', 'muscles.muscle_group_id', '=', 'muscle_groups.id')
            ->orderBy('muscle_groups.sort_order')
            ->orderBy('muscles.sort_order')
            ->orderBy('muscles.name')
            ->select('muscles.*');

        $group = trim((string) $request->query('group', ''));
        if ($group !== '') {
            $query->whereHas('muscleGroup', function ($q) use ($group) {
                $q->whereRaw('LOWER(name) = ?', [strtolower($group)]);
            });
        }

        return MuscleResource::collection($query->get());
    }

    /**
     * List muscle groups — parent tier of the muscle hierarchy. Drives
     * the body heatmap on the stats page (one SVG region per group) and
     * the "Select whole group" shortcut in the exercise muscle picker.
     */
    public function muscleGroups(): AnonymousResourceCollection
    {
        return MuscleGroupResource::collection(
            MuscleGroup::query()->orderBy('sort_order')->get()
        );
    }

    public function categories(): AnonymousResourceCollection
    {
        return CategoryResource::collection(Category::all());
    }

    public function blockTypes(): AnonymousResourceCollection
    {
        return BlockTypeResource::collection(BlockType::all());
    }

    public function visibilityTypes(): AnonymousResourceCollection
    {
        return VisibilityTypeResource::collection(VisibilityType::all());
    }
}
