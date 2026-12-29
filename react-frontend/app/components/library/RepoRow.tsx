"use client";

import Link from "next/link";
import {
  CalendarDays,
  ClipboardList,
  Dumbbell,
  GitFork,
  Layers,
  Star,
} from "lucide-react";
import type { ReactNode } from "react";
import { VisibilityBadge } from "@/components/assets/VisibilityBadge";
import type { RepoKind } from "@/lib/urls/repoUrls";

/**
 * One-row-per-item renderer shared across every list view (library hub,
 * library/:type, discover, starred). GitHub-style: left icon + title +
 * subtitle, right meta cluster (stars, forks, owner/date badge), and an
 * optional actions slot for per-page controls (unstar, etc).
 *
 * Replaces the card-grid previously used on `/library/:type`, `/discover`,
 * `/starred`. Keeps the density high — this is a list, not a hero tile.
 */

const TYPE_LABEL: Record<RepoKind, string> = {
  exercises: "Exercise",
  bundles: "Bundle",
  workouts: "Workout",
  programs: "Program",
};

const TYPE_ICON: Record<RepoKind, ReactNode> = {
  exercises: <Dumbbell size={14} aria-hidden="true" />,
  bundles: <Layers size={14} aria-hidden="true" />,
  workouts: <ClipboardList size={14} aria-hidden="true" />,
  programs: <CalendarDays size={14} aria-hidden="true" />,
};

function relativeTime(iso: string): string {
  const then = new Date(iso).getTime();
  if (Number.isNaN(then)) return "";
  const seconds = Math.max(0, Math.floor((Date.now() - then) / 1000));
  if (seconds < 60) return "just now";
  if (seconds < 3600) return `${Math.floor(seconds / 60)}m ago`;
  if (seconds < 86400) return `${Math.floor(seconds / 3600)}h ago`;
  if (seconds < 86400 * 7) return `${Math.floor(seconds / 86400)}d ago`;
  return new Date(iso).toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
  });
}

export interface RepoRowProps {
  type: RepoKind;
  href: string;
  name: string;
  description?: string | null;
  creatorUsername?: string;
  visibility: string;
  starsCount: number;
  forksCount?: number;
  /** Shown as the role badge (Owner / other). */
  roleLabel?: string;
  /** Additional flags rendered as muted right-side badges. */
  flags?: ReadonlyArray<{ label: string; variant?: "fork" | "star" }>;
  updatedAt?: string;
  /**
   * Optional latest-commit timestamp. When strictly newer than
   * `updatedAt`, takes precedence in the "Updated X ago" footer.
   * Defensive against the Phase E deploy window where some assets
   * still carry a pre-`$touches` `updated_at` while their freshly
   * committed `latest_commit.created_at` is correct
   * (vcs_engine_fixes.md Phase E.3, MT-168). Drop this prop after
   * the backfill is verified in prod and listings render the same
   * value either way.
   */
  latestCommitAt?: string | null;
  /** Right-side action buttons (e.g. per-page unstar). */
  actions?: ReactNode;
}

/** Pick the "freshest" timestamp between asset.updated_at and the
 * latest commit's created_at (Phase E.3 fallback). */
function freshestStamp(
  updatedAt?: string,
  latestCommitAt?: string | null,
): string | undefined {
  if (!latestCommitAt) return updatedAt;
  if (!updatedAt) return latestCommitAt;
  const updatedAtMs = new Date(updatedAt).getTime();
  const commitMs = new Date(latestCommitAt).getTime();
  if (Number.isNaN(commitMs)) return updatedAt;
  if (Number.isNaN(updatedAtMs)) return latestCommitAt;
  return commitMs > updatedAtMs ? latestCommitAt : updatedAt;
}

export function RepoRow({
  type,
  href,
  name,
  description,
  creatorUsername,
  visibility,
  starsCount,
  forksCount,
  roleLabel,
  flags,
  updatedAt,
  latestCommitAt,
  actions,
}: RepoRowProps) {
  const effectiveAt = freshestStamp(updatedAt, latestCommitAt);
  return (
    <li className="repo-row">
      <Link href={href} className="repo-row-link">
        <span className="repo-row-icon" aria-hidden="true">
          {TYPE_ICON[type]}
        </span>
        <div className="repo-row-body">
          <div className="repo-row-title-row">
            <span className="repo-row-type">{TYPE_LABEL[type]}</span>
            <span className="repo-row-name">{name}</span>
            <VisibilityBadge visibility={visibility} />
          </div>
          {description ? (
            <p className="repo-row-description">{description}</p>
          ) : null}
          <div className="repo-row-meta">
            {creatorUsername ? (
              <span className="repo-row-meta-item">@{creatorUsername}</span>
            ) : null}
            <span className="repo-row-meta-item">
              <Star size={12} aria-hidden="true" />
              {starsCount}
            </span>
            {typeof forksCount === "number" ? (
              <span className="repo-row-meta-item">
                <GitFork size={12} aria-hidden="true" />
                {forksCount}
              </span>
            ) : null}
            {roleLabel ? (
              <span className="repo-row-role" data-role={roleLabel.toLowerCase()}>
                {roleLabel}
              </span>
            ) : null}
            {flags?.map((flag) => (
              <span
                key={flag.label}
                className="repo-row-flag"
                data-variant={flag.variant}
              >
                {flag.label}
              </span>
            ))}
            {effectiveAt ? (
              <span className="repo-row-time">
                Updated {relativeTime(effectiveAt)}
              </span>
            ) : null}
          </div>
        </div>
      </Link>
      {actions ? <div className="repo-row-actions">{actions}</div> : null}
    </li>
  );
}
