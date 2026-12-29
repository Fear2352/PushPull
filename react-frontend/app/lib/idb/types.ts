// IndexedDB draft record types.
//
// IDB acts as the local "filesystem" for editor state that has not yet been
// pushed to the API. There are three discrete kinds of drafts (commit edits,
// merge resolutions, in-progress workout logs) that share a single object
// store keyed by a structured string. The shape below mirrors the
// architecture doc — keep them in sync.

export const DraftType = {
  CommitEdit: "commit-edit",
  WorkoutLog: "workout-log",
} as const;

export type DraftType = (typeof DraftType)[keyof typeof DraftType];

/**
 * Repository type used by commit-edit drafts. Workout logs are not tied
 * to a repo (they belong to a workout commit, not the workout repo
 * itself).
 *
 * UI Polish Phase 63 (MT-182): the prior `merge-resolution` draft type
 * was dropped from the union when Merge + Squash UI was removed. The DB
 * upgrade to v3 wipes any stale `merge-resolution` rows on next app load
 * (see `lib/idb/db.ts`).
 */
export type DraftRepoType = "bundles" | "workouts" | "programs";

export interface DraftRecord {
  /**
   * Compound key. Conventions per draft type:
   *   commit-edit:        `commit-edit:{repoType}:{repoId}`
   *   workout-log:        `workout-log:new:{sessionId}` or
   *                       `workout-log:program:{userActiveProgramId}:{sessionId}`
   * `key` is the IDB primary key (`keyPath: "key"`).
   */
  key: string;
  type: DraftType;
  /** Set for commit-edit. Omitted for workout-log. */
  repoType?: DraftRepoType;
  /** Set for commit-edit. Omitted for workout-log. */
  repoId?: number;
  /** Repo owner username. Used by workspace page to render Continue links. */
  ownerUsername?: string;
  /** Repo slug. Used by workspace page to render Continue links. */
  repoSlug?: string;
  /** Repo display name. Cached so the workspace page doesn't need an API call. */
  repoName?: string;
  /** 7-char hash of the parent commit (commit-edit only). */
  parentCommitHash?: string;
  /**
   * The actual editor payload. Each consumer narrows this to its own type
   * via the `useLocalDraft<T>()` generic. Keeping it `unknown` here forces
   * callers to type-assert at the boundary instead of leaking `any`.
   */
  data: unknown;
  createdAt: string;
  updatedAt: string;
}

/** Filter object for `listDrafts()` and `countDrafts()`. */
export interface DraftFilter {
  type?: DraftType;
  repoType?: DraftRepoType;
  repoId?: number;
}

/**
 * Recent discover search query persisted locally. Privacy-local only —
 * never synced to the backend. FIFO-evicted at {@link SEARCH_HISTORY_MAX}
 * entries. See `lib/idb/searchHistory.ts` for CRUD helpers and the
 * `useSearchHistory` hook for the live-subscription wrapper.
 */
export interface SearchHistoryEntry {
  /** UUID primary key. */
  id: string;
  /** The raw input string the user typed. */
  query: string;
  /** Insert time in milliseconds since the epoch. */
  timestamp: number;
  /** Result count returned by the search, when known at the call site. */
  resultCount?: number;
}

/** Hard cap on stored search-history entries. FIFO above this count. */
export const SEARCH_HISTORY_MAX = 20;
