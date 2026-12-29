// CRUD operations on the `search-history` IDB store.
//
// Each function opens the singleton DB connection, runs a single
// transaction, and returns. Writes broadcast the
// `search-history:changed` window event so `useSearchHistory`
// subscribers (the discover dropdown, settings clear action) refresh
// without polling. In multi-tab scenarios IDB itself is shared but the
// event is per-tab; cross-tab sync is explicitly out of scope (plan 08
// "Privacy-local only").

import { getDb, SEARCH_HISTORY_STORE } from "./db";
import {
  SEARCH_HISTORY_MAX,
  type SearchHistoryEntry,
} from "./types";

export const SEARCH_HISTORY_CHANGED_EVENT = "search-history:changed";

function notifyChanged(): void {
  if (typeof window === "undefined") return;
  try {
    window.dispatchEvent(new Event(SEARCH_HISTORY_CHANGED_EVENT));
  } catch {
    // ignore: tests with mock window may not support CustomEvent.
  }
}

function generateId(): string {
  if (
    typeof crypto !== "undefined" &&
    typeof crypto.randomUUID === "function"
  ) {
    return crypto.randomUUID();
  }
  // Fallback for older browsers / test stubs without crypto.randomUUID.
  return `sh_${Date.now().toString(36)}_${Math.random()
    .toString(36)
    .slice(2, 10)}`;
}

/**
 * Lists history entries newest-first. Caller can request a cap (`limit`);
 * omitting it returns up to {@link SEARCH_HISTORY_MAX} entries.
 */
export async function listHistory(
  limit: number = SEARCH_HISTORY_MAX
): Promise<SearchHistoryEntry[]> {
  const db = await getDb();
  const all = await db.getAllFromIndex(
    SEARCH_HISTORY_STORE,
    "by-timestamp"
  );
  // The index sorts ascending by timestamp; reverse for newest-first.
  all.reverse();
  if (limit > 0 && all.length > limit) {
    return all.slice(0, limit);
  }
  return all;
}

/**
 * Inserts a new query, or if the most-recent entry already has the same
 * `query`, refreshes its timestamp and (optionally) result count in place.
 * Enforces FIFO eviction at {@link SEARCH_HISTORY_MAX} entries.
 */
export async function addQuery(
  query: string,
  resultCount?: number
): Promise<SearchHistoryEntry | null> {
  const trimmed = query.trim();
  if (trimmed.length === 0) return null;

  const db = await getDb();
  const tx = db.transaction(SEARCH_HISTORY_STORE, "readwrite");
  const store = tx.objectStore(SEARCH_HISTORY_STORE);
  const index = store.index("by-timestamp");

  // Find the most recent entry (the last key in the ascending index).
  const latestCursor = await index.openCursor(null, "prev");

  // Guarantee a strictly monotonic timestamp. Without this, rapid
  // successive writes inside the same millisecond would tie on the
  // `by-timestamp` index and leave newest-first ordering undefined.
  const prevTs = latestCursor?.value.timestamp ?? 0;
  const now = Math.max(Date.now(), prevTs + 1);

  let saved: SearchHistoryEntry;

  if (latestCursor && latestCursor.value.query === trimmed) {
    // Dedupe: update the existing row rather than inserting a duplicate.
    saved = {
      ...latestCursor.value,
      timestamp: now,
      resultCount: resultCount ?? latestCursor.value.resultCount,
    };
    await latestCursor.update(saved);
  } else {
    saved = {
      id: generateId(),
      query: trimmed,
      timestamp: now,
      resultCount,
    };
    await store.add(saved);

    // FIFO eviction: while over the cap, drop the oldest entry.
    const count = await store.count();
    let excess = count - SEARCH_HISTORY_MAX;
    if (excess > 0) {
      let oldestCursor = await index.openCursor(null, "next");
      while (oldestCursor !== null && excess > 0) {
        await oldestCursor.delete();
        excess -= 1;
        oldestCursor = await oldestCursor.continue();
      }
    }
  }

  await tx.done;
  notifyChanged();
  return saved;
}

/**
 * Removes a single entry by id. No-op if the id is missing.
 */
export async function deleteHistoryEntry(id: string): Promise<void> {
  const db = await getDb();
  await db.delete(SEARCH_HISTORY_STORE, id);
  notifyChanged();
}

/**
 * Clears the entire search-history store.
 */
export async function clearHistory(): Promise<void> {
  const db = await getDb();
  await db.clear(SEARCH_HISTORY_STORE);
  notifyChanged();
}

export type { SearchHistoryEntry };
