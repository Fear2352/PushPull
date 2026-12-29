"use client";

import { useEffect, useState } from "react";
import { countDrafts, DRAFTS_CHANGED_EVENT } from "@/lib/idb/drafts";
import { DraftType } from "@/lib/idb/types";

/**
 * Returns the live count of IDB drafts grouped into the two badges shown
 * on the sidebar:
 *
 *   - `workspace`: total commit-edit drafts (any repo)
 *   - `log`: total workout-log drafts
 *
 * The hook subscribes to the `drafts:changed` event so the counts refresh
 * whenever any saveDraft / deleteDraft / clearAllDrafts call fires
 * elsewhere in the tab. There is no polling.
 */
export function useDraftCounts() {
  const [workspace, setWorkspace] = useState(0);
  const [log, setLog] = useState(0);

  useEffect(() => {
    let cancelled = false;

    async function refresh() {
      try {
        const [edits, logs] = await Promise.all([
          countDrafts({ type: DraftType.CommitEdit }),
          countDrafts({ type: DraftType.WorkoutLog }),
        ]);
        if (cancelled) return;
        setWorkspace(edits);
        setLog(logs);
      } catch {
        // IDB unavailable (e.g. SSR boundary, private mode) — leave counts at 0.
      }
    }

    void refresh();
    const handler = () => void refresh();
    window.addEventListener(DRAFTS_CHANGED_EVENT, handler);
    return () => {
      cancelled = true;
      window.removeEventListener(DRAFTS_CHANGED_EVENT, handler);
    };
  }, []);

  return { workspace, log };
}
