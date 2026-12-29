import type { ReactNode } from "react";
import { GitFork, Star } from "lucide-react";

export interface RepoAboutCardProps {
  description: string | null | undefined;
  starsCount: number;
  forksCount?: number | null;
  /** Optional content rendered below the counters. */
  footer?: ReactNode;
}

export function RepoAboutCard({
  description,
  starsCount,
  forksCount,
  footer,
}: RepoAboutCardProps) {
  const hasDescription = typeof description === "string" && description.trim().length > 0;

  return (
    <aside className="repo-about-card" aria-label="About">
      <h2 className="repo-about-heading">About</h2>
      {hasDescription ? (
        <p className="repo-about-description">{description}</p>
      ) : (
        <p className="repo-about-description-empty">No description.</p>
      )}
      <div className="repo-about-stats">
        <span className="repo-about-stats-item">
          <Star size={14} aria-hidden="true" />
          <span className="repo-about-stats-count">{starsCount}</span>
          {starsCount === 1 ? "star" : "stars"}
        </span>
        {typeof forksCount === "number" ? (
          <span className="repo-about-stats-item">
            <GitFork size={14} aria-hidden="true" />
            <span className="repo-about-stats-count">{forksCount}</span>
            {forksCount === 1 ? "fork" : "forks"}
          </span>
        ) : null}
      </div>
      {footer}
    </aside>
  );
}
