<?php

namespace App\Services;

class WorkoutModifierService
{
    /**
     * Valid modifier targets and their fields.
     */
    private const MODIFIABLE_FIELDS = [
        'block' => ['sets', 'rest_after_round_seconds'],
        'exercise' => ['target_rep_range_min', 'target_rep_range_max'],
    ];

    /**
     * Apply delta-based modifiers to a workout commit's block tree.
     * Modifiers target blocks/exercises by UUID. Unknown UUIDs are skipped.
     * Values are clamped to 0 minimum.
     *
     * @param array $blockTree The workout commit's block tree (array of block arrays)
     * @param array|null $modifierJson The workout_modifier_json from program_day_items
     * @return array The modified block tree
     */
    public function apply(array $blockTree, ?array $modifierJson): array
    {
        if ($modifierJson === null || empty($modifierJson['modifiers'])) {
            return $blockTree;
        }

        // Index modifiers by target UUID for efficient lookup.
        $modifiersByUuid = [];
        foreach ($modifierJson['modifiers'] as $modifier) {
            if (!isset($modifier['target_uuid'], $modifier['target_type'], $modifier['field'], $modifier['delta'])) {
                continue;
            }

            $type = $modifier['target_type'];
            $field = $modifier['field'];

            // Skip invalid modifier definitions.
            if (!isset(self::MODIFIABLE_FIELDS[$type]) || !in_array($field, self::MODIFIABLE_FIELDS[$type], true)) {
                continue;
            }

            $modifiersByUuid[$modifier['target_uuid']][] = $modifier;
        }

        if (empty($modifiersByUuid)) {
            return $blockTree;
        }

        return $this->applyToBlocks($blockTree, $modifiersByUuid);
    }

    /**
     * Recursively apply modifiers to blocks and their exercises/children.
     */
    private function applyToBlocks(array $blocks, array &$modifiersByUuid): array
    {
        foreach ($blocks as &$block) {
            $uuid = $block['uuid'] ?? null;

            // Apply block-level modifiers.
            if ($uuid !== null && isset($modifiersByUuid[$uuid])) {
                foreach ($modifiersByUuid[$uuid] as $modifier) {
                    if ($modifier['target_type'] === 'block' && isset($block[$modifier['field']])) {
                        $block[$modifier['field']] = max(0, $block[$modifier['field']] + $modifier['delta']);
                    }
                }
            }

            // Apply exercise-level modifiers.
            if (isset($block['exercises'])) {
                foreach ($block['exercises'] as &$exercise) {
                    $exerciseUuid = $exercise['uuid'] ?? null;
                    if ($exerciseUuid !== null && isset($modifiersByUuid[$exerciseUuid])) {
                        foreach ($modifiersByUuid[$exerciseUuid] as $modifier) {
                            if ($modifier['target_type'] === 'exercise' && isset($exercise[$modifier['field']])) {
                                $exercise[$modifier['field']] = max(0, $exercise[$modifier['field']] + $modifier['delta']);
                            }
                        }
                    }
                }
            }

            // Recurse into children.
            if (isset($block['children'])) {
                $block['children'] = $this->applyToBlocks($block['children'], $modifiersByUuid);
            }
        }

        return $blocks;
    }
}
