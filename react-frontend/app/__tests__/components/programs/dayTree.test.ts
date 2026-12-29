import { describe, expect, it } from "vitest";
import {
  collectDayUuids,
  commitDaysToPickerItems,
  countItemModifiers,
  dayPickerToInput,
  getItemModifier,
  insertDayAt,
  makeDayItemFromCommit,
  makeEmptyDay,
  makeRestDay,
  MODIFIABLE_FIELDS,
  moveDay,
  removeDayAt,
  setItemModifier,
  updateDayAt,
  validateDays,
  type ProgramDayItemPickerItem,
  type ProgramDayPickerItem,
} from "@/components/programs/dayTree";
import type {
  ProgramDay,
  Workout,
  WorkoutCommit,
  WorkoutModifier,
} from "@/lib/types";

// ─── Fixtures ─────────────────────────────────────────────────────────

function mkWorkout(id: number, name: string): Pick<Workout, "id" | "name" | "slug" | "creator"> {
  return { id, name, slug: name.toLowerCase().replace(/\s+/g, "-"), creator: { id: 1, username: "u" } };
}

function mkCommit(id: number, hash: string, name = "Commit"): WorkoutCommit {
  return {
    id,
    name,
    message: "",
    hash,
    parent_commit_id: null,
    merge_parent_commit_id: null,
    creator: { id: 1, username: "u" },
    blocks: [],
    created_at: "2026-04-08T00:00:00Z",
  };
}

function mkPickerItem(
  overrides: Partial<ProgramDayItemPickerItem> = {}
): ProgramDayItemPickerItem {
  return {
    uuid: null,
    workoutCommitId: 42,
    workoutCommitSnapshot: {
      commitId: 42,
      commitName: "Push Day v1",
      commitHash: "abc1234",
      workoutId: 7,
      workoutName: "Push Day",
      ownerUsername: "alice",
      workoutSlug: "push-day",
    },
    modifiers: null,
    ...overrides,
  };
}

// ─── Factories ────────────────────────────────────────────────────────

describe("factories", () => {
  it("makeEmptyDay returns an empty training day", () => {
    const d = makeEmptyDay();
    expect(d.uuid).toBeNull();
    expect(d.isRestDay).toBe(false);
    expect(d.items).toEqual([]);
  });

  it("makeRestDay returns a rest day", () => {
    const d = makeRestDay();
    expect(d.isRestDay).toBe(true);
    expect(d.items).toEqual([]);
  });

  it("makeDayItemFromCommit populates the snapshot", () => {
    const commit = mkCommit(42, "abc1234def", "Push Day v1");
    const workout = mkWorkout(7, "Push Day");
    const item = makeDayItemFromCommit(commit, workout);
    expect(item.uuid).toBeNull();
    expect(item.workoutCommitId).toBe(42);
    expect(item.modifiers).toBeNull();
    expect(item.workoutCommitSnapshot).toEqual({
      commitId: 42,
      commitName: "Push Day v1",
      commitHash: "abc1234def",
      workoutId: 7,
      workoutName: "Push Day",
      ownerUsername: "u",
      workoutSlug: "push-day",
    });
  });
});

// ─── Hydration ────────────────────────────────────────────────────────

describe("commitDaysToPickerItems", () => {
  it("sorts by day_index and preserves UUIDs + items", () => {
    const days: ProgramDay[] = [
      {
        uuid: "day-2",
        day_index: 2,
        is_rest_day: true,
        items: [],
      },
      {
        uuid: "day-0",
        day_index: 0,
        is_rest_day: false,
        items: [
          {
            uuid: "item-0",
            workout_commit_id: 11,
            workout_modifier_json: null,
            workout_commit: {
              id: 11,
              name: "Push v1",
              workout_id: 1,
              workout_name: "Push",
            },
          },
        ],
      },
      {
        uuid: "day-1",
        day_index: 1,
        is_rest_day: false,
        items: [
          {
            uuid: "item-1",
            workout_commit_id: 22,
            workout_modifier_json: {
              modifiers: [
                {
                  target_uuid: "block-1",
                  target_type: "block",
                  field: "sets",
                  delta: -1,
                },
              ],
            },
            workout_commit: {
              id: 22,
              name: "Pull v1",
              workout_id: 2,
              workout_name: "Pull",
            },
          },
        ],
      },
    ];
    const picker = commitDaysToPickerItems(days);
    expect(picker.map((d) => d.uuid)).toEqual(["day-0", "day-1", "day-2"]);
    expect(picker[0].items[0].uuid).toBe("item-0");
    expect(picker[0].items[0].workoutCommitSnapshot.workoutName).toBe("Push");
    expect(picker[1].items[0].modifiers).not.toBeNull();
    expect(picker[1].items[0].modifiers!.modifiers).toHaveLength(1);
    expect(picker[2].isRestDay).toBe(true);
  });

  it("handles empty or undefined items arrays", () => {
    const days: ProgramDay[] = [
      { uuid: "d", day_index: 0, is_rest_day: true, items: [] as never },
    ];
    const picker = commitDaysToPickerItems(days);
    expect(picker[0].items).toEqual([]);
  });
});

describe("collectDayUuids", () => {
  it("collects every day + item UUID, skipping nulls", () => {
    const days: ProgramDayPickerItem[] = [
      {
        uuid: "day-a",
        isRestDay: false,
        items: [
          mkPickerItem({ uuid: "item-1" }),
          mkPickerItem({ uuid: null }),
        ],
      },
      {
        uuid: null,
        isRestDay: true,
        items: [],
      },
    ];
    expect(collectDayUuids(days)).toEqual(new Set(["day-a", "item-1"]));
  });
});

// ─── Wire-format conversion ───────────────────────────────────────────

describe("dayPickerToInput", () => {
  it("assigns day_index from array position", () => {
    const days: ProgramDayPickerItem[] = [
      makeEmptyDay(),
      makeEmptyDay(),
      makeRestDay(),
    ];
    // Make first two days "training" with one item to satisfy the wire shape.
    days[0].items = [mkPickerItem()];
    days[1].items = [mkPickerItem({ workoutCommitId: 99 })];
    const input = dayPickerToInput(days);
    expect(input).toHaveLength(3);
    expect(input[0].day_index).toBe(0);
    expect(input[1].day_index).toBe(1);
    expect(input[2].day_index).toBe(2);
    expect(input[2].is_rest_day).toBe(true);
  });

  it("preserves UUIDs", () => {
    const days: ProgramDayPickerItem[] = [
      {
        uuid: "day-a",
        isRestDay: false,
        items: [mkPickerItem({ uuid: "item-1" })],
      },
    ];
    const input = dayPickerToInput(days);
    expect(input[0].uuid).toBe("day-a");
    expect(input[0].items?.[0].uuid).toBe("item-1");
  });

  it("drops empty modifier arrays to null", () => {
    const item = mkPickerItem();
    const days: ProgramDayPickerItem[] = [
      { uuid: null, isRestDay: false, items: [item] },
    ];
    const input = dayPickerToInput(days);
    expect(input[0].items?.[0].workout_modifier_json).toBeNull();
  });

  it("preserves non-empty modifiers", () => {
    const mod: WorkoutModifier = {
      target_uuid: "block-1",
      target_type: "block",
      field: "sets",
      delta: -1,
    };
    const item = mkPickerItem({ modifiers: { modifiers: [mod] } });
    const days: ProgramDayPickerItem[] = [
      { uuid: null, isRestDay: false, items: [item] },
    ];
    const input = dayPickerToInput(days);
    expect(input[0].items?.[0].workout_modifier_json).toEqual({
      modifiers: [mod],
    });
  });
});

// ─── Validation ───────────────────────────────────────────────────────

describe("validateDays", () => {
  it("rejects an empty tree", () => {
    expect(validateDays([])).toMatch(/at least one day/i);
  });

  it("rejects a training day with no items", () => {
    const days: ProgramDayPickerItem[] = [makeEmptyDay()];
    expect(validateDays(days)).toMatch(/no workouts/i);
  });

  it("accepts a rest day with no items", () => {
    expect(validateDays([makeRestDay()])).toBeNull();
  });

  it("accepts a training day with at least one item", () => {
    const days: ProgramDayPickerItem[] = [
      { uuid: null, isRestDay: false, items: [mkPickerItem()] },
    ];
    expect(validateDays(days)).toBeNull();
  });

  it("rejects an item with invalid workout_commit_id", () => {
    const days: ProgramDayPickerItem[] = [
      {
        uuid: null,
        isRestDay: false,
        items: [mkPickerItem({ workoutCommitId: 0 })],
      },
    ];
    expect(validateDays(days)).toMatch(/invalid workout commit/i);
  });

  it("rejects a modifier with an invalid field", () => {
    const days: ProgramDayPickerItem[] = [
      {
        uuid: null,
        isRestDay: false,
        items: [
          mkPickerItem({
            modifiers: {
              modifiers: [
                {
                  target_uuid: "u",
                  target_type: "block",
                  // eslint-disable-next-line @typescript-eslint/no-explicit-any
                  field: "bogus" as any,
                  delta: 1,
                },
              ],
            },
          }),
        ],
      },
    ];
    expect(validateDays(days)).toMatch(/invalid field/i);
  });

  it("rejects a modifier with a non-integer delta", () => {
    const days: ProgramDayPickerItem[] = [
      {
        uuid: null,
        isRestDay: false,
        items: [
          mkPickerItem({
            modifiers: {
              modifiers: [
                {
                  target_uuid: "u",
                  target_type: "exercise",
                  field: "sets",
                  delta: 1.5,
                },
              ],
            },
          }),
        ],
      },
    ];
    expect(validateDays(days)).toMatch(/integer/i);
  });
});

// ─── Immutable update helpers ─────────────────────────────────────────

describe("immutable helpers", () => {
  it("updateDayAt replaces a single day", () => {
    const before: ProgramDayPickerItem[] = [makeEmptyDay(), makeRestDay()];
    const after = updateDayAt(before, 0, (day) => ({ ...day, isRestDay: true }));
    expect(after[0].isRestDay).toBe(true);
    expect(after[1]).toBe(before[1]);
    expect(before[0].isRestDay).toBe(false); // immutability
  });

  it("removeDayAt drops the index", () => {
    const days: ProgramDayPickerItem[] = [
      { uuid: "a", isRestDay: false, items: [] },
      { uuid: "b", isRestDay: false, items: [] },
      { uuid: "c", isRestDay: false, items: [] },
    ];
    const after = removeDayAt(days, 1);
    expect(after.map((d) => d.uuid)).toEqual(["a", "c"]);
  });

  it("insertDayAt inserts at the requested index", () => {
    const before: ProgramDayPickerItem[] = [
      { uuid: "a", isRestDay: false, items: [] },
      { uuid: "c", isRestDay: false, items: [] },
    ];
    const inserted: ProgramDayPickerItem = {
      uuid: "b",
      isRestDay: false,
      items: [],
    };
    expect(insertDayAt(before, 1, inserted).map((d) => d.uuid)).toEqual([
      "a",
      "b",
      "c",
    ]);
  });

  it("moveDay moves forward and backward", () => {
    const before: ProgramDayPickerItem[] = [
      { uuid: "a", isRestDay: false, items: [] },
      { uuid: "b", isRestDay: false, items: [] },
      { uuid: "c", isRestDay: false, items: [] },
    ];
    expect(moveDay(before, 0, 2).map((d) => d.uuid)).toEqual(["b", "c", "a"]);
    expect(moveDay(before, 2, 0).map((d) => d.uuid)).toEqual(["c", "a", "b"]);
    expect(moveDay(before, 1, 1).map((d) => d.uuid)).toEqual(["a", "b", "c"]);
  });
});

// ─── Modifier helpers ────────────────────────────────────────────────

describe("modifier helpers", () => {
  it("setItemModifier adds a new modifier", () => {
    const item = mkPickerItem();
    const next = setItemModifier(item, "block-1", "block", "sets", -1);
    expect(next.modifiers).not.toBeNull();
    expect(next.modifiers!.modifiers).toHaveLength(1);
    expect(next.modifiers!.modifiers[0]).toEqual({
      target_uuid: "block-1",
      target_type: "block",
      field: "sets",
      delta: -1,
    });
  });

  it("setItemModifier replaces an existing modifier on the same target/field", () => {
    const item = mkPickerItem({
      modifiers: {
        modifiers: [
          {
            target_uuid: "block-1",
            target_type: "block",
            field: "sets",
            delta: -1,
          },
        ],
      },
    });
    const next = setItemModifier(item, "block-1", "block", "sets", 2);
    expect(next.modifiers!.modifiers).toHaveLength(1);
    expect(next.modifiers!.modifiers[0].delta).toBe(2);
  });

  it("setItemModifier drops the modifier when delta is 0", () => {
    const item = mkPickerItem({
      modifiers: {
        modifiers: [
          {
            target_uuid: "block-1",
            target_type: "block",
            field: "sets",
            delta: -1,
          },
        ],
      },
    });
    const next = setItemModifier(item, "block-1", "block", "sets", 0);
    expect(next.modifiers).toBeNull();
  });

  it("setItemModifier keeps unrelated modifiers intact", () => {
    const item = mkPickerItem({
      modifiers: {
        modifiers: [
          {
            target_uuid: "block-1",
            target_type: "block",
            field: "sets",
            delta: -1,
          },
          {
            target_uuid: "exercise-1",
            target_type: "exercise",
            field: "target_rep_range_max",
            delta: 2,
          },
        ],
      },
    });
    const next = setItemModifier(item, "block-1", "block", "sets", 0);
    expect(next.modifiers!.modifiers).toHaveLength(1);
    expect(next.modifiers!.modifiers[0].target_uuid).toBe("exercise-1");
  });

  it("getItemModifier returns 0 for unset modifiers", () => {
    const item = mkPickerItem();
    expect(getItemModifier(item, "x", "block", "sets")).toBe(0);
  });

  it("getItemModifier returns the stored delta", () => {
    const item = mkPickerItem({
      modifiers: {
        modifiers: [
          {
            target_uuid: "block-1",
            target_type: "block",
            field: "rest_after_round_seconds",
            delta: -30,
          },
        ],
      },
    });
    expect(
      getItemModifier(item, "block-1", "block", "rest_after_round_seconds")
    ).toBe(-30);
  });

  it("countItemModifiers reports the right count", () => {
    expect(countItemModifiers(mkPickerItem())).toBe(0);
    const item = mkPickerItem({
      modifiers: {
        modifiers: [
          {
            target_uuid: "a",
            target_type: "block",
            field: "sets",
            delta: 1,
          },
          {
            target_uuid: "b",
            target_type: "exercise",
            field: "target_rep_range_min",
            delta: -1,
          },
        ],
      },
    });
    expect(countItemModifiers(item)).toBe(2);
  });

  it("MODIFIABLE_FIELDS matches the backend enum", () => {
    expect(MODIFIABLE_FIELDS).toEqual([
      "sets",
      "rest_after_round_seconds",
      "target_rep_range_min",
      "target_rep_range_max",
    ]);
  });
});
