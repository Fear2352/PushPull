import Link from "next/link";
import { GitFork } from "lucide-react";

/**
 * "Forked from @user/name" badge for any asset that was forked from
 * another user's content. If the original was deleted (the asset has
 * `is_forked: true` but `forkedOrigin` is null), the badge degrades to
 * a non-link "Forked" label.
 *
 * The fork URL is built by the caller via `repoUrl()` from
 * `@/lib/urls/repoUrls` (e.g. `/users/{username}/{kind}/{slug}`).
 * Callers pass the resolved URL — that keeps the badge agnostic of
 * asset shape.
 */
export interface ForkOrigin {
  url: string;
  creatorUsername: string;
  name: string;
}

export function ForkBadge({
  forkedOrigin,
}: {
  forkedOrigin: ForkOrigin | null;
}) {
  if (forkedOrigin === null) {
    return (
      <span className="fork-badge fork-badge-orphan" title="Original deleted">
        <GitFork size={11} aria-hidden="true" />
        Forked
      </span>
    );
  }
  return (
    <Link href={forkedOrigin.url} className="fork-badge fork-badge-linked">
      <GitFork size={11} aria-hidden="true" />
      Forked from{" "}
      <span className="fork-badge-source">
        @{forkedOrigin.creatorUsername}/{forkedOrigin.name}
      </span>
    </Link>
  );
}
