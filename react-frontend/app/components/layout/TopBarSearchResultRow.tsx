"use client";

import { Dumbbell, Folder, Calendar, BookOpen } from "lucide-react";
import type { DiscoverItem } from "@/lib/types";
import { repoUrl, type RepoKind } from "@/lib/urls/repoUrls";

/**
 * Compact dropdown row rendered inside {@link TopBarSearchPopover}. One per
 * `DiscoverItem` — displays the type icon, the asset name with matched-substring
 * highlight, the owning username, and one type-specific secondary attribute
 * (star count for exercises / bundles / workouts / programs — the only
 * field guaranteed present on every type).
 */
export interface TopBarSearchResultRowProps {
  item: DiscoverItem;
  query: string;
  isSelected: boolean;
  onClick: () => void;
  /** Receives mouseenter so the popover can sync its keyboard-highlight index. */
  onMouseEnter: () => void;
  /**
   * Stable DOM id so the parent combobox (the search input) can set
   * `aria-activedescendant` to the selected option for screen readers.
   */
  id: string;
}

const ICON_BY_TYPE: Record<DiscoverItem["type"], typeof Dumbbell> = {
  exercise: Dumbbell,
  bundle: Folder,
  workout: Calendar,
  program: BookOpen,
};

const KIND_BY_TYPE: Record<DiscoverItem["type"], RepoKind> = {
  exercise: "exercises",
  bundle: "bundles",
  workout: "workouts",
  program: "programs",
};

export function itemToHref(item: DiscoverItem): string {
  return repoUrl(
    KIND_BY_TYPE[item.type],
    item.data.creator.username,
    item.data.slug,
  );
}

export function TopBarSearchResultRow({
  item,
  query,
  isSelected,
  onClick,
  onMouseEnter,
  id,
}: TopBarSearchResultRowProps) {
  const Icon = ICON_BY_TYPE[item.type];
  const { name } = item.data;
  const username = item.data.creator.username;
  const stars = item.data.stars_count;

  return (
    <li
      id={id}
      role="option"
      aria-selected={isSelected}
      data-highlighted={isSelected ? "true" : undefined}
      className="top-bar-search-row"
      onMouseDown={(event) => {
        // Fire before blur so the input's onBlur doesn't dismiss the popover
        // ahead of the click.
        event.preventDefault();
        onClick();
      }}
      onMouseEnter={onMouseEnter}
    >
      <span className="top-bar-search-row-icon" aria-hidden="true">
        <Icon size={14} />
      </span>
      <div className="top-bar-search-row-body">
        <span className="top-bar-search-row-name">
          {renderHighlighted(name, query)}
        </span>
        <span className="top-bar-search-row-meta">
          <span className="top-bar-search-row-author">@{username}</span>
          <span aria-hidden="true">·</span>
          <span>★ {stars}</span>
        </span>
      </div>
    </li>
  );
}

/**
 * Renders `text` with every case-insensitive substring match of `query`
 * wrapped in a `<mark>`. The inputs are React children — React escapes them
 * verbatim, so there is no XSS risk from either the query or the server-side
 * name. Only exact case-insensitive substring matches highlight; FTS stemming
 * (e.g., "benching" → "bench") is NOT mirrored here by design — server-side
 * `ts_headline` is deferred per architecture.md "Future Considerations #1".
 */
export function renderHighlighted(
  text: string,
  query: string,
): React.ReactNode {
  const trimmed = query.trim();
  if (trimmed.length === 0) return text;
  const lowerText = text.toLowerCase();
  const lowerQuery = trimmed.toLowerCase();
  const out: React.ReactNode[] = [];
  let cursor = 0;
  while (cursor < text.length) {
    const hit = lowerText.indexOf(lowerQuery, cursor);
    if (hit === -1) {
      out.push(text.slice(cursor));
      break;
    }
    if (hit > cursor) {
      out.push(text.slice(cursor, hit));
    }
    const end = hit + lowerQuery.length;
    out.push(
      <mark key={`${hit}-${end}`} className="top-bar-search-mark">
        {text.slice(hit, end)}
      </mark>,
    );
    cursor = end;
  }
  return out;
}
