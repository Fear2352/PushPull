// Barrel export for all types

export type {
  ApiError,
  ValidationErrors,
  PaginatedResponse,
  CursorPaginatedResponse,
} from "./api";

export type {
  Muscle,
  MuscleGroup,
  MuscleGroupSnippet,
  Category,
  BlockType,
  VisibilityType,
} from "./lookups";

export type {
  AssetType,
  SortKey,
  DiscoverItem,
  DiscoverResponse,
  DiscoverApiParams,
} from "./discover";
export { ASSET_TYPES, SORT_KEYS, isAssetType, isSortKey } from "./discover";

export type { User, UserProfile, FollowUser } from "./user";

export type { Star } from "./shared";

export type { Exercise, ExerciseMuscle } from "./exercise";
export { isDeletedExerciseStub } from "./exercise";

export type {
  ExerciseBundle,
  ExerciseBundleCommit,
  ExerciseBundleCommitListItem,
  BundleExerciseSnapshot,
  BundleExerciseInput,
  CreateBundlePayload,
  CreateBundleCommitPayload,
} from "./bundle";

export type {
  Workout,
  WorkoutCommit,
  WorkoutCommitListItem,
  WorkoutBlock,
  WorkoutBlockExercise,
  WorkoutBlockInput,
  WorkoutBlockExerciseInput,
  CreateWorkoutPayload,
  CreateWorkoutCommitPayload,
} from "./workout";

export type {
  Program,
  ProgramCommit,
  ProgramCommitListItem,
  ProgramDay,
  ProgramDayItem,
  ProgramDayItemWorkoutCommit,
  ProgramDayInput,
  ProgramDayItemInput,
  WorkoutModifier,
  WorkoutModifierField,
  WorkoutModifierPayload,
  CreateProgramPayload,
  CreateProgramCommitPayload,
} from "./program";

export type {
  UserActiveProgram,
  ActiveProgramCommitEmbed,
  CreateActiveProgramPayload,
  UpdateActiveProgramPayload,
  TodayWorkoutResponse,
  TodayWorkoutItem,
  TodayWorkoutCommitEmbed,
  TodayWorkoutBlock,
  TodayWorkoutBlockExercise,
  TodayWorkoutExerciseEmbed,
  TodayWorkoutExerciseMuscleEmbed,
  ScheduleResponse,
  ScheduleDayEntry,
  ScheduleDayItem,
} from "./activeProgram";

export type {
  WorkoutLog,
  WorkoutLogCommitEmbed,
  WorkoutExerciseLog,
  WorkoutExerciseLogExerciseEmbed,
  WorkoutExerciseLogMuscle,
  CalendarEntry,
  WorkoutExerciseLogInput,
  CreateWorkoutLogPayload,
  UpdateWorkoutLogPayload,
  UpdateExerciseLogPayload,
} from "./log";

export type {
  CommitDiff,
  MergeConflict,
  MergeConflictResponse,
  BundleAutoMergedItem,
  BundleConflictSide,
  BundleMergeConflictResponse,
  WorkoutBlockConflictSide,
  WorkoutExerciseConflictSide,
  WorkoutConflictSide,
  WorkoutAutoMergedBlock,
  WorkoutAutoMergedExercise,
  WorkoutMergeConflictResponse,
  WorkoutBlockDiffEntry,
  WorkoutBlockExerciseDiffEntry,
  WorkoutDiffModifiedEntry,
  WorkoutCommitDiffResponse,
  ProgramDayDiffEntry,
  ProgramDayItemDiffEntry,
  ProgramDiffModifiedEntry,
  ProgramCommitDiffResponse,
  ProgramDayConflictSide,
  ProgramItemConflictSide,
  ProgramConflictSide,
  ProgramAutoMergedDay,
  ProgramAutoMergedDayItem,
  ProgramMergeConflictResponse,
} from "./vcs";

export {
  isWorkoutBlockConflictSide,
  isWorkoutExerciseConflictSide,
  isProgramDayConflictSide,
  isProgramItemConflictSide,
} from "./vcs";
