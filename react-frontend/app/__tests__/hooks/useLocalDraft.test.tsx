import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { act, renderHook, cleanup, waitFor } from "@testing-library/react";
import { useLocalDraft } from "@/lib/hooks/useLocalDraft";
import { DraftType } from "@/lib/idb/types";
import { loadDraft, clearAllDrafts } from "@/lib/idb/drafts";
import { resetDb, DB_NAME } from "@/lib/idb/db";

/**
 * Tests for useLocalDraft. Uses fake-indexeddb for a real IDB. The hook is
 * called with `debounceMs: 0` so writes happen synchronously and we don't
 * need to fight timer mocks.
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

interface EditorState {
  exercises: number[];
}

describe("useLocalDraft", () => {
  beforeEach(async () => {
    await reset();
  });

  afterEach(async () => {
    cleanup();
    await reset();
  });

  it("starts with no draft and isLoaded eventually true", async () => {
    const { result } = renderHook(() =>
      useLocalDraft<EditorState>({
        key: "commit-edit:bundles:1",
        type: DraftType.CommitEdit,
        debounceMs: 0,
      })
    );

    expect(result.current.isLoaded).toBe(false);
    expect(result.current.draft).toBeNull();

    await waitFor(() => expect(result.current.isLoaded).toBe(true));
    expect(result.current.draft).toBeNull();
    expect(result.current.isRestored).toBe(false);
  });

  it("restores an existing draft on mount", async () => {
    // Pre-seed IDB.
    const { result: seeder } = renderHook(() =>
      useLocalDraft<EditorState>({
        key: "commit-edit:bundles:1",
        type: DraftType.CommitEdit,
        debounceMs: 0,
      })
    );
    await waitFor(() => expect(seeder.current.isLoaded).toBe(true));
    act(() => seeder.current.saveDraft({ exercises: [1, 2] }));
    await waitFor(() => expect(seeder.current.lastSavedAt).not.toBeNull());

    // Mount a fresh hook with the same key.
    const { result } = renderHook(() =>
      useLocalDraft<EditorState>({
        key: "commit-edit:bundles:1",
        type: DraftType.CommitEdit,
        debounceMs: 0,
      })
    );
    await waitFor(() => expect(result.current.isLoaded).toBe(true));
    expect(result.current.isRestored).toBe(true);
    expect(result.current.draft).not.toBeNull();
    expect(result.current.draft!.data).toEqual({ exercises: [1, 2] });
  });

  it("saveDraft writes to IDB and updates lastSavedAt", async () => {
    const { result } = renderHook(() =>
      useLocalDraft<EditorState>({
        key: "k",
        type: DraftType.CommitEdit,
        debounceMs: 0,
      })
    );
    await waitFor(() => expect(result.current.isLoaded).toBe(true));

    act(() => result.current.saveDraft({ exercises: [42] }));
    await waitFor(() => expect(result.current.lastSavedAt).not.toBeNull());

    const stored = await loadDraft("k");
    expect(stored).not.toBeNull();
    expect(stored!.data).toEqual({ exercises: [42] });
  });

  it("clearDraft removes the record from IDB", async () => {
    const { result } = renderHook(() =>
      useLocalDraft<EditorState>({
        key: "k",
        type: DraftType.CommitEdit,
        debounceMs: 0,
      })
    );
    await waitFor(() => expect(result.current.isLoaded).toBe(true));

    act(() => result.current.saveDraft({ exercises: [1] }));
    await waitFor(() => expect(result.current.lastSavedAt).not.toBeNull());

    await act(async () => {
      await result.current.clearDraft();
    });

    expect(result.current.draft).toBeNull();
    expect(result.current.lastSavedAt).toBeNull();
    expect(await loadDraft("k")).toBeNull();
  });

  // RT-26 regression canary (2026-04-19). The commit editors compute
  // `draftKey = <id> !== null ? \`commit-edit:…:\${id}\` : ""` and
  // guard hydration on `!hydrated && parentCommit && draft.isLoaded`.
  // Pre-fix, the mount effect fired the loadDraft IIFE unconditionally
  // — even with `key=""` — and set `isLoaded=true` in the finally
  // block, which let the hydration gate pass on the empty-key
  // iteration and silently restore the parent-commit state instead of
  // the user's draft. The fix short-circuits the effect when `key` is
  // empty, so `isLoaded` stays false until a real key arrives. These
  // three tests pin that contract at the hook level so the workspace
  // Playwright pin (integration-level) isn't the only guard.

  it("RT-26: stays isLoaded=false while key is empty", async () => {
    const { result } = renderHook(() =>
      useLocalDraft<EditorState>({
        key: "",
        type: DraftType.CommitEdit,
        debounceMs: 0,
      })
    );

    // Give any stray async pass a beat to resolve — the assertion is
    // that NOTHING happens, so a waitFor here would hang forever.
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(result.current.isLoaded).toBe(false);
    expect(result.current.draft).toBeNull();
    expect(result.current.isRestored).toBe(false);
    expect(result.current.lastSavedAt).toBeNull();
  });

  it("RT-26: flips to isLoaded=true once an empty key transitions to a real key", async () => {
    const { result, rerender } = renderHook(
      ({ key }: { key: string }) =>
        useLocalDraft<EditorState>({
          key,
          type: DraftType.CommitEdit,
          debounceMs: 0,
        }),
      { initialProps: { key: "" } }
    );

    // Empty-key pass never flips isLoaded.
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(result.current.isLoaded).toBe(false);

    // Real key arrives (e.g. bundleQuery resolves in the consumer).
    rerender({ key: "commit-edit:bundles:7" });
    await waitFor(() => expect(result.current.isLoaded).toBe(true));
    expect(result.current.draft).toBeNull();
    expect(result.current.isRestored).toBe(false);
  });

  it("RT-26: resets per-key state across a real-key transition", async () => {
    // Pre-seed IDB with a record at keyA so the first mount sees an
    // `isRestored=true` pass, then prove the per-key reset on transition.
    const { result: seeder } = renderHook(() =>
      useLocalDraft<EditorState>({
        key: "commit-edit:bundles:1",
        type: DraftType.CommitEdit,
        debounceMs: 0,
      })
    );
    await waitFor(() => expect(seeder.current.isLoaded).toBe(true));
    act(() => seeder.current.saveDraft({ exercises: [99] }));
    await waitFor(() => expect(seeder.current.lastSavedAt).not.toBeNull());
    cleanup();

    const { result, rerender } = renderHook(
      ({ key }: { key: string }) =>
        useLocalDraft<EditorState>({
          key,
          type: DraftType.CommitEdit,
          debounceMs: 0,
        }),
      { initialProps: { key: "commit-edit:bundles:1" } }
    );
    await waitFor(() => expect(result.current.isLoaded).toBe(true));
    expect(result.current.isRestored).toBe(true);
    expect(result.current.draft!.data).toEqual({ exercises: [99] });

    // Switch to a different key that has NO stored draft. State must
    // reset — pre-fix, isLoaded + isRestored would leak from the
    // prior key and the consumer's hydration gate would fire against
    // a stale draft reference.
    rerender({ key: "commit-edit:bundles:2" });
    // Immediately after rerender, the effect has synchronously reset
    // state before dispatching the new async load.
    expect(result.current.isLoaded).toBe(false);
    expect(result.current.draft).toBeNull();
    expect(result.current.isRestored).toBe(false);
    expect(result.current.lastSavedAt).toBeNull();

    await waitFor(() => expect(result.current.isLoaded).toBe(true));
    expect(result.current.draft).toBeNull();
    expect(result.current.isRestored).toBe(false);
  });

  it("debounces writes when debounceMs > 0", async () => {
    const { result } = renderHook(() =>
      useLocalDraft<EditorState>({
        key: "debounced",
        type: DraftType.CommitEdit,
        debounceMs: 50,
      })
    );
    await waitFor(() => expect(result.current.isLoaded).toBe(true));

    act(() => {
      result.current.saveDraft({ exercises: [1] });
      result.current.saveDraft({ exercises: [1, 2] });
      result.current.saveDraft({ exercises: [1, 2, 3] });
    });
    // Before the debounce window expires the IDB has not been written.
    expect(await loadDraft("debounced")).toBeNull();
    // Wait past the debounce window.
    await new Promise((resolve) => setTimeout(resolve, 80));
    const stored = await loadDraft("debounced");
    expect(stored).not.toBeNull();
    expect(stored!.data).toEqual({ exercises: [1, 2, 3] });
  });
});
