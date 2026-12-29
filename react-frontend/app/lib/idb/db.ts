// IndexedDB connection setup for the local persistence layer.
//
// The database hosts two independent object stores:
//
//   - `drafts`         — commit edits, merge resolutions, in-progress
//                        workout logs. Keyed by the structured `key`
//                        string defined in `./types.ts`. Two indices
//                        accelerate the queries the app actually makes:
//                          · `by-type` — `countDrafts(type)` /
//                             `listDrafts({ type })` (sidebar badges).
//                          · `by-repo` — compound `[repoType, repoId]`
//                             for commit edits + merge resolutions on
//                             the same bundle / workout / program.
//
//   - `search-history` — recent discover search queries (feature 08).
//                        Keyed by a UUID `id`; a `by-timestamp` index
//                        supports recent-first reads. FIFO-evicted at
//                        20 entries.
//
// `getDb()` returns a singleton Promise so concurrent callers share one
// open connection. The connection is opened lazily on first use so that
// server-side code (Next.js RSC) never tries to touch IndexedDB.
//
// Version history:
//   v1 — initial `drafts` store + `by-type` / `by-repo` indices.
//   v2 — added `search-history` store + `by-timestamp` index.
//   v3 — UI Polish Phase 63 (MT-182): wipe stale `merge-resolution`
//        draft rows after Merge + Squash UI was removed. The store
//        schema is unchanged; the upgrade is a one-time data scrub.

import { openDB, type IDBPDatabase, type DBSchema } from "idb";
import type {
  DraftRecord,
  DraftType,
  DraftRepoType,
  SearchHistoryEntry,
} from "./types";

export const DB_NAME = "pushpull-drafts";
export const DB_VERSION = 3;
export const DRAFTS_STORE = "drafts";
export const SEARCH_HISTORY_STORE = "search-history";

interface PushPullDraftsDB extends DBSchema {
  drafts: {
    key: string;
    value: DraftRecord;
    indexes: {
      "by-type": DraftType;
      "by-repo": [DraftRepoType, number];
    };
  };
  "search-history": {
    key: string;
    value: SearchHistoryEntry;
    indexes: {
      "by-timestamp": number;
    };
  };
}

let dbPromise: Promise<IDBPDatabase<PushPullDraftsDB>> | null = null;

/**
 * Returns a singleton open connection to the drafts database. Throws when
 * called from a non-browser context (server-rendered code) since IndexedDB
 * does not exist there.
 */
export function getDb(): Promise<IDBPDatabase<PushPullDraftsDB>> {
  if (typeof indexedDB === "undefined") {
    return Promise.reject(
      new Error("IndexedDB is not available in this environment")
    );
  }
  if (dbPromise === null) {
    dbPromise = openDB<PushPullDraftsDB>(DB_NAME, DB_VERSION, {
      upgrade(db, oldVersion, _newVersion, transaction) {
        // v1 → drafts store + its two indices.
        if (oldVersion < 1) {
          if (!db.objectStoreNames.contains(DRAFTS_STORE)) {
            const store = db.createObjectStore(DRAFTS_STORE, {
              keyPath: "key",
            });
            store.createIndex("by-type", "type", { unique: false });
            store.createIndex("by-repo", ["repoType", "repoId"], {
              unique: false,
            });
          }
        }
        // v2 → search-history store for feature 08 (local recent queries).
        if (oldVersion < 2) {
          if (!db.objectStoreNames.contains(SEARCH_HISTORY_STORE)) {
            const store = db.createObjectStore(SEARCH_HISTORY_STORE, {
              keyPath: "id",
            });
            store.createIndex("by-timestamp", "timestamp", { unique: false });
          }
        }
        // v3 → wipe stale `merge-resolution` rows. UI Polish Phase 63
        // (MT-182) removed the Merge + Squash UI; rows of that type are
        // now unreachable, so we delete them on next app load to keep
        // the store from leaking orphan drafts forever. Uses the upgrade
        // transaction (4th arg of the upgrade callback) so the cursor
        // below participates in the version-change tx.
        if (oldVersion < 3) {
          if (db.objectStoreNames.contains(DRAFTS_STORE)) {
            const store = transaction.objectStore(DRAFTS_STORE);
            // Walk every draft and delete the legacy `merge-resolution`
            // rows. We can't use `index("by-type").openCursor(IDBKeyRange.only("merge-resolution"))`
            // here because the schema's by-type index value is now typed
            // `DraftType`, which no longer admits the legacy string. The
            // full-store walk avoids the type cast.
            store.openCursor().then(async function step(cursor) {
              if (!cursor) return;
              if ((cursor.value as { type: string }).type === "merge-resolution") {
                await cursor.delete();
              }
              await step(await cursor.continue());
            });
          }
        }
      },
      blocked() {
        // A previous connection is open in another tab and is blocking the
        // upgrade. The upgrade will proceed once that tab releases. We log
        // for visibility but do not throw — the consumer can still wait.
        if (typeof console !== "undefined") {
          console.warn(
            "[pushpull] IndexedDB upgrade blocked by another open tab"
          );
        }
      },
      blocking() {
        // Another tab wants to upgrade — close our connection so the new
        // version can install. The next `getDb()` call will reopen.
        dbPromise?.then((db) => db.close());
        dbPromise = null;
      },
      terminated() {
        // Browser killed the connection (e.g. tab put to sleep). Reset so
        // the next call reopens cleanly.
        dbPromise = null;
      },
    });
  }
  return dbPromise;
}

/**
 * Test/dev helper: closes the active connection. The next `getDb()` will
 * open a fresh one. Used in unit tests so each test starts with a clean
 * slate when combined with `indexedDB.deleteDatabase`.
 */
export async function resetDb(): Promise<void> {
  if (dbPromise) {
    const db = await dbPromise;
    db.close();
    dbPromise = null;
  }
}
