"use client";

import { useMemo } from "react";

/**
 * Pure derivation of the current user's permissions on a single repo
 * (bundle / workout / program). The hook does NOT fetch — it expects the
 * parent page to have already loaded the repo and pass the creator id.
 *
 * After the 2026-04-25 rip, the access matrix collapses to:
 *
 * | Role            | View | Star | Fork | Edit | Delete | Commit | Merge | Squash |
 * |-----------------|------|------|------|------|--------|--------|-------|--------|
 * | Owner           |  ✓   |  ✓   |  —   |  ✓   |   ✓    |   ✓    |   ✓   |   ✓    |
 * | Viewer (auth)   |  ✓   |  ✓   |  ✓   |  —   |   —    |   —    |   —   |   —    |
 * | Unauthenticated |  ✓   |  —   |  —   |  —   |   —    |   —    |   —   |   —    |
 *
 * The backend Gate is the actual security boundary; this hook only gates
 * the UI.
 *
 * @param currentUserId The signed-in user's id, or `null` if logged out.
 * @param creatorId     The repo owner's user id (from the repo response's
 *                      `creator.id`). Pass `null` while the repo is
 *                      still loading — the hook degrades gracefully.
 */
export interface RepoAccessRole {
  isOwner: boolean;
  isAuthenticated: boolean;
  /** Owner only — mirrors backend `Gate::createCommit`. */
  canCommit: boolean;
  /** Owner only — mirrors backend `Gate::merge`. */
  canMerge: boolean;
  /** Owner only — mirrors backend `Gate::squash`. */
  canSquash: boolean;
  /** Owner only. */
  canDelete: boolean;
  /** Owner only — gates name, visibility, is_library updates. */
  canEditMetadata: boolean;
  /** Owner only — gates description-level updates. */
  canEditDescription: boolean;
  /** Authenticated viewer (not owner). */
  canFork: boolean;
}

export function useRepoAccessRole(
  currentUserId: number | null | undefined,
  creatorId: number | null | undefined,
): RepoAccessRole {
  return useMemo(() => {
    const isAuthenticated = currentUserId != null;
    const isOwner =
      isAuthenticated && creatorId != null && currentUserId === creatorId;

    return {
      isOwner,
      isAuthenticated,
      canCommit: isOwner,
      canMerge: isOwner,
      canSquash: isOwner,
      canDelete: isOwner,
      canEditMetadata: isOwner,
      canEditDescription: isOwner,
      canFork: isAuthenticated && !isOwner,
    };
  }, [currentUserId, creatorId]);
}
