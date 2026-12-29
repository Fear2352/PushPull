import { describe, it, expect, beforeEach, afterEach } from "vitest";
import {
  saveDraft,
  loadDraft,
  listDrafts,
  deleteDraft,
  countDrafts,
  countDraftsByRepo,
  clearAllDrafts,
} from "@/lib/idb/drafts";
import { DraftType } from "@/lib/idb/types";
import { resetDb, DB_NAME } from "@/lib/idb/db";

/**
 * IDB drafts CRUD smoke tests. Uses fake-indexeddb to provide a real
 * Promise-based IDB implementation in happy-dom.
 *
 * Each test starts from an empty store. We delete the entire database
 * between tests because the version-1 schema has no migrations and a
 * `clearAllDrafts()` call is sufficient — but the explicit reset keeps
 * the tests independent of any cross-test mutation we might add later.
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

describe("idb/drafts", () => {
  beforeEach(async () => {
    await reset();
  });

  afterEach(async () => {
    await reset();
  });

  it("saves and loads a draft round-trip", async () => {
    const saved = await saveDraft({
      key: "commit-edit:bundles:42",
      type: DraftType.CommitEdit,
      repoType: "bundles",
      repoId: 42,
      parentCommitHash: "abc1234",
      data: { exercises: [1, 2, 3] },
    });

    expect(saved.key).toBe("commit-edit:bundles:42");
    expect(saved.createdAt).toBeTruthy();
    expect(saved.updatedAt).toBeTruthy();

    const loaded = await loadDraft("commit-edit:bundles:42");
    expect(loaded).not.toBeNull();
    expect(loaded!.data).toEqual({ exercises: [1, 2, 3] });
  });

  it("returns null for a missing key", async () => {
    const result = await loadDraft("missing");
    expect(result).toBeNull();
  });

  it("preserves createdAt on update but bumps updatedAt", async () => {
    const first = await saveDraft({
      key: "k",
      type: DraftType.CommitEdit,
      data: { v: 1 },
    });
    // Wait a tick so the ISO timestamp can differ.
    await new Promise((resolve) => setTimeout(resolve, 5));
    const second = await saveDraft({
      key: "k",
      type: DraftType.CommitEdit,
      data: { v: 2 },
    });
    expect(second.createdAt).toBe(first.createdAt);
    expect(second.updatedAt >= first.updatedAt).toBe(true);
    expect(second.data).toEqual({ v: 2 });
  });

  it("deleteDraft removes the record", async () => {
    await saveDraft({ key: "k", type: DraftType.CommitEdit, data: {} });
    expect(await loadDraft("k")).not.toBeNull();
    await deleteDraft("k");
    expect(await loadDraft("k")).toBeNull();
  });

  it("listDrafts filters by type", async () => {
    await saveDraft({ key: "a", type: DraftType.CommitEdit, data: {} });
    await saveDraft({ key: "c", type: DraftType.WorkoutLog, data: {} });

    const commits = await listDrafts({ type: DraftType.CommitEdit });
    expect(commits).toHaveLength(1);
    expect(commits[0].key).toBe("a");

    const logs = await listDrafts({ type: DraftType.WorkoutLog });
    expect(logs).toHaveLength(1);
    expect(logs[0].key).toBe("c");
  });

  it("listDrafts filters by repo", async () => {
    await saveDraft({
      key: "a",
      type: DraftType.CommitEdit,
      repoType: "bundles",
      repoId: 1,
      data: {},
    });
    await saveDraft({
      key: "b",
      type: DraftType.CommitEdit,
      repoType: "bundles",
      repoId: 2,
      data: {},
    });
    await saveDraft({
      key: "c",
      type: DraftType.CommitEdit,
      repoType: "bundles",
      repoId: 1,
      data: { extra: true },
    });

    const repo1 = await listDrafts({ repoType: "bundles", repoId: 1 });
    expect(repo1).toHaveLength(2);
    expect(repo1.map((r) => r.key).sort()).toEqual(["a", "c"]);
  });

  it("countDrafts and countDraftsByRepo return accurate counts", async () => {
    await saveDraft({ key: "a", type: DraftType.CommitEdit, data: {} });
    await saveDraft({ key: "c", type: DraftType.WorkoutLog, data: {} });
    await saveDraft({
      key: "d",
      type: DraftType.CommitEdit,
      repoType: "workouts",
      repoId: 7,
      data: {},
    });

    expect(await countDrafts()).toBe(3);
    expect(await countDrafts({ type: DraftType.CommitEdit })).toBe(2);
    expect(await countDrafts({ type: DraftType.WorkoutLog })).toBe(1);
    expect(await countDraftsByRepo("workouts", 7)).toBe(1);
    expect(await countDraftsByRepo("bundles", 99)).toBe(0);
  });

  it("listDrafts sorts most-recently-updated first", async () => {
    await saveDraft({ key: "old", type: DraftType.CommitEdit, data: {} });
    await new Promise((resolve) => setTimeout(resolve, 5));
    await saveDraft({ key: "new", type: DraftType.CommitEdit, data: {} });
    const list = await listDrafts();
    expect(list[0].key).toBe("new");
    expect(list[1].key).toBe("old");
  });
});
