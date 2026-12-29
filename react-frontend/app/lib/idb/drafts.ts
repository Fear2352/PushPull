// CRUD operations on the draft store.
//
// Each function opens the singleton DB connection (cheap after the first
// call), runs a single transaction, and returns. The functions are
// deliberately tiny — components compose them via `useLocalDraft` and the
// workspace page reads via `listDrafts`/`countDrafts`.
//
// All operations broadcast a `drafts:changed` window event after a write so
// observers (sidebar badges, draft indicator) can refresh without polling.
// In multi-tab scenarios, IndexedDB itself is shared between tabs but the
// custom event is per-tab; cross-tab refresh would require BroadcastChannel
// — defer until proven necessary.

import { getDb, DRAFTS_STORE } from "./db";
import type {
  DraftRecord,
  DraftFilter,
  DraftType,
  DraftRepoType,
} from "./types";

export const DRAFTS_CHANGED_EVENT = "drafts:changed";

function notifyChanged(): void {
  if (typeof window === "undefined") return;
  try {
    window.dispatchEvent(new Event(DRAFTS_CHANGED_EVENT));
  } catch {
    // ignore: tests with mock window may not support CustomEvent.
  }
}

/**
 * Inserts or updates a draft. Always stamps `updatedAt` to the current
 * time. `createdAt` is preserved if the record already exists, otherwise
 * set to now.
 */
export async function saveDraft(
  record: Omit<DraftRecord, "createdAt" | "updatedAt"> & {
    createdAt?: string;
    updatedAt?: string;
  }
): Promise<DraftRecord> {
  const db = await getDb();
  const now = new Date().toISOString();
  const tx = db.transaction(DRAFTS_STORE, "readwrite");
  const store = tx.objectStore(DRAFTS_STORE);
  const existing = await store.get(record.key);
  const merged: DraftRecord = {
    ...record,
    createdAt: existing?.createdAt ?? record.createdAt ?? now,
    updatedAt: now,
  };
  await store.put(merged);
  await tx.done;
  notifyChanged();
  return merged;
}

/**
 * Reads a draft by its key. Returns `null` when no record exists.
 */
export async function loadDraft(key: string): Promise<DraftRecord | null> {
  const db = await getDb();
  const result = await db.get(DRAFTS_STORE, key);
  return result ?? null;
}

/**
 * Lists drafts, optionally filtered by type and/or repo. The most-recently-
 * updated draft sorts first.
 */
export async function listDrafts(
  filter: DraftFilter = {}
): Promise<DraftRecord[]> {
  const db = await getDb();
  let records: DraftRecord[];

  if (filter.type !== undefined) {
    records = await db.getAllFromIndex(DRAFTS_STORE, "by-type", filter.type);
  } else if (filter.repoType !== undefined && filter.repoId !== undefined) {
    records = await db.getAllFromIndex(DRAFTS_STORE, "by-repo", [
      filter.repoType,
      filter.repoId,
    ]);
  } else {
    records = await db.getAll(DRAFTS_STORE);
  }

  // Apply remaining filters in JS (the indices above only cover the most
  // common queries; combined filters are rare enough that a JS pass is
  // simpler than maintaining more compound indices).
  if (filter.type !== undefined) {
    records = records.filter((r) => r.type === filter.type);
  }
  if (filter.repoType !== undefined) {
    records = records.filter((r) => r.repoType === filter.repoType);
  }
  if (filter.repoId !== undefined) {
    records = records.filter((r) => r.repoId === filter.repoId);
  }

  records.sort((a, b) => (a.updatedAt < b.updatedAt ? 1 : -1));
  return records;
}

/**
 * Deletes a draft. No-op if the key does not exist.
 */
export async function deleteDraft(key: string): Promise<void> {
  const db = await getDb();
  await db.delete(DRAFTS_STORE, key);
  notifyChanged();
}

/**
 * Counts drafts matching the filter. Implemented in terms of `listDrafts`
 * to keep the filter logic in one place; switch to a count cursor if this
 * ever shows up in profiling.
 */
export async function countDrafts(filter: DraftFilter = {}): Promise<number> {
  const list = await listDrafts(filter);
  return list.length;
}

/**
 * Convenience: counts drafts for a specific repo (commit-edit only —
 * merge-resolution was removed in UI Polish Phase 63 / MT-182).
 */
export async function countDraftsByRepo(
  repoType: DraftRepoType,
  repoId: number
): Promise<number> {
  return countDrafts({ repoType, repoId });
}

/**
 * Test/dev helper: clears the entire store. Used between tests so each
 * starts with a clean slate.
 */
export async function clearAllDrafts(): Promise<void> {
  const db = await getDb();
  await db.clear(DRAFTS_STORE);
  notifyChanged();
}

// Re-export the constant DraftType-string union helpers for downstream
// consumers that prefer to import everything from this module.
export type { DraftRecord, DraftFilter, DraftType, DraftRepoType };
