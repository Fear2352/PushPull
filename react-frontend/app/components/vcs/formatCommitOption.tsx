import type { ReactNode } from "react";
import type { SelectOption } from "@/components/ui/select";

/**
 * Shared adapter between the commit-history wire shape and the
 * canonical `<Select>` API. The three repo-detail clients (`workouts`,
 * `bundles`, `programs`) each render the same commit-picker control,
 * so this helper formats the `option.label` (used by the trigger +
 * SR) and the richer listbox row (`renderItem`) once for all three.
 *
 * - `option.value` is the commit `hash` — that is the URL-safe id the
 *   detail clients pass to `setCommit(hash)`.
 * - `option.label` is the compact `hash7 — name (tip)?` line that
 *   shows in the trigger.
 * - `renderItem(option)` renders a richer two-column row inside the
 *   listbox: a hash badge, the commit name, and a `tip` badge for the
 *   head commit.
 */

export interface CommitMeta {
  id: number;
  hash: string;
  name: string;
}

export interface CommitSelectorAdapter {
  options: SelectOption<string>[];
  renderItem: (option: SelectOption<string>) => ReactNode;
}

export function commitSelectorAdapter(
  commits: ReadonlyArray<CommitMeta>,
  tipId: number | null,
): CommitSelectorAdapter {
  const meta = new Map<string, CommitMeta & { isTip: boolean }>();
  for (const c of commits) {
    meta.set(c.hash, { ...c, isTip: c.id === tipId });
  }
  const options: SelectOption<string>[] = commits.map((c) => {
    const tip = c.id === tipId ? " (tip)" : "";
    return {
      value: c.hash,
      label: `${c.hash.slice(0, 7)} — ${c.name}${tip}`,
    };
  });
  const renderItem = (option: SelectOption<string>): ReactNode => {
    const m = meta.get(option.value);
    if (!m) return option.label;
    return (
      <span className="commit-option-row">
        <code className="commit-option-hash">{m.hash.slice(0, 7)}</code>
        <span className="commit-option-name">{m.name}</span>
        {m.isTip ? <span className="commit-option-tip">tip</span> : null}
      </span>
    );
  };
  return { options, renderItem };
}
