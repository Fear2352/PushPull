import Link from "next/link";
import type { ReactNode } from "react";
import { BackLink } from "@/components/ui/BackLink";
import { VisibilityBadge } from "@/components/assets/VisibilityBadge";
import { ForkBadge, type ForkOrigin } from "@/components/assets/ForkBadge";
import { InfoPopover } from "@/components/ui/InfoPopover";

export interface RepoSlugHeaderProps {
  backHref: string;
  backLabel: string;
  icon: ReactNode;
  name: string;
  username: string;
  visibility: string;
  isForked: boolean;
  forkedOrigin: ForkOrigin | null;
  /**
   * Asset description surfaced behind the title-row `(i)` info popover.
   * Null/empty falls back to a "no description" sentinel string so the
   * popover trigger is always present (uniform title layout across
   * assets that happen to have empty descriptions).
   */
  description?: string | null;
  /**
   * Action row 1 — asset-specific primary action followed by Star /
   * Share / Fork. Phase 49 left-aligned this row directly below the
   * title (was: right-rail cluster). Caller composes the buttons.
   */
  primaryActions?: ReactNode;
  /**
   * Action row 2 — `…` overflow menu (Export, owner-only Edit /
   * Delete). Rendered as a separate row below the primary action row
   * so it never crams against the right rail at narrow widths.
   */
  overflow?: ReactNode;
  /**
   * Meta row — commit selector + New Commit button (workouts/bundles/programs).
   * Rendered below the action rows, above the tabs, matching GitHub's
   * header-adjacent branch picker position. Callers pass a pre-built
   * `<div class="repo-commit-bar">` (or null on tabs where the bar is
   * irrelevant, e.g. Graph).
   */
  metaRow?: ReactNode;
}

export function RepoSlugHeader({
  backHref,
  backLabel,
  icon,
  name,
  username,
  visibility,
  isForked,
  forkedOrigin,
  description,
  primaryActions,
  overflow,
  metaRow,
}: RepoSlugHeaderProps) {
  const trimmedDescription =
    typeof description === "string" ? description.trim() : "";
  const hasDescription = trimmedDescription.length > 0;

  return (
    <header className="repo-detail-header">
      <BackLink href={backHref} label={backLabel} />
      <div className="repo-detail-title-row">
        <h1 className="repo-detail-title">
          <span className="repo-detail-title-icon" aria-hidden="true">
            {icon}
          </span>
          <Link
            href={`/users/${username}`}
            className="repo-detail-title-owner"
          >
            @{username}
          </Link>
          <span className="repo-detail-title-sep" aria-hidden="true">
            /
          </span>
          <span className="repo-detail-title-name">{name}</span>
        </h1>
        <VisibilityBadge visibility={visibility} />
        {description !== undefined ? (
          <InfoPopover
            label={`About ${name}`}
            className="repo-detail-title-info"
          >
            {hasDescription ? (
              <p className="repo-detail-title-info-body">{trimmedDescription}</p>
            ) : (
              <p className="repo-detail-title-info-empty">No description.</p>
            )}
          </InfoPopover>
        ) : null}
      </div>
      {primaryActions ? (
        <div className="repo-detail-action-row repo-detail-action-row-primary">
          {primaryActions}
        </div>
      ) : null}
      {overflow ? (
        <div className="repo-detail-action-row repo-detail-action-row-secondary">
          {overflow}
        </div>
      ) : null}
      {isForked ? (
        <div className="repo-detail-meta">
          <ForkBadge forkedOrigin={forkedOrigin} />
        </div>
      ) : null}
      {metaRow}
    </header>
  );
}
