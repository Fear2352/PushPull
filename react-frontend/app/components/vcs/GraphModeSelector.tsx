"use client";

import { Eye, ArrowLeftRight } from "lucide-react";
import type { ReactNode } from "react";

/**
 * Segmented control above the commit graph that controls click
 * behaviour. Architecture doc → Graph Mode Selector for the full
 * spec.
 *
 *   View    — click commit → switch to Content tab. All users.
 *   Compare — pick 2 commits → diff panel.        All users.
 *
 * UI Polish Phase 63 (MT-182) hid the previous Merge + Squash modes at
 * the UI layer — backend routes (`/api/.../merge`, `/api/.../squash`)
 * and services stay intact so re-enabling later is just a UI flip.
 * The currently selected mode is the parent's controlled state so it
 * can persist via URL search params.
 */
export type GraphMode = "view" | "compare";

interface ModeDef {
  key: GraphMode;
  label: string;
  icon: ReactNode;
  description: string;
}

const MODES: readonly ModeDef[] = [
  {
    key: "view",
    label: "View",
    icon: <Eye size={14} aria-hidden="true" />,
    description: "Click a commit to view its content",
  },
  {
    key: "compare",
    label: "Compare",
    icon: <ArrowLeftRight size={14} aria-hidden="true" />,
    description: "Pick two commits to diff",
  },
];

export function GraphModeSelector({
  mode,
  onModeChange,
}: {
  mode: GraphMode;
  onModeChange: (mode: GraphMode) => void;
}) {
  return (
    <div
      className="graph-mode-selector"
      role="tablist"
      aria-label="Graph interaction mode"
    >
      {MODES.map((m) => {
        const isActive = mode === m.key;
        return (
          <button
            key={m.key}
            type="button"
            role="tab"
            className="graph-mode-button"
            data-active={isActive ? "true" : "false"}
            aria-selected={isActive}
            onClick={() => onModeChange(m.key)}
            title={m.description}
          >
            {m.icon}
            <span>{m.label}</span>
          </button>
        );
      })}
    </div>
  );
}
