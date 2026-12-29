import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { act, renderHook, cleanup, waitFor } from "@testing-library/react";
import { useDraftCounts } from "@/lib/hooks/useDraftCounts";
import { DraftType } from "@/lib/idb/types";
import {
  saveDraft,
  deleteDraft,
  clearAllDrafts,
} from "@/lib/idb/drafts";
import { resetDb, DB_NAME } from "@/lib/idb/db";

/**
 * Phase 23.12: Sidebar badges update reactively when IDB drafts change.
 *
 * The `useDraftCounts` hook subscribes to the `drafts:changed` window event
 * (fired by every saveDraft/deleteDraft/clearAllDrafts call). This test
 * verifies the counts update in real-time without polling.
 */

async function reset() {
  await clearAllDrafts().catch(() => {});
  await resetDb();
  await new Promise<void>((resolve) => {
    const req = indexedDB.deleteDatabase(DB_NAME);
    req.onsuccess = () => resolve();
    req.onerror = () => resolve();
    req.onblocked = () => resolve();
  });
}

describe("sidebar badges — useDraftCounts", () => {
  beforeEach(async () => {
    await reset();
  });
  afterEach(async () => {
    cleanup();
    await reset();
  });

  it("starts at zero with no drafts", async () => {
    const { result } = renderHook(() => useDraftCounts());
    await waitFor(() => {
      expect(result.current.workspace).toBe(0);
      expect(result.current.log).toBe(0);
    });
  });

  it("workspace badge increments when a commit-edit draft is saved", async () => {
    const { result } = renderHook(() => useDraftCounts());
    await waitFor(() => expect(result.current.workspace).toBe(0));

    await act(async () => {
      await saveDraft({
        key: "commit-edit:bundles:1",
        type: DraftType.CommitEdit,
        repoType: "bundles",
        repoId: 1,
        data: { exercises: [1] },
      });
    });

    await waitFor(() => expect(result.current.workspace).toBe(1));
    expect(result.current.log).toBe(0);
  });

  it("workspace badge counts multiple commit-edit drafts across repos", async () => {
    const { result } = renderHook(() => useDraftCounts());
    await waitFor(() => expect(result.current.workspace).toBe(0));

    await act(async () => {
      await saveDraft({
        key: "commit-edit:workouts:5",
        type: DraftType.CommitEdit,
        repoType: "workouts",
        repoId: 5,
        data: {},
      });
      await saveDraft({
        key: "commit-edit:bundles:9",
        type: DraftType.CommitEdit,
        repoType: "bundles",
        repoId: 9,
        data: {},
      });
    });

    await waitFor(() => expect(result.current.workspace).toBe(2));
  });

  it("log badge increments when a workout-log draft is saved", async () => {
    const { result } = renderHook(() => useDraftCounts());
    await waitFor(() => expect(result.current.workspace).toBe(0));

    await act(async () => {
      await saveDraft({
        key: "workout-log:new:session-1",
        type: DraftType.WorkoutLog,
        data: { sets: [] },
      });
    });

    await waitFor(() => expect(result.current.log).toBe(1));
    expect(result.current.workspace).toBe(0);
  });

  it("workspace badge decrements when a draft is deleted", async () => {
    const { result } = renderHook(() => useDraftCounts());

    await act(async () => {
      await saveDraft({
        key: "commit-edit:bundles:2",
        type: DraftType.CommitEdit,
        repoType: "bundles",
        repoId: 2,
        data: {},
      });
      await saveDraft({
        key: "commit-edit:bundles:3",
        type: DraftType.CommitEdit,
        repoType: "bundles",
        repoId: 3,
        data: {},
      });
    });

    await waitFor(() => expect(result.current.workspace).toBe(2));

    await act(async () => {
      await deleteDraft("commit-edit:bundles:2");
    });

    await waitFor(() => expect(result.current.workspace).toBe(1));
  });

  it("log badge decrements when a workout-log draft is deleted (discard)", async () => {
    const { result } = renderHook(() => useDraftCounts());

    await act(async () => {
      await saveDraft({
        key: "workout-log:new:s1",
        type: DraftType.WorkoutLog,
        data: {},
      });
      await saveDraft({
        key: "workout-log:new:s2",
        type: DraftType.WorkoutLog,
        data: {},
      });
    });

    await waitFor(() => expect(result.current.log).toBe(2));

    // Discard one session.
    await act(async () => {
      await deleteDraft("workout-log:new:s1");
    });

    await waitFor(() => expect(result.current.log).toBe(1));
  });
});
