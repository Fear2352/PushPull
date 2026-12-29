"use client";

import Link from "next/link";
import { UserPlus, UserMinus, User as UserIcon } from "lucide-react";
import { useFollowMutation } from "@/lib/hooks/useFollowMutation";

/**
 * Single row in a follower / following list.
 *
 * Renders the user's @username (linked to their profile) plus an inline
 * Follow/Unfollow button when the viewer is authenticated and is not
 * looking at themself. The button uses the shared `useFollowMutation`
 * hook so the optimistic logic is identical to the profile-page header.
 *
 * The list endpoints (`GET /users/{username}/followers|following`) return
 * `FollowResource` rows (`{id, username, created_at, is_following}`).
 * Phase 65 / MT-172 added `is_following` to the response so the parent
 * can drive the per-row Follow / Unfollow toggle from the server-truth
 * relationship — pre-Phase-65 the parent hardcoded `false`, so the
 * button always read "Follow" and the click always POSTed an idempotent
 * re-follow. The `useFollowMutation` cache invalidation refetches the
 * list after a toggle so the new `is_following` value lands.
 *
 * The component is structurally typed (`{id, username}`) so it can also
 * render against a richer `User` shape — the unit tests use sample
 * `User` objects.
 */
export function UserListItem({
  user,
  isSelf,
  authViewerExists,
  // The viewer's known follow state for this row.
  currentlyFollowing,
}: {
  user: { id: number; username: string };
  isSelf: boolean;
  authViewerExists: boolean;
  currentlyFollowing: boolean;
}) {
  const follow = useFollowMutation(user.username);

  // Show the follow button only when an authenticated user is looking at
  // someone else's row. The "follow yourself" case is blocked by the
  // backend (422) but we hide the button anyway to avoid the obvious dead
  // affordance.
  const showFollowButton = authViewerExists && !isSelf;

  return (
    <li className="user-list-item">
      <Link
        href={`/users/${user.username}`}
        className="user-list-item-link"
      >
        <span className="user-list-item-avatar" aria-hidden="true">
          <UserIcon size={16} />
        </span>
        <span className="user-list-item-username">@{user.username}</span>
      </Link>

      {showFollowButton ? (
        <button
          type="button"
          className={currentlyFollowing ? "btn-ghost" : "btn-primary"}
          onClick={() => follow.toggle(currentlyFollowing)}
          disabled={follow.isPending}
          aria-pressed={currentlyFollowing}
          aria-label={
            currentlyFollowing
              ? `Unfollow ${user.username}`
              : `Follow ${user.username}`
          }
        >
          {currentlyFollowing ? (
            <>
              <UserMinus size={14} aria-hidden="true" />
              {follow.isPending ? "Updating..." : "Unfollow"}
            </>
          ) : (
            <>
              <UserPlus size={14} aria-hidden="true" />
              {follow.isPending ? "Updating..." : "Follow"}
            </>
          )}
        </button>
      ) : null}
    </li>
  );
}
