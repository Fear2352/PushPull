"use client";

import { useEffect, useState } from "react";
import { listDrafts, DRAFTS_CHANGED_EVENT } from "@/lib/idb/drafts";
import type { DraftFilter, DraftRecord } from "@/lib/idb/types";

/**
 * Live list of IDB drafts matching the given filter. Refetches on every
 * `drafts:changed` event so the workspace page stays in sync with
 * concurrent edits in other tabs of the same browser session.
 *
 * Mirrors `useDraftCounts`'s subscription pattern but returns the full
 * records instead of a count, since the workspace UI needs the metadata
 * (parentCommitHash, conflictsResolved, etc.) to render each card.
 *
 * The filter object should be referentially stable (memoize at the call
 * site) to avoid re-running the effect on every render — the hook
 * deliberately does not deep-compare.
 */
export function useDraftList(filter: DraftFilter = {}) {
  const [drafts, setDrafts] = useState<DraftRecord[] | null>(null);
  const [error, setError] = useState<unknown>(null);

  useEffect(() => {
    let cancelled = false;

    async function refresh() {
      try {
        const list = await listDrafts(filter);
        if (cancelled) return;
        setDrafts(list);
      } catch (err) {
        if (cancelled) return;
        setError(err);
        setDrafts([]);
      }
    }

    void refresh();
    const handler = () => void refresh();
    if (typeof window !== "undefined") {
      window.addEventListener(DRAFTS_CHANGED_EVENT, handler);
    }
    return () => {
      cancelled = true;
      if (typeof window !== "undefined") {
        window.removeEventListener(DRAFTS_CHANGED_EVENT, handler);
      }
    };
    // The filter object is captured by reference; callers must memoize.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [filter.type, filter.repoType, filter.repoId]);

  return {
    /** `null` while loading, `[]` once we know the store is empty. */
    drafts,
    isLoading: drafts === null,
    error,
  };
}
