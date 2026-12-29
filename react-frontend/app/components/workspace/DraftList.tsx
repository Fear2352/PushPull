"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { toast } from "sonner";
import {
  CalendarDays,
  ChevronDown,
  ChevronRight,
  ClipboardList,
  Layers,
  Trash2,
} from "lucide-react";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { deleteDraft } from "@/lib/idb/drafts";
import { repoUrl, repoNewCommitUrl } from "@/lib/urls/repoUrls";
import type { DraftRecord, DraftRepoType } from "@/lib/idb/types";

/**
 * Per-repo grouping of commit-edit drafts. Used by the workspace page to
 * render one collapsible card per repo with the drafts inside.
 *
 * Each draft renders the parent commit hash (7-char mono), a preview
 * summary (e.g. "5 exercises"), the last-edited timestamp, and the
 * created timestamp. Actions: Continue (deep-link to the new-commit
 * editor for the repo) and Delete (confirmation dialog → IDB delete).
 *
 * Repo name lookup is the parent's responsibility — the component takes
 * a `repoNames` map keyed by `${repoType}:${repoId}` and falls back to
 * "Unnamed bundle/workout/program" if the lookup hasn't resolved yet.
 */

export interface DraftListProps {
  drafts: DraftRecord[];
  repoNames: Map<string, string>;
  isLoadingNames: boolean;
}

interface RepoGroup {
  repoType: DraftRepoType;
  repoId: number;
  ownerUsername?: string;
  repoSlug?: string;
  drafts: DraftRecord[];
}

function groupByRepo(drafts: DraftRecord[]): RepoGroup[] {
  const map = new Map<string, RepoGroup>();
  for (const draft of drafts) {
    if (draft.repoType === undefined || draft.repoId === undefined) continue;
    const key = `${draft.repoType}:${draft.repoId}`;
    let group = map.get(key);
    if (group === undefined) {
      group = {
        repoType: draft.repoType,
        repoId: draft.repoId,
        ownerUsername: draft.ownerUsername,
        repoSlug: draft.repoSlug,
        drafts: [],
      };
      map.set(key, group);
    }
    // Backfill slug data from the first draft that has it.
    if (!group.ownerUsername && draft.ownerUsername) {
      group.ownerUsername = draft.ownerUsername;
    }
    if (!group.repoSlug && draft.repoSlug) {
      group.repoSlug = draft.repoSlug;
    }
    group.drafts.push(draft);
  }
  // Sort each group's drafts by updatedAt DESC and groups by their most-
  // recent draft DESC so the most-active repo bubbles to the top.
  for (const group of map.values()) {
    group.drafts.sort((a, b) => (a.updatedAt < b.updatedAt ? 1 : -1));
  }
  return Array.from(map.values()).sort((a, b) => {
    const aLatest = a.drafts[0]?.updatedAt ?? "";
    const bLatest = b.drafts[0]?.updatedAt ?? "";
    return aLatest < bLatest ? 1 : -1;
  });
}

const REPO_TYPE_LABEL: Record<DraftRepoType, string> = {
  bundles: "Bundle",
  workouts: "Workout",
  programs: "Program",
};

const REPO_TYPE_SINGULAR: Record<DraftRepoType, string> = {
  bundles: "bundle",
  workouts: "workout",
  programs: "program",
};

const REPO_TYPE_ICON: Record<DraftRepoType, React.ReactNode> = {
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

function absoluteDate(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleDateString(undefined, {
    year: "numeric",
    month: "short",
    day: "numeric",
  });
}

/**
 * Compute a human-readable summary of a commit-edit draft. Falls back to
 * a generic "Draft" if the data shape doesn't match any known editor.
 *
 * The data field is `unknown` on the wire, so each branch reads it via
 * a defensive cast — if a future editor format breaks the assumption,
 * the workspace card still renders, just without the count.
 */
function commitEditSummary(draft: DraftRecord): string {
  const data = draft.data as
    | { items?: unknown[]; blocks?: unknown[]; days?: unknown[] }
    | null
    | undefined;
  if (data == null || typeof data !== "object") return "Draft";

  if (draft.repoType === "bundles" && Array.isArray(data.items)) {
    return `${data.items.length} ${data.items.length === 1 ? "exercise" : "exercises"}`;
  }
  if (draft.repoType === "workouts" && Array.isArray(data.blocks)) {
    return `${data.blocks.length} ${data.blocks.length === 1 ? "block" : "blocks"}`;
  }
  if (draft.repoType === "programs" && Array.isArray(data.days)) {
    return `${data.days.length} ${data.days.length === 1 ? "day" : "days"}`;
  }
  return "Draft";
}

function repoHref(
  repoType: DraftRepoType,
  repoId: number,
  ownerUsername?: string,
  repoSlug?: string
): string {
  if (ownerUsername && repoSlug) {
    return repoUrl(repoType, ownerUsername, repoSlug);
  }
  return `/library/${repoType}/${repoId}`;
}

function continueHref(
  repoType: DraftRepoType,
  repoId: number,
  ownerUsername?: string,
  repoSlug?: string
): string {
  // When slug data is available, link directly to the new-commit editor
  // via the canonical slug-based URL.
  if (ownerUsername && repoSlug) {
    return repoNewCommitUrl(repoType, ownerUsername, repoSlug);
  }
  // Legacy fallback for drafts without slug data.
  return `/library/${repoType}/${repoId}/commits/new`;
}

export function DraftList({ drafts, repoNames, isLoadingNames }: DraftListProps) {
  const groups = useMemo(() => groupByRepo(drafts), [drafts]);
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  const [confirmDelete, setConfirmDelete] = useState<DraftRecord | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);

  const toggleCollapsed = (key: string) => {
    setCollapsed((prev) => {
      const next = new Set(prev);
      if (next.has(key)) {
        next.delete(key);
      } else {
        next.add(key);
      }
      return next;
    });
  };

  const handleDelete = async () => {
    if (confirmDelete === null || isDeleting) return;
    setIsDeleting(true);
    try {
      await deleteDraft(confirmDelete.key);
      toast.success("Draft deleted");
      setConfirmDelete(null);
    } catch {
      toast.error("Couldn't delete draft");
    } finally {
      setIsDeleting(false);
    }
  };

  if (groups.length === 0) return null;

  return (
    <>
      <div className="workspace-group-list">
        {groups.map((group) => {
          const groupKey = `${group.repoType}:${group.repoId}`;
          const isCollapsed = collapsed.has(groupKey);
          const repoName =
            repoNames.get(groupKey) ??
            (isLoadingNames
              ? `Loading ${REPO_TYPE_SINGULAR[group.repoType]}...`
              : `Unnamed ${REPO_TYPE_SINGULAR[group.repoType]}`);
          const listId = `workspace-draft-list-${group.repoType}-${group.repoId}`;
          return (
            <article key={groupKey} className="workspace-repo-card">
              <div className="workspace-repo-header">
                <button
                  type="button"
                  className="workspace-repo-toggle"
                  onClick={() => toggleCollapsed(groupKey)}
                  aria-expanded={!isCollapsed}
                  aria-controls={listId}
                  aria-label={`${isCollapsed ? "Expand" : "Collapse"} ${REPO_TYPE_LABEL[group.repoType]} drafts for ${repoName}`}
                >
                  <span className="workspace-repo-chevron" aria-hidden="true">
                    {isCollapsed ? (
                      <ChevronRight size={14} />
                    ) : (
                      <ChevronDown size={14} />
                    )}
                  </span>
                  <span className="workspace-repo-type">
                    {REPO_TYPE_ICON[group.repoType]}
                    {REPO_TYPE_LABEL[group.repoType]}
                  </span>
                </button>
                <Link
                  href={repoHref(group.repoType, group.repoId, group.ownerUsername, group.repoSlug)}
                  className="workspace-repo-name"
                >
                  {repoName}
                </Link>
                <span className="workspace-repo-count">
                  {group.drafts.length}{" "}
                  {group.drafts.length === 1 ? "draft" : "drafts"}
                </span>
              </div>

              {!isCollapsed ? (
                <ul id={listId} className="workspace-draft-list">
                  {group.drafts.map((draft) => (
                    <li key={draft.key} className="workspace-draft">
                      <div className="workspace-draft-meta">
                        {draft.parentCommitHash !== undefined ? (
                          <span
                            className="workspace-draft-hash"
                            title={`Parent commit ${draft.parentCommitHash}`}
                          >
                            {draft.parentCommitHash.slice(0, 7)}
                          </span>
                        ) : null}
                        <span className="workspace-draft-summary">
                          {commitEditSummary(draft)}
                        </span>
                      </div>
                      <div className="workspace-draft-times">
                        <span title={`Last edited ${absoluteDate(draft.updatedAt)}`}>
                          edited {relativeTime(draft.updatedAt)}
                        </span>
                        <span className="workspace-draft-dot" aria-hidden="true">
                          •
                        </span>
                        <span title={`Created ${absoluteDate(draft.createdAt)}`}>
                          created {relativeTime(draft.createdAt)}
                        </span>
                      </div>
                      <div className="workspace-draft-actions">
                        <Link
                          href={continueHref(group.repoType, group.repoId, group.ownerUsername, group.repoSlug)}
                          className="btn-primary btn-sm"
                        >
                          Continue
                        </Link>
                        <button
                          type="button"
                          className="btn-ghost btn-sm"
                          onClick={() => setConfirmDelete(draft)}
                          aria-label={`Delete draft ${draft.key}`}
                        >
                          <Trash2 size={14} aria-hidden="true" />
                          Delete
                        </button>
                      </div>
                    </li>
                  ))}
                </ul>
              ) : null}
            </article>
          );
        })}
      </div>

      {confirmDelete !== null ? (
        <ConfirmDialog
          title="Delete draft?"
          message="This permanently removes the local draft. Any unsaved changes are lost."
          confirmLabel={isDeleting ? "Deleting..." : "Delete"}
          cancelLabel="Cancel"
          variant="danger"
          confirmDisabled={isDeleting}
          onConfirm={handleDelete}
          onCancel={() => {
            if (isDeleting) return;
            setConfirmDelete(null);
          }}
        />
      ) : null}
    </>
  );
}

// Exported for unit tests.
export { commitEditSummary, groupByRepo };
