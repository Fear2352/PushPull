import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { act, renderHook, cleanup, waitFor } from "@testing-library/react";
import { useLocalDraft } from "@/lib/hooks/useLocalDraft";
import { DraftType } from "@/lib/idb/types";
import {
  saveDraft as rawSaveDraft,
  loadDraft,
  listDrafts,
  clearAllDrafts,
} from "@/lib/idb/drafts";
import { resetDb, DB_NAME } from "@/lib/idb/db";

/**
 * Phase 23 integration tests for IDB lifecycle. Covers:
 *  - Restore after "browser crash" (pre-seed IDB manually, mount fresh hook)
 *  - Clear on successful API save
 *  - Multiple concurrent workout log sessions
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

interface DraftPayload {
  exercises: number[];
}

interface LogPayload {
  workoutCommitId: number;
  sets: Array<{ exerciseId: number; reps: number; weight: number }>;
}

describe("IDB lifecycle — crash recovery", () => {
  beforeEach(async () => {
    await reset();
  });
  afterEach(async () => {
    cleanup();
    await reset();
  });

  it("restores a draft after a simulated crash (raw IDB write → fresh hook mount)", async () => {
    // Simulate a crash: write directly to IDB (bypassing the hook), then
    // mount a fresh hook that should discover and restore the record.
    await rawSaveDraft({
      key: "commit-edit:bundles:42",
      type: DraftType.CommitEdit,
      repoType: "bundles",
      repoId: 42,
      data: { exercises: [1, 2, 3] },
    });

    // Verify the raw record exists.
    const raw = await loadDraft("commit-edit:bundles:42");
    expect(raw).not.toBeNull();

    // Mount a fresh useLocalDraft — it should discover and restore.
    const { result } = renderHook(() =>
      useLocalDraft<DraftPayload>({
        key: "commit-edit:bundles:42",
        type: DraftType.CommitEdit,
        debounceMs: 0,
      })
    );

    await waitFor(() => expect(result.current.isLoaded).toBe(true));
    expect(result.current.isRestored).toBe(true);
    expect(result.current.draft).not.toBeNull();
    expect(result.current.draft!.data).toEqual({ exercises: [1, 2, 3] });
  });
});

describe("IDB lifecycle — clear on API success", () => {
  beforeEach(async () => {
    await reset();
  });
  afterEach(async () => {
    cleanup();
    await reset();
  });

  it("clearDraft removes the draft from IDB (simulates post-API-save cleanup)", async () => {
    const { result } = renderHook(() =>
      useLocalDraft<DraftPayload>({
        key: "commit-edit:workouts:7",
        type: DraftType.CommitEdit,
        debounceMs: 0,
      })
    );
    await waitFor(() => expect(result.current.isLoaded).toBe(true));

    // Save a draft.
    act(() => result.current.saveDraft({ exercises: [10, 20] }));
    await waitFor(() => expect(result.current.lastSavedAt).not.toBeNull());
    expect(await loadDraft("commit-edit:workouts:7")).not.toBeNull();

    // Clear it (the component calls this after a successful API POST).
    await act(async () => {
      await result.current.clearDraft();
    });

    expect(result.current.draft).toBeNull();
    expect(result.current.lastSavedAt).toBeNull();
    expect(await loadDraft("commit-edit:workouts:7")).toBeNull();
  });
});

describe("IDB lifecycle — concurrent workout logs", () => {
  beforeEach(async () => {
    await reset();
  });
  afterEach(async () => {
    cleanup();
    await reset();
  });

  it("supports multiple concurrent workout log sessions with different keys", async () => {
    const keyA = "workout-log:new:session-aaa";
    const keyB = "workout-log:new:session-bbb";

    const { result: hookA } = renderHook(() =>
      useLocalDraft<LogPayload>({
        key: keyA,
        type: DraftType.WorkoutLog,
        debounceMs: 0,
      })
    );
    const { result: hookB } = renderHook(() =>
      useLocalDraft<LogPayload>({
        key: keyB,
        type: DraftType.WorkoutLog,
        debounceMs: 0,
      })
    );

    await waitFor(() => expect(hookA.current.isLoaded).toBe(true));
    await waitFor(() => expect(hookB.current.isLoaded).toBe(true));

    // Save different data to each session.
    act(() =>
      hookA.current.saveDraft({
        workoutCommitId: 1,
        sets: [{ exerciseId: 10, reps: 8, weight: 60 }],
      })
    );
    act(() =>
      hookB.current.saveDraft({
        workoutCommitId: 2,
        sets: [
          { exerciseId: 20, reps: 10, weight: 40 },
          { exerciseId: 21, reps: 12, weight: 30 },
        ],
      })
    );

    await waitFor(() => expect(hookA.current.lastSavedAt).not.toBeNull());
    await waitFor(() => expect(hookB.current.lastSavedAt).not.toBeNull());

    // Both drafts should exist independently.
    const draftA = await loadDraft(keyA);
    const draftB = await loadDraft(keyB);
    expect(draftA).not.toBeNull();
    expect(draftB).not.toBeNull();
    expect((draftA!.data as LogPayload).workoutCommitId).toBe(1);
    expect((draftB!.data as LogPayload).workoutCommitId).toBe(2);
    expect((draftB!.data as LogPayload).sets).toHaveLength(2);

    // Clearing one does not affect the other.
    await act(async () => {
      await hookA.current.clearDraft();
    });
    expect(await loadDraft(keyA)).toBeNull();
    expect(await loadDraft(keyB)).not.toBeNull();

    // listDrafts by type returns only the remaining session.
    const remaining = await listDrafts({ type: DraftType.WorkoutLog });
    expect(remaining).toHaveLength(1);
    expect(remaining[0].key).toBe(keyB);
  });
});
