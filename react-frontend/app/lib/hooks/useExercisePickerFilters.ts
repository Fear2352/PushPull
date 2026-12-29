/**
 * @deprecated Prefer importing from `@/lib/hooks/useLibraryPickerFilters`.
 * This module re-exports the exercise-specific API for backward-compat
 * with the Phase H.6 consumers and tests that imported directly from
 * the pre-H.7 path. New picker code should call `useLibraryPickerFilters`
 * (generic over asset type) or one of the pre-bound wrappers
 * (`useExercisePickerFilters`, `useWorkoutPickerFilters`,
 * `useProgramPickerFilters`).
 */
export {
  useExercisePickerFilters,
  projectSortForDiscover,
  EXERCISE_PICKER_PER_PAGE_STORAGE_KEY,
  DEFAULT_EXERCISE_PICKER_PER_PAGE,
  EXERCISE_PICKER_SORT_OPTIONS,
  type ExercisePickerSort,
  type UseExercisePickerFiltersOptions,
  type UseExercisePickerFiltersResult,
} from "./useLibraryPickerFilters";
