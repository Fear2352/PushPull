"use client";

import Link from "next/link";

/**
 * Segmented-tab row under PageHeader. Each tab is a `<Link>` to a
 * sub-route — used for single-type drill-down on `/library` +
 * `/users/:username`. Equal-width tabs on narrow viewports fix the
 * MT-114 ragged 2x2 wrap and the MT-133 user-profile 375 overflow.
 *
 * Active-state matching:
 *   - pass `currentPath` to compare against each tab's `href` (library)
 *   - OR set `active: true` on the tab explicitly (user profile, where
 *     tab switching happens via query params so a pathname comparison
 *     wouldn't work)
 * If both are provided the explicit `active` flag wins.
 */
export interface AssetTypeNavTab {
  label: string;
  href: string;
  active?: boolean;
}

export interface AssetTypeNavProps {
  tabs: ReadonlyArray<AssetTypeNavTab>;
  currentPath?: string;
  ariaLabel?: string;
}

export function AssetTypeNav({
  tabs,
  currentPath,
  ariaLabel,
}: AssetTypeNavProps) {
  // If any tab passes an explicit `active` flag the whole set is treated
  // as caller-driven: each tab's `active` prop wins (undefined → false).
  // Otherwise fall back to pathname equality.
  const anyExplicit = tabs.some((t) => typeof t.active === "boolean");
  return (
    <nav
      className="asset-type-nav"
      aria-label={ariaLabel ?? "Asset types"}
    >
      {tabs.map((tab) => {
        const active = anyExplicit
          ? tab.active === true
          : currentPath === tab.href;
        return (
          <Link
            key={tab.href}
            href={tab.href}
            className="asset-type-nav-tab"
            data-active={active}
            aria-current={active ? "page" : undefined}
          >
            {tab.label}
          </Link>
        );
      })}
    </nav>
  );
}
