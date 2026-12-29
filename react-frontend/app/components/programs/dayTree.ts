// ─── Program day tree ────────────────────────────────────────────────────
//
// Pure helpers + types for the Phase 15 Program Day Builder. Mirrors
// `components/workouts/blockTree.ts` in spirit: a headless data layer the
// render-free helpers can be used from the component, the IDB draft
// serialiser, the create page, the new-commit page, and the tests.
//
// Backend invariants (grep'd from `StoreProgramRequest`,
// `StoreProgramCommitRequest`, `ProgramCommitService::resolveDayTree`):
//
//   1. A program must contain at least one day (`days: required|array|min:1`).
//   2. Each day has `{day_index, is_rest_day, items?[]}`. `items` is
//      `sometimes|array`, so zero items is valid (rest day or empty
//      training day).
//   3. `day_index` must be UNIQUE among sibling days. Duplicates are
//      rejected by `resolveDayTree` with a 422. The frontend builder
//      assigns indexes from array position to guarantee uniqueness by
//      construction.
//   4. Day items do NOT have an `order_index` column — order is
//      preserved via array position (`ProgramCommitService::createSnapshotDays`
//      inserts in request order).
//   5. Item `workout_commit_id` must reference an existing workout
//      commit. The builder only allows pinning commits the user can
//      read.
//   6. `workout_modifier_json.modifiers[].target_type` is `block` or
//      `exercise`, and `field` is one of
//      `sets | rest_after_round_seconds | target_rep_range_min | target_rep_range_max`.
//      `delta` is an integer (can be negative; sets can't go below 1 at
//      read time but the frontend does not enforce this — the backend's
//      WorkoutModifierService clamps at read time).
//
// The internal builder model is a flat list of `ProgramDayPickerItem`
// records, each with its own items list. UUIDs are threaded through via
// the `parentUuids` set passed in from the parent commit (on new-commit)
// or undefined (on repo create).

import type {
  Workout,
  WorkoutCommit,
  WorkoutModifierField,
  WorkoutModifierPayload,
  ProgramDay,
  ProgramDayItem,
  ProgramDayInput,
  ProgramDayItemInput,
} from "@/lib/types";

/**
 * A day-item inside the builder. Carries a `uuid` (null for new items,
 * populated for items inherited from a parent commit) plus a denormalised
 * snapshot of the pinned workout commit so the UI can re-render after
 * an IDB draft restore without re-fetching every commit.
 */
export interface ProgramDayItemPickerItem {
  uuid: string | null;
  workoutCommitId: number;
  /**
   * Denormalised snapshot of the pinned workout commit. Populated when
   * the user picks a commit via the "Add workout" modal, and preserved
   * through IDB draft save/restore. Never sent to the backend — only
   * `workoutCommitId` goes on the wire.
   */
  workoutCommitSnapshot: ProgramDayItemWorkoutSnapshot;
  modifiers: WorkoutModifierPayload | null;
}

/**
 * A small, snapshot-friendly view of a workout commit that the day
 * builder needs to render an item card: commit name / hash, workout id +
 * name, creator. This matches what the `ProgramDayItemResource.workout_commit`
 * closure ships when the resource is loaded for a read.
 */
export interface ProgramDayItemWorkoutSnapshot {
  commitId: number;
  commitName: string;
  commitHash: string;
  workoutId: number;
  workoutName: string;
  /**
   * Repo slug rework: the workout owner's username, needed by any
   * component that fetches per-commit data (e.g. ModifierEditor).
   * Populated from `Workout.creator.username` when the user picks a
   * commit via the Add Workout modal. Falls back to empty string when
   * hydrating from a parent commit embed (the backend's
   * `ProgramDayItemResource.workout_commit` does not include it).
   */
  ownerUsername: string;
  /**
   * The workout's slug. Same lifecycle as `ownerUsername`.
   */
  workoutSlug: string;
}

/**
 * A day in the builder. `uuid` is null for brand-new days and populated
 * for days that came from the parent commit.
 */
export interface ProgramDayPickerItem {
  uuid: string | null;
  isRestDay: boolean;
  items: ProgramDayItemPickerItem[];
}

// ─── Factories ──────────────────────────────────────────────────────────

export function makeEmptyDay(): ProgramDayPickerItem {
  return { uuid: null, isRestDay: false, items: [] };
}

export function makeRestDay(): ProgramDayPickerItem {
  return { uuid: null, isRestDay: true, items: [] };
}

/**
 * Construct a day-item picker record from a workout commit the user
 * picked via the Add Workout modal. Snapshot fields come from the
 * workout commit + its parent workout.
 */
export function makeDayItemFromCommit(
  commit: Pick<WorkoutCommit, "id" | "name" | "hash">,
  workout: Pick<Workout, "id" | "name" | "slug" | "creator">
): ProgramDayItemPickerItem {
  return {
    uuid: null,
    workoutCommitId: commit.id,
    workoutCommitSnapshot: {
      commitId: commit.id,
      commitName: commit.name,
      commitHash: commit.hash,
      workoutId: workout.id,
      workoutName: workout.name,
      ownerUsername: workout.creator.username,
      workoutSlug: workout.slug,
    },
    modifiers: null,
  };
}

// ─── Hydration from a parent commit ────────────────────────────────────

/**
 * Convert a parent commit's `days` array into the builder's internal
 * model, preserving all UUIDs so child-commit edits don't re-create
 * items. The backend's `ProgramDayItemResource` embeds a
 * `workout_commit` summary (commit id, name, workout_id, workout_name)
 * — we use it to populate `workoutCommitSnapshot`.
 *
 * `commitHash` is omitted from the embedded workout_commit resource, so
 * we fall back to an empty string and re-fill it later if the caller
 * provides a lookup map. For the pick-list UI the commit hash is
 * optional (we show the name).
 */
export function commitDaysToPickerItems(
  days: readonly ProgramDay[]
): ProgramDayPickerItem[] {
  return [...days]
    .sort((a, b) => a.day_index - b.day_index)
    .map((day) => ({
      uuid: day.uuid,
      isRestDay: day.is_rest_day,
      items: (day.items ?? []).map((item) => itemToPicker(item)),
    }));
}

function itemToPicker(
  item: ProgramDayItem
): ProgramDayItemPickerItem {
  const workoutCommit = item.workout_commit;
  return {
    uuid: item.uuid,
    workoutCommitId: item.workout_commit_id,
    workoutCommitSnapshot: {
      commitId: item.workout_commit_id,
      commitName: workoutCommit?.name ?? "Workout commit",
      commitHash: "", // Backend embedded workout_commit has no hash field
      workoutId: workoutCommit?.workout_id ?? 0,
      workoutName:
        workoutCommit?.workout_name ?? workoutCommit?.name ?? "Workout",
      ownerUsername: "", // Not available from the backend embed
      workoutSlug: "", // Not available from the backend embed
    },
    modifiers: (item.workout_modifier_json as WorkoutModifierPayload | null) ?? null,
  };
}

/**
 * Collect every UUID (days + items) in a picker tree. Used to populate
 * the `parentUuids` set for diff / has-changes detection.
 */
export function collectDayUuids(
  days: readonly ProgramDayPickerItem[]
): Set<string> {
  const out = new Set<string>();
  for (const day of days) {
    if (day.uuid) out.add(day.uuid);
    for (const item of day.items) {
      if (item.uuid) out.add(item.uuid);
    }
  }
  return out;
}

// ─── Wire-format conversion ────────────────────────────────────────────

/**
 * Convert the builder's internal model into the `ProgramDayInput[]`
 * shape the backend expects. `day_index` is assigned from the array
 * position — the backend enforces uniqueness among siblings, and we
 * guarantee it by construction.
 */
export function dayPickerToInput(
  days: readonly ProgramDayPickerItem[]
): ProgramDayInput[] {
  return days.map((day, index) => ({
    uuid: day.uuid,
    day_index: index,
    is_rest_day: day.isRestDay,
    items: day.items.map<ProgramDayItemInput>((item) => ({
      uuid: item.uuid,
      workout_commit_id: item.workoutCommitId,
      workout_modifier_json:
        item.modifiers && item.modifiers.modifiers.length > 0
          ? item.modifiers
          : null,
    })),
  }));
}

// ─── Validation (client-side mirror of backend rules) ──────────────────

/**
 * Validate a day tree client-side. Returns the first error message or
 * `null` if the tree is valid. Mirrors the backend validation rules in
 * `StoreProgramRequest` + `ProgramCommitService::resolveDayTree` so the
 * submit button and the "has changes" detection both converge on the
 * same truth.
 */
export function validateDays(
  days: readonly ProgramDayPickerItem[]
): string | null {
  if (days.length === 0) {
    return "A program must contain at least one day.";
  }
  for (let i = 0; i < days.length; i++) {
    const day = days[i];
    if (!day.isRestDay) {
      // Training days with zero items are allowed by the backend but a
      // program with an "empty training day" is almost certainly an
      // authoring mistake — flag it so the user explicitly converts it
      // to a rest day.
      if (day.items.length === 0) {
        return `Day ${
          i + 1
        } has no workouts and is not marked as a rest day.`;
      }
    }
    for (let j = 0; j < day.items.length; j++) {
      const item = day.items[j];
      if (!Number.isInteger(item.workoutCommitId) || item.workoutCommitId <= 0) {
        return `Day ${i + 1}, item ${j + 1}: invalid workout commit.`;
      }
      if (item.modifiers) {
        const mErr = validateModifierPayload(item.modifiers);
        if (mErr) {
          return `Day ${i + 1}, item ${j + 1}: ${mErr}`;
        }
      }
    }
  }
  return null;
}

export const MODIFIABLE_FIELDS: readonly WorkoutModifierField[] = [
  "sets",
  "rest_after_round_seconds",
  "target_rep_range_min",
  "target_rep_range_max",
] as const;

function validateModifierPayload(
  payload: WorkoutModifierPayload
): string | null {
  for (const mod of payload.modifiers) {
    if (mod.target_type !== "block" && mod.target_type !== "exercise") {
      return `modifier has invalid target_type "${mod.target_type}"`;
    }
    if (!(MODIFIABLE_FIELDS as readonly string[]).includes(mod.field)) {
      return `modifier has invalid field "${mod.field}"`;
    }
    if (!Number.isInteger(mod.delta)) {
      return `modifier delta must be an integer`;
    }
    if (typeof mod.target_uuid !== "string" || mod.target_uuid.length === 0) {
      return `modifier is missing target_uuid`;
    }
  }
  return null;
}

// ─── Immutable update helpers ──────────────────────────────────────────

export function updateDayAt(
  days: readonly ProgramDayPickerItem[],
  index: number,
  updater: (day: ProgramDayPickerItem) => ProgramDayPickerItem
): ProgramDayPickerItem[] {
  if (index < 0 || index >= days.length) return [...days];
  const next = [...days];
  next[index] = updater(days[index]);
  return next;
}

export function removeDayAt(
  days: readonly ProgramDayPickerItem[],
  index: number
): ProgramDayPickerItem[] {
  if (index < 0 || index >= days.length) return [...days];
  const next = [...days];
  next.splice(index, 1);
  return next;
}

export function insertDayAt(
  days: readonly ProgramDayPickerItem[],
  index: number,
  day: ProgramDayPickerItem
): ProgramDayPickerItem[] {
  const clamped = Math.max(0, Math.min(index, days.length));
  const next = [...days];
  next.splice(clamped, 0, day);
  return next;
}

export function moveDay(
  days: readonly ProgramDayPickerItem[],
  fromIndex: number,
  toIndex: number
): ProgramDayPickerItem[] {
  if (fromIndex === toIndex) return [...days];
  if (fromIndex < 0 || fromIndex >= days.length) return [...days];
  if (toIndex < 0 || toIndex >= days.length) return [...days];
  const next = [...days];
  const [moved] = next.splice(fromIndex, 1);
  next.splice(toIndex, 0, moved);
  return next;
}

// ─── Modifier helpers ──────────────────────────────────────────────────

/**
 * Update a single modifier in an item's modifier payload. If `delta === 0`
 * the modifier is removed (no modifier beats a zero delta for
 * canonical-hash stability). Returns a new item.
 */
export function setItemModifier(
  item: ProgramDayItemPickerItem,
  targetUuid: string,
  targetType: "block" | "exercise",
  field: WorkoutModifierField,
  delta: number
): ProgramDayItemPickerItem {
  const existing = item.modifiers?.modifiers ?? [];
  const withoutThisOne = existing.filter(
    (m) =>
      !(
        m.target_uuid === targetUuid &&
        m.target_type === targetType &&
        m.field === field
      )
  );
  const nextModifiers =
    delta === 0
      ? withoutThisOne
      : [
          ...withoutThisOne,
          { target_uuid: targetUuid, target_type: targetType, field, delta },
        ];
  return {
    ...item,
    modifiers: nextModifiers.length > 0 ? { modifiers: nextModifiers } : null,
  };
}

/**
 * Read a modifier delta for a specific target/field. Returns 0 if not set.
 */
export function getItemModifier(
  item: ProgramDayItemPickerItem,
  targetUuid: string,
  targetType: "block" | "exercise",
  field: WorkoutModifierField
): number {
  const mods = item.modifiers?.modifiers ?? [];
  const match = mods.find(
    (m) =>
      m.target_uuid === targetUuid &&
      m.target_type === targetType &&
      m.field === field
  );
  return match ? match.delta : 0;
}

/**
 * Count how many modifiers are attached to a day item. Used for the
 * "N modifiers" badge in the read-only viewer and the builder's card.
 */
export function countItemModifiers(
  item: ProgramDayItemPickerItem
): number {
  return item.modifiers?.modifiers.length ?? 0;
}
