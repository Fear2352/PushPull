"use client";

import { useMemo } from "react";
import { FileText } from "lucide-react";
import { PageHeader } from "@/components/ui/PageHeader";
import { DraftList } from "@/components/workspace/DraftList";
import { useDraftList } from "@/lib/hooks/useDraftList";
import { DraftType } from "@/lib/idb/types";

/**
 * Workspace page (`/workspace`). The VCS draft hub.
 *
 * Lists in-progress commit-edit drafts grouped by repo via `<DraftList />`.
 *
 * UI Polish Phase 63 (MT-182): the prior "Merge Resolutions" section was
 * removed when Merge + Squash UI surfaces were hidden at the UI layer.
 *
 * Repo slug rework note: drafts only carry `{repoType, repoId}` — the
 * repo detail API now requires `(username, slug)` which we don't have
 * from the IDB draft key. Repo names are no longer resolved from the API;
 * the `DraftList` component shows the repo type as a label instead. A
 * future enhancement can cache the `(username, slug, name)` in the IDB
 * draft record at save time.
 *
 * Architecture doc → "Workspace" section.
 */

export default function WorkspacePage() {
  const commitFilter = useMemo(() => ({ type: DraftType.CommitEdit }), []);
  const commitDrafts = useDraftList(commitFilter);

  const repoNames = useMemo(() => {
    const map = new Map<string, string>();
    for (const d of commitDrafts.drafts ?? []) {
      if (d.repoType === undefined || d.repoId === undefined) continue;
      const key = `${d.repoType}:${d.repoId}`;
      if (!map.has(key)) {
        if (d.ownerUsername && d.repoSlug) {
          map.set(key, d.repoName ?? d.repoSlug);
        } else {
          const label = d.repoType.charAt(0).toUpperCase() + d.repoType.slice(1);
          map.set(key, `${label} #${d.repoId}`);
        }
      }
    }
    return map;
  }, [commitDrafts.drafts]);

  const isLoadingNames = false;

  const isLoading = commitDrafts.isLoading;
  const hasCommitDrafts = (commitDrafts.drafts?.length ?? 0) > 0;

  return (
    <section className="app-page workspace-page">
      <PageHeader
        title="Workspace"
        description="Your local commit drafts. Drafts live on this device only."
      />

      {isLoading ? (
        <div className="workspace-loading" role="status" aria-busy="true">
          Loading drafts...
        </div>
      ) : (
        <section className="workspace-section">
          <h2 className="workspace-section-title">
            <FileText size={16} aria-hidden="true" />
            Commit Drafts
          </h2>
          {hasCommitDrafts ? (
            <DraftList
              drafts={commitDrafts.drafts ?? []}
              repoNames={repoNames}
              isLoadingNames={isLoadingNames}
            />
          ) : (
            <div className="workspace-empty-section">
              <FileText size={20} aria-hidden="true" />
              No commit drafts.
            </div>
          )}
        </section>
      )}
    </section>
  );
}
