"use client";

import { useEffect, useState } from "react";
import {
  countDraftsByRepo,
  DRAFTS_CHANGED_EVENT,
} from "@/lib/idb/drafts";
import type { DraftRepoType } from "@/lib/idb/types";

/**
 * Returns the live count of IDB drafts scoped to a specific repo (the
 * commit-edit type only — the legacy merge-resolution type was removed
 * in UI Polish Phase 63 / MT-182). Used by the repo detail page to show
 * a "drafts" indicator near the tab bar.
 *
 * Same subscribe/refresh pattern as `useDraftCounts` — listens for the
 * `drafts:changed` window event so any save/delete elsewhere in the tab
 * updates the count without polling. Returns 0 when `repoId === null`.
 *
 * The `repoId` prop is mirrored via the React 19 "set state during
 * render" sentinel pattern so an external repoId change (e.g., the user
 * navigates between two bundles in the same tab) resets the count to 0
 * synchronously before the effect re-runs — no cascading setState in a
 * useEffect. See https://react.dev/reference/react/useState#storing-information-from-previous-renders
 */
export function useRepoDraftCount(
  repoType: DraftRepoType,
  repoId: number | null
): number {
  const [count, setCount] = useState(0);
  const [lastSeenRepoId, setLastSeenRepoId] = useState<number | null>(repoId);
  if (repoId !== lastSeenRepoId) {
    setLastSeenRepoId(repoId);
    setCount(0);
  }

  useEffect(() => {
    if (repoId === null) return;
    let cancelled = false;

    async function refresh() {
      try {
        const n = await countDraftsByRepo(repoType, repoId as number);
        if (!cancelled) setCount(n);
      } catch {
        if (!cancelled) setCount(0);
      }
    }

    void refresh();
    const handler = () => void refresh();
    window.addEventListener(DRAFTS_CHANGED_EVENT, handler);
    return () => {
      cancelled = true;
      window.removeEventListener(DRAFTS_CHANGED_EVENT, handler);
    };
  }, [repoType, repoId]);

  return count;
}
