import { describe, expect, it } from "vitest";
import {
  computeIntensity,
  countFilledFromSession,
} from "@/app/(app)/log/LogHubClient";
import type { LogSessionState } from "@/components/log/session";

function makeSession(partialSets: Array<Array<{ reps: number | null; weightKg: number | null }>>): LogSessionState {
  return {
    sessionId: "1",
    workoutId: null,
    workoutCommitId: null,
    workoutSnapshot: null,
    userActiveProgramId: null,
    performedAt: "2026-04-08T12:00:00Z",
    notes: "",
    rpe: null,
    exercises: partialSets.map((sets, idx) => ({
      orderIndex: idx,
      rowId: `ex-${idx}`,
      workoutBlockExerciseUuid: null,
      exerciseId: 1,
      exerciseName: "Bench Press",
      contextLabel: "",
      targetRepRangeMin: null,
      targetRepRangeMax: null,
      targetSetCount: sets.length,
      sets: sets.map((s, j) => ({
        rowId: `s-${j}`,
        setIndex: j,
        reps: s.reps,
        weightKg: s.weightKg,
        rir: null,
      })),
    })),
  };
}

describe("countFilledFromSession", () => {
  it("returns 0 for undefined", () => {
    expect(countFilledFromSession(undefined)).toBe(0);
  });

  it("counts only set rows with both reps and weight populated", () => {
    const session = makeSession([
      [
        { reps: 10, weightKg: 80 },
        { reps: 8, weightKg: null },
        { reps: null, weightKg: 85 },
      ],
      [{ reps: 12, weightKg: 40 }],
    ]);
    expect(countFilledFromSession(session)).toBe(2);
  });
});

describe("computeIntensity", () => {
  it("returns 0 when count is 0", () => {
    expect(computeIntensity(0, 5)).toBe(0);
  });

  it("returns 0 when the max is 0", () => {
    expect(computeIntensity(2, 0)).toBe(0);
  });

  it("buckets ratios into 4 levels", () => {
    // max = 4
    expect(computeIntensity(1, 4)).toBe(1); // 0.25
    expect(computeIntensity(2, 4)).toBe(2); // 0.5 — still <=
    expect(computeIntensity(3, 4)).toBe(3); // 0.75 — still <=
    expect(computeIntensity(4, 4)).toBe(4); // 1.0
  });

  it("uses strict > thresholds so the exact fraction falls into the lower bucket", () => {
    // count = max → top bucket
    expect(computeIntensity(10, 10)).toBe(4);
    // 5/10 = 0.5 exact → ratio > 0.5 is false → bucket 2
    expect(computeIntensity(5, 10)).toBe(2);
  });
});
