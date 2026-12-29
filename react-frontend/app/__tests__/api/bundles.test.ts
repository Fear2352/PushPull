import { describe, it, expect } from "vitest";
import { extractBundleMergeConflict } from "@/lib/api/bundles";
import { AxiosError, AxiosHeaders } from "axios";

function makeAxios409Error(body: unknown): AxiosError {
  const error = new AxiosError(
    "Request failed",
    "ERR_BAD_REQUEST",
    undefined,
    undefined,
    {
      status: 409,
      statusText: "Conflict",
      headers: new AxiosHeaders(),
      config: { headers: new AxiosHeaders() },
      data: body,
    }
  );
  return error;
}

describe("extractBundleMergeConflict", () => {
  it("returns null for non-axios errors", () => {
    expect(extractBundleMergeConflict(new Error("oops"))).toBeNull();
    expect(extractBundleMergeConflict("not an error")).toBeNull();
    expect(extractBundleMergeConflict(null)).toBeNull();
  });

  it("returns null for non-409 status codes", () => {
    const e = new AxiosError("not found", "ERR_BAD_REQUEST", undefined, undefined, {
      status: 404,
      statusText: "Not found",
      headers: new AxiosHeaders(),
      config: { headers: new AxiosHeaders() },
      data: { conflicts: [], auto_merged: [], target_commit_id: 1, source_commit_id: 2 },
    });
    expect(extractBundleMergeConflict(e)).toBeNull();
  });

  it("returns null for a 409 without the conflict body shape", () => {
    const e = makeAxios409Error({ message: "something else" });
    expect(extractBundleMergeConflict(e)).toBeNull();
  });

  it("returns the conflict body for a well-formed 409 response", () => {
    const body = {
      message: "Merge conflicts detected.",
      target_commit_id: 1,
      source_commit_id: 2,
      auto_merged: [{ uuid: "u1", exercise_id: 10 }],
      conflicts: [
        {
          uuid: "uc1",
          base_version: { exercise_id: 100 },
          target_version: { exercise_id: 101 },
          source_version: { exercise_id: 102 },
        },
      ],
    };
    const e = makeAxios409Error(body);
    const result = extractBundleMergeConflict(e);
    expect(result).not.toBeNull();
    expect(result?.target_commit_id).toBe(1);
    expect(result?.source_commit_id).toBe(2);
    expect(result?.conflicts).toHaveLength(1);
    expect(result?.auto_merged).toHaveLength(1);
  });

  it("rejects bodies missing required fields", () => {
    expect(
      extractBundleMergeConflict(
        makeAxios409Error({ conflicts: [], auto_merged: [] })
      )
    ).toBeNull();
    expect(
      extractBundleMergeConflict(
        makeAxios409Error({
          target_commit_id: 1,
          source_commit_id: 2,
          conflicts: "not an array",
          auto_merged: [],
        })
      )
    ).toBeNull();
  });
});
