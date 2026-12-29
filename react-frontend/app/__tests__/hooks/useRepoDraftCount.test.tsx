import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { renderHook, waitFor, cleanup } from "@testing-library/react";
import { useRepoDraftCount } from "@/lib/hooks/useRepoDraftCount";
import {
  saveDraft,
  deleteDraft,
  clearAllDrafts,
} from "@/lib/idb/drafts";
import { resetDb } from "@/lib/idb/db";
import { DraftType } from "@/lib/idb/types";

describe("useRepoDraftCount", () => {
  beforeEach(async () => {
    await clearAllDrafts();
    resetDb();
    if (typeof indexedDB !== "undefined") {
      await new Promise<void>((resolve) => {
        const req = indexedDB.deleteDatabase("pushpull-drafts");
        req.onsuccess = () => resolve();
        req.onerror = () => resolve();
        req.onblocked = () => resolve();
      });
    }
  });
  afterEach(() => cleanup());

  it("returns 0 when no drafts exist for the repo", async () => {
    const { result } = renderHook(() => useRepoDraftCount("bundles", 1));
    await waitFor(() => {
      expect(result.current).toBe(0);
    });
  });

  it("returns 0 when repoId is null", async () => {
    const { result } = renderHook(() => useRepoDraftCount("bundles", null));
    await waitFor(() => {
      expect(result.current).toBe(0);
    });
  });

  it("counts only drafts for the specified repo", async () => {
    await saveDraft({
      key: "commit-edit:bundles:42",
      type: DraftType.CommitEdit,
      repoType: "bundles",
      repoId: 42,
      data: { items: [] },
    });
    await saveDraft({
      key: "commit-edit:bundles:99",
      type: DraftType.CommitEdit,
      repoType: "bundles",
      repoId: 99,
      data: { items: [] },
    });

    const { result } = renderHook(() => useRepoDraftCount("bundles", 42));
    await waitFor(() => {
      expect(result.current).toBe(1);
    });
  });

  it("updates when a new draft is saved for the same repo", async () => {
    const { result } = renderHook(() => useRepoDraftCount("bundles", 7));
    await waitFor(() => expect(result.current).toBe(0));

    await saveDraft({
      key: "commit-edit:bundles:7",
      type: DraftType.CommitEdit,
      repoType: "bundles",
      repoId: 7,
      data: { items: [] },
    });

    // The drafts:changed event fires automatically — wait for the count
    // to refresh.
    await waitFor(() => {
      expect(result.current).toBe(1);
    });
  });

  it("updates when a draft is deleted", async () => {
    await saveDraft({
      key: "commit-edit:bundles:5",
      type: DraftType.CommitEdit,
      repoType: "bundles",
      repoId: 5,
      data: { items: [] },
    });

    const { result } = renderHook(() => useRepoDraftCount("bundles", 5));
    await waitFor(() => expect(result.current).toBe(1));

    await deleteDraft("commit-edit:bundles:5");
    await waitFor(() => {
      expect(result.current).toBe(0);
    });
  });
});
