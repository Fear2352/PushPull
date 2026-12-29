"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  deleteDraft,
  loadDraft,
  saveDraft,
} from "@/lib/idb/drafts";
import type {
  DraftRecord,
  DraftRepoType,
  DraftType,
} from "@/lib/idb/types";

/**
 * Hook that wires a piece of editor state to the local IndexedDB draft store.
 *
 *   1. **On mount**: reads any existing draft for `key`. If one is found, the
 *      caller can decide whether to restore it (via `draft` + the
 *      `isRestored` flag).
 *   2. **On each call to `saveDraft(payload)`**: schedules a debounced write
 *      to IDB (default 500 ms). Rapid edits coalesce into a single write.
 *   3. **On unmount**: flushes any pending debounced write so closing the
 *      tab does not lose the most recent edit.
 *   4. **On `clearDraft()`**: removes the record from IDB and cancels any
 *      pending write. Called by the parent component on a successful API
 *      submission.
 *
 * The generic `T` is the shape of the editor payload. Callers should always
 * narrow it (e.g. `useLocalDraft<CommitEditorState>(...)`) instead of
 * leaving it as `unknown`.
 *
 * Behavioural notes:
 *  - The hook does NOT store React state for the payload itself — that
 *    belongs in the calling component, where it usually drives a form.
 *    The hook only owns the IDB side.
 *  - `lastSavedAt` updates after every successful write. Components can use
 *    it to drive a `<DraftIndicator />` flash.
 *  - All IDB calls are wrapped in try/catch — IndexedDB can throw on quota
 *    or private-mode errors. Failures degrade gracefully (the editor still
 *    works, just without local persistence).
 */

export interface UseLocalDraftParams {
  key: string;
  type: DraftType;
  repoType?: DraftRepoType;
  repoId?: number;
  ownerUsername?: string;
  repoSlug?: string;
  repoName?: string;
  parentCommitHash?: string;
  /** Override the default 500 ms debounce. Tests use 0. */
  debounceMs?: number;
}

export interface UseLocalDraftResult<T> {
  /** The restored draft on mount, or `null` if none / still loading. */
  draft: DraftRecord | null;
  /** True once the initial load attempt has completed. */
  isLoaded: boolean;
  /** True if a draft was restored from IDB on this mount. */
  isRestored: boolean;
  /** ISO timestamp of the last successful write, or null. */
  lastSavedAt: string | null;
  /** Schedule a debounced write of `payload` to IDB. */
  saveDraft: (payload: T) => void;
  /** Delete the record and cancel any pending write. */
  clearDraft: () => Promise<void>;
}

const DEFAULT_DEBOUNCE_MS = 500;

export function useLocalDraft<T>(
  params: UseLocalDraftParams
): UseLocalDraftResult<T> {
  const {
    key,
    type,
    repoType,
    repoId,
    ownerUsername,
    repoSlug,
    repoName,
    parentCommitHash,
    debounceMs = DEFAULT_DEBOUNCE_MS,
  } = params;

  const [draft, setDraft] = useState<DraftRecord | null>(null);
  const [isLoaded, setIsLoaded] = useState(false);
  const [isRestored, setIsRestored] = useState(false);
  const [lastSavedAt, setLastSavedAt] = useState<string | null>(null);

  // Pending debounced payload + timer. We hold these in refs so the
  // saveDraft callback identity stays stable across renders, and so the
  // unmount cleanup can flush whatever is queued.
  const pendingPayloadRef = useRef<{ payload: T } | null>(null);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  // True after `clearDraft` runs — guards against a stale debounced write
  // re-creating the record after the user submits.
  const clearedRef = useRef(false);
  // True after unmount so async IDB resolutions don't `setState` on a
  // detached component.
  const mountedRef = useRef(true);

  // -- Mount: attempt restore -------------------------------------------------
  useEffect(() => {
    mountedRef.current = true;

    // Empty / falsy key → the consumer doesn't know the asset id yet
    // (e.g. bundleId is still pending from bundleQuery). Hold
    // isLoaded=false until a real key arrives so the consumer's
    // hydration gate waits for the real draft query instead of racing
    // on the empty-key load and falling into the parent-commit branch
    // (RT-26, 2026-04-19 — affected all three commit editors).
    if (!key) {
      setIsLoaded(false);
      setDraft(null);
      setIsRestored(false);
      setLastSavedAt(null);
      return;
    }

    // Reset per-key state before starting the new load. Without this
    // reset, a stale isLoaded=true from a prior empty-key or earlier-key
    // load would leak across the key transition and the hydration gate
    // in the consumer would evaluate against the wrong draft.
    setIsLoaded(false);
    setDraft(null);
    setIsRestored(false);
    setLastSavedAt(null);

    let cancelled = false;
    (async () => {
      try {
        const existing = await loadDraft(key);
        if (cancelled || !mountedRef.current) return;
        if (existing) {
          setDraft(existing);
          setIsRestored(true);
          setLastSavedAt(existing.updatedAt);
        }
      } catch {
        // Swallow IDB read failures — the editor remains usable.
      } finally {
        if (!cancelled && mountedRef.current) {
          setIsLoaded(true);
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [key]);

  // -- Internal: write to IDB right now --------------------------------------
  const writeNow = useCallback(
    async (payload: T): Promise<void> => {
      if (clearedRef.current) return;
      try {
        const saved = await saveDraft({
          key,
          type,
          repoType,
          repoId,
          ownerUsername,
          repoSlug,
          repoName,
          parentCommitHash,
          data: payload,
        });
        if (!mountedRef.current) return;
        setDraft(saved);
        setLastSavedAt(saved.updatedAt);
      } catch {
        // Swallow IDB write failures — the editor remains usable.
      }
    },
    [
      key,
      type,
      repoType,
      repoId,
      ownerUsername,
      repoSlug,
      repoName,
      parentCommitHash,
    ]
  );

  // -- Public: schedule a debounced save -------------------------------------
  const scheduleSave = useCallback(
    (payload: T): void => {
      // Re-arm: a fresh save call clears the cleared flag so this draft can
      // be re-created after a clearDraft() (e.g. user edits again after a
      // failed submit clears local state).
      clearedRef.current = false;
      pendingPayloadRef.current = { payload };
      if (timerRef.current !== null) {
        clearTimeout(timerRef.current);
      }
      // debounceMs === 0 → write synchronously on the next microtask. Used
      // by tests to avoid timer juggling.
      if (debounceMs <= 0) {
        timerRef.current = null;
        void writeNow(payload);
        return;
      }
      timerRef.current = setTimeout(() => {
        timerRef.current = null;
        const queued = pendingPayloadRef.current;
        pendingPayloadRef.current = null;
        if (queued !== null) {
          void writeNow(queued.payload);
        }
      }, debounceMs);
    },
    [debounceMs, writeNow]
  );

  // -- Public: clear the draft and cancel pending writes ---------------------
  const clearDraft = useCallback(async (): Promise<void> => {
    clearedRef.current = true;
    if (timerRef.current !== null) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    pendingPayloadRef.current = null;
    try {
      await deleteDraft(key);
    } catch {
      // Swallow — the in-memory state still resets.
    }
    if (!mountedRef.current) return;
    setDraft(null);
    setIsRestored(false);
    setLastSavedAt(null);
  }, [key]);

  // -- Unmount: flush any queued write ---------------------------------------
  useEffect(() => {
    return () => {
      mountedRef.current = false;
      if (timerRef.current !== null) {
        clearTimeout(timerRef.current);
        timerRef.current = null;
        const queued = pendingPayloadRef.current;
        pendingPayloadRef.current = null;
        if (queued !== null && !clearedRef.current) {
          // Fire-and-forget — the component is gone, but we still want the
          // record persisted so the next mount can restore it.
          void writeNow(queued.payload);
        }
      }
    };
    // We intentionally exclude `writeNow` so the unmount handler captures the
    // most recent closure (React would otherwise re-run the cleanup on every
    // render, which would mean the cleanup never sees a queued payload).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return {
    draft,
    isLoaded,
    isRestored,
    lastSavedAt,
    saveDraft: scheduleSave,
    clearDraft,
  };
}
