"use client";

import { useCallback, useEffect, useState } from "react";
import {
  addQuery as addQueryInternal,
  clearHistory as clearHistoryInternal,
  deleteHistoryEntry as deleteHistoryEntryInternal,
  listHistory,
  SEARCH_HISTORY_CHANGED_EVENT,
} from "@/lib/idb/searchHistory";
import type { SearchHistoryEntry } from "@/lib/idb/types";

export interface UseSearchHistoryResult {
  /** Recent queries, newest-first, capped at `limit`. */
  history: SearchHistoryEntry[];
  /** True once the initial IDB read has settled. */
  isLoaded: boolean;
  /** Persist a query (or refresh the timestamp of the most recent match). */
  addQuery: (query: string, resultCount?: number) => Promise<void>;
  /** Remove a single history entry. */
  removeQuery: (id: string) => Promise<void>;
  /** Wipe the entire search-history store. */
  clearHistory: () => Promise<void>;
}

/**
 * Live-subscribed view of the `search-history` IDB store.
 *
 * Mirrors the {@link useDraftCounts} pattern: a window-level
 * `search-history:changed` event is broadcast after every write, and
 * this hook refreshes its list on each event. No polling. No setState
 * inside a conditional effect body — the refresh effect always runs on
 * mount and listens for changes from then on.
 */
export function useSearchHistory(limit = 10): UseSearchHistoryResult {
  const [history, setHistory] = useState<SearchHistoryEntry[]>([]);
  const [isLoaded, setIsLoaded] = useState(false);

  useEffect(() => {
    let cancelled = false;

    async function refresh() {
      try {
        const entries = await listHistory(limit);
        if (cancelled) return;
        setHistory(entries);
      } catch {
        // IDB unavailable (SSR boundary, private mode) — leave list empty.
      } finally {
        if (!cancelled) setIsLoaded(true);
      }
    }

    void refresh();
    const handler = () => void refresh();
    window.addEventListener(SEARCH_HISTORY_CHANGED_EVENT, handler);
    return () => {
      cancelled = true;
      window.removeEventListener(SEARCH_HISTORY_CHANGED_EVENT, handler);
    };
  }, [limit]);

  const addQuery = useCallback(
    async (query: string, resultCount?: number): Promise<void> => {
      try {
        await addQueryInternal(query, resultCount);
      } catch {
        // Swallow — history is best-effort.
      }
    },
    []
  );

  const removeQuery = useCallback(async (id: string): Promise<void> => {
    try {
      await deleteHistoryEntryInternal(id);
    } catch {
      // Swallow.
    }
  }, []);

  const clearHistory = useCallback(async (): Promise<void> => {
    try {
      await clearHistoryInternal();
    } catch {
      // Swallow.
    }
  }, []);

  return { history, isLoaded, addQuery, removeQuery, clearHistory };
}
