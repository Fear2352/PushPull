import { describe, it, expect } from "vitest";
import { AxiosError, type AxiosResponse } from "axios";
import { extractWorkoutMergeConflict } from "@/lib/api/workouts";
import type { WorkoutMergeConflictResponse } from "@/lib/types";

function makeAxios409(data: unknown): AxiosError {
  const err = new AxiosError(
    "Request failed with status code 409",
    "ERR_BAD_REQUEST"
  );
  err.response = {
    status: 409,
    statusText: "Conflict",
    data,
    headers: {},
    config: {} as never,
  } as AxiosResponse;
  return err;
}

describe("extractWorkoutMergeConflict", () => {
  it("returns null for non-axios errors", () => {
    expect(extractWorkoutMergeConflict(new Error("oops"))).toBeNull();
  });

  it("returns null for non-409 axios errors", () => {
    const err = new AxiosError("nope");
    err.response = {
      status: 500,
      statusText: "Server Error",
      data: { conflicts: [], auto_merged: [] },
      headers: {},
      config: {} as never,
    } as AxiosResponse;
    expect(extractWorkoutMergeConflict(err)).toBeNull();
  });

  it("returns null for 409 with a malformed body (missing fields)", () => {
    expect(extractWorkoutMergeConflict(makeAxios409({}))).toBeNull();
    expect(
      extractWorkoutMergeConflict(makeAxios409({ conflicts: "not-an-array" }))
    ).toBeNull();
  });

  it("returns null for 409 with conflicts present but no target/source ids", () => {
    expect(
      extractWorkoutMergeConflict(
        makeAxios409({ conflicts: [], auto_merged: [] })
      )
    ).toBeNull();
  });

  it("returns the structured body for a valid 409", () => {
    const body: WorkoutMergeConflictResponse = {
      message: "Conflict",
      target_commit_id: 10,
      source_commit_id: 20,
      auto_merged: [],
      conflicts: [],
    };
    const result = extractWorkoutMergeConflict(makeAxios409(body));
    expect(result).not.toBeNull();
    expect(result?.target_commit_id).toBe(10);
    expect(result?.source_commit_id).toBe(20);
  });
});
