"use client";

import type { ReactNode } from "react";

/**
 * Tab switcher for repo detail pages. Two tabs — Content / Graph — used
 * identically for bundles, workouts, and programs. Controlled component:
 * the parent owns the active-tab state so it can sync to the URL (`?tab=`)
 * for shareable links.
 *
 * The Graph tab is a placeholder in Phase 9 — the actual ReactFlow graph
 * lands in Phase 11. Until then the Graph content is whatever the parent
 * page chooses to render (typically a "Coming soon" note).
 */
export type RepoTabKey = "content" | "graph";

interface RepoTabDef {
  key: RepoTabKey;
  label: string;
  icon?: ReactNode;
  /** Optional badge (e.g., draft count). Omitted = no badge. */
  badge?: number;
}

export function RepoTabs({
  activeTab,
  onTabChange,
  tabs,
}: {
  activeTab: RepoTabKey;
  onTabChange: (tab: RepoTabKey) => void;
  tabs: RepoTabDef[];
}) {
  return (
    <div
      className="repo-tabs"
      role="tablist"
      aria-label="Repo sections"
    >
      {tabs.map((tab) => {
        const isActive = activeTab === tab.key;
        return (
          <button
            key={tab.key}
            type="button"
            role="tab"
            className="repo-tab"
            data-active={isActive ? "true" : "false"}
            aria-selected={isActive}
            aria-controls={`repo-tab-panel-${tab.key}`}
            id={`repo-tab-${tab.key}`}
            onClick={() => onTabChange(tab.key)}
          >
            {tab.icon ? (
              <span className="repo-tab-icon" aria-hidden="true">
                {tab.icon}
              </span>
            ) : null}
            <span className="repo-tab-label">{tab.label}</span>
            {tab.badge !== undefined && tab.badge > 0 ? (
              <span className="repo-tab-badge" aria-label={`${tab.badge} drafts`}>
                {tab.badge}
              </span>
            ) : null}
          </button>
        );
      })}
    </div>
  );
}
