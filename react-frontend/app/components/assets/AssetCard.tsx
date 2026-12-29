import Link from "next/link";
import {
  CalendarDays,
  ClipboardList,
  Dumbbell,
  GitFork,
  Layers,
  Star,
} from "lucide-react";
import { VisibilityBadge } from "./VisibilityBadge";
import { ForkBadge, type ForkOrigin } from "./ForkBadge";

/**
 * Polymorphic card used in every list of assets (library pages, search
 * results, discover, starred, feed, etc.). Accepts a small set of typed
 * props rather than the full asset object, so the parent can adapt
 * different shapes (Exercise, ExerciseBundle, Workout, Program) into one
 * component without dragging type imports through every consumer.
 */
export type AssetType = "exercise" | "bundle" | "workout" | "program";

const ICONS: Record<AssetType, React.ReactNode> = {
  exercise: <Dumbbell size={14} aria-hidden="true" />,
  bundle: <Layers size={14} aria-hidden="true" />,
  workout: <ClipboardList size={14} aria-hidden="true" />,
  program: <CalendarDays size={14} aria-hidden="true" />,
};

const TYPE_LABEL: Record<AssetType, string> = {
  exercise: "Exercise",
  bundle: "Bundle",
  workout: "Workout",
  program: "Program",
};

/**
 * Format an ISO timestamp as a relative-time string ("2h ago", "3d ago",
 * "Apr 6"). Falls back to the absolute date for anything older than a year.
 */
function relativeTime(iso: string): string {
  const then = new Date(iso).getTime();
  if (Number.isNaN(then)) return "";
  const seconds = Math.max(0, Math.floor((Date.now() - then) / 1000));
  if (seconds < 60) return "just now";
  if (seconds < 3600) return `${Math.floor(seconds / 60)}m ago`;
  if (seconds < 86400) return `${Math.floor(seconds / 3600)}h ago`;
  if (seconds < 86400 * 7) return `${Math.floor(seconds / 86400)}d ago`;
  if (seconds < 86400 * 30) return `${Math.floor(seconds / (86400 * 7))}w ago`;
  if (seconds < 86400 * 365) {
    return new Date(iso).toLocaleDateString(undefined, {
      month: "short",
      day: "numeric",
    });
  }
  return new Date(iso).toLocaleDateString(undefined, {
    year: "numeric",
    month: "short",
    day: "numeric",
  });
}

export interface AssetCardProps {
  type: AssetType;
  href: string;
  name: string;
  description?: string | null;
  creatorUsername: string;
  visibility: string;
  starsCount: number;
  /**
   * Number of forks. Optional because the backend currently only populates
   * this via `withCount('forks')` on the discover/sort endpoints — normal
   * index/show routes omit it. Rendered as 0 when undefined so the card
   * stays visually consistent. Recorded as Phase 9 Audit 13 finding #1.
   */
  forksCount?: number;
  updatedAt: string;
  forkedOrigin?: ForkOrigin | null;
  isStarred?: boolean;
  /** Shown as the role badge (Owner / —). Omit to skip. */
  roleLabel?: string;
}

export function AssetCard({
  type,
  href,
  name,
  description,
  creatorUsername,
  visibility,
  starsCount,
  forksCount,
  updatedAt,
  forkedOrigin,
  isStarred,
  roleLabel,
}: AssetCardProps) {
  return (
    <article className="asset-card">
      <div className="asset-card-header">
        <span className="asset-card-type">
          {ICONS[type]}
          {TYPE_LABEL[type]}
        </span>
        <span className="asset-card-header-right">
          <VisibilityBadge visibility={visibility} />
          {roleLabel ? (
            <span
              className="repo-row-role asset-card-role"
              data-role={roleLabel.toLowerCase()}
            >
              {roleLabel}
            </span>
          ) : null}
        </span>
      </div>

      <h3 className="asset-card-title">
        <Link href={href}>{name}</Link>
      </h3>

      {description ? (
        <p className="asset-card-description">{description}</p>
      ) : null}

      <div className="asset-card-meta">
        <Link
          href={`/users/${creatorUsername}`}
          className="asset-card-creator"
        >
          @{creatorUsername}
        </Link>
        <span className="asset-card-dot" aria-hidden="true">
          •
        </span>
        <span className="asset-card-stat" title={`${starsCount} stars`}>
          <Star
            size={12}
            fill={isStarred ? "currentColor" : "none"}
            aria-hidden="true"
          />
          {starsCount}
        </span>
        <span
          className="asset-card-stat"
          title={`${forksCount ?? 0} forks`}
        >
          <GitFork size={12} aria-hidden="true" />
          {forksCount ?? 0}
        </span>
        <span className="asset-card-dot" aria-hidden="true">
          •
        </span>
        <time className="asset-card-time" dateTime={updatedAt}>
          {relativeTime(updatedAt)}
        </time>
      </div>

      {forkedOrigin !== undefined ? (
        <div className="asset-card-fork">
          <ForkBadge forkedOrigin={forkedOrigin} />
        </div>
      ) : null}
    </article>
  );
}
