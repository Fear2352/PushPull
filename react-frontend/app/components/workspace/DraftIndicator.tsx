"use client";

import { Check } from "lucide-react";

/**
 * Brief "Draft saved locally" affordance that flashes on each
 * `lastSavedAt` change.
 *
 * Implementation: the indicator is keyed on `lastSavedAt`. When the
 * timestamp changes, React mounts a fresh node which restarts the CSS
 * keyframe animation defined in `styles.css` (`@keyframes draft-saved`).
 * No React state, no `setTimeout` — the animation runs to completion and
 * the element settles into its idle (hidden) state.
 */
export function DraftIndicator({
  lastSavedAt,
}: {
  lastSavedAt: string | null;
}) {
  if (lastSavedAt === null) {
    return null;
  }
  return (
    <span
      key={lastSavedAt}
      className="draft-indicator"
      role="status"
      aria-live="polite"
    >
      <Check size={12} aria-hidden="true" />
      Draft saved locally
    </span>
  );
}
