"use client";

import type {
  ProgramCommitDiffResponse,
  ProgramDayDiffEntry,
  ProgramDayItemDiffEntry,
  ProgramDiffModifiedEntry,
} from "@/lib/types";

/**
 * Presentational diff for program commits.
 *
 * Response shape (from `ProgramCommitController::diff`, NO envelope):
 *
 *   {
 *     source_commit_id, target_commit_id,
 *     days:  { added, removed, modified, unchanged } of { uuid, day_index, is_rest_day }
 *     items: { added, removed, modified, unchanged } of { uuid, parent_day_uuid, workout_commit_id, workout_modifier_json }
 *   }
 *
 * Modified entries carry `{uuid, from, to}`. Items and days are shipped
 * as independent sub-sections — this component mirrors that by rendering
 * two flat lists. We render header sections only when the corresponding
 * bucket has at least one non-unchanged row.
 *
 * Flat layout chosen because source vs target nesting CAN diverge for
 * programs (a day could have been moved to a different index, items
 * could have moved between days). A reconstructed tree would be
 * visually misleading. Each row shows the UUID short-code + the
 * fields that make sense to the viewer.
 */
export interface ProgramDiffSections {
  days: {
    added: ProgramDayDiffEntry[];
    removed: ProgramDayDiffEntry[];
    modified: ProgramDiffModifiedEntry<ProgramDayDiffEntry>[];
    unchanged: ProgramDayDiffEntry[];
  };
  items: {
    added: ProgramDayItemDiffEntry[];
    removed: ProgramDayItemDiffEntry[];
    modified: ProgramDiffModifiedEntry<ProgramDayItemDiffEntry>[];
    unchanged: ProgramDayItemDiffEntry[];
  };
}

export function mapProgramCommitDiff(
  response: ProgramCommitDiffResponse
): ProgramDiffSections {
  return {
    days: {
      added: response.days.added ?? [],
      removed: response.days.removed ?? [],
      modified: response.days.modified ?? [],
      unchanged: response.days.unchanged ?? [],
    },
    items: {
      added: response.items.added ?? [],
      removed: response.items.removed ?? [],
      modified: response.items.modified ?? [],
      unchanged: response.items.unchanged ?? [],
    },
  };
}

export function ProgramCommitDiff({
  sections,
}: {
  sections: ProgramDiffSections;
}) {
  const dayChanges =
    sections.days.added.length +
    sections.days.removed.length +
    sections.days.modified.length;
  const itemChanges =
    sections.items.added.length +
    sections.items.removed.length +
    sections.items.modified.length;

  if (dayChanges + itemChanges === 0) {
    return (
      <p className="repo-detail-note">No changes between these commits.</p>
    );
  }

  return (
    <div className="program-diff">
      {dayChanges > 0 ? (
        <section className="program-diff-section">
          <h4 className="workout-diff-subsection">Day changes</h4>
          <DayDiffList sections={sections.days} />
        </section>
      ) : null}

      {itemChanges > 0 ? (
        <section className="program-diff-section">
          <h4 className="workout-diff-subsection">Day-item changes</h4>
          <ItemDiffList sections={sections.items} />
        </section>
      ) : null}
    </div>
  );
}

// ─── Day diff ─────────────────────────────────────────────────────

function DayDiffList({
  sections,
}: {
  sections: ProgramDiffSections["days"];
}) {
  return (
    <ul className="program-diff-rows">
      {sections.added.map((entry) => (
        <DayDiffRow key={`added-${entry.uuid}`} variant="added" entry={entry} />
      ))}
      {sections.removed.map((entry) => (
        <DayDiffRow
          key={`removed-${entry.uuid}`}
          variant="removed"
          entry={entry}
        />
      ))}
      {sections.modified.map((entry) => (
        <DayDiffModifiedRow
          key={`modified-${entry.uuid}`}
          entry={entry}
        />
      ))}
    </ul>
  );
}

function DayDiffRow({
  variant,
  entry,
}: {
  variant: "added" | "removed";
  entry: ProgramDayDiffEntry;
}) {
  return (
    <li className="program-diff-row" data-variant={variant}>
      <span className="program-diff-marker">
        {variant === "added" ? "+" : "−"}
      </span>
      <span className="program-diff-uuid">{entry.uuid.slice(0, 6)}</span>
      <span className="program-diff-summary">
        Day {entry.day_index + 1}
        {entry.is_rest_day ? " · rest" : ""}
      </span>
    </li>
  );
}

function DayDiffModifiedRow({
  entry,
}: {
  entry: ProgramDiffModifiedEntry<ProgramDayDiffEntry>;
}) {
  return (
    <li className="program-diff-row" data-variant="modified">
      <span className="program-diff-marker">~</span>
      <span className="program-diff-uuid">{entry.uuid.slice(0, 6)}</span>
      <span className="program-diff-summary">
        Day {entry.from.day_index + 1}
        {entry.from.is_rest_day ? " · rest" : ""}
        {" → "}
        Day {entry.to.day_index + 1}
        {entry.to.is_rest_day ? " · rest" : ""}
      </span>
    </li>
  );
}

// ─── Item diff ────────────────────────────────────────────────────

function ItemDiffList({
  sections,
}: {
  sections: ProgramDiffSections["items"];
}) {
  return (
    <ul className="program-diff-rows">
      {sections.added.map((entry) => (
        <ItemDiffRow
          key={`added-${entry.uuid}`}
          variant="added"
          entry={entry}
        />
      ))}
      {sections.removed.map((entry) => (
        <ItemDiffRow
          key={`removed-${entry.uuid}`}
          variant="removed"
          entry={entry}
        />
      ))}
      {sections.modified.map((entry) => (
        <ItemDiffModifiedRow
          key={`modified-${entry.uuid}`}
          entry={entry}
        />
      ))}
    </ul>
  );
}

function ItemDiffRow({
  variant,
  entry,
}: {
  variant: "added" | "removed";
  entry: ProgramDayItemDiffEntry;
}) {
  const modCount = entry.workout_modifier_json?.modifiers?.length ?? 0;
  return (
    <li className="program-diff-row" data-variant={variant}>
      <span className="program-diff-marker">
        {variant === "added" ? "+" : "−"}
      </span>
      <span className="program-diff-uuid">{entry.uuid.slice(0, 6)}</span>
      <span className="program-diff-summary">
        day {entry.parent_day_uuid.slice(0, 6)} · workout commit #
        {entry.workout_commit_id}
        {modCount > 0 ? ` · ${modCount} modifier${modCount === 1 ? "" : "s"}` : ""}
      </span>
    </li>
  );
}

function ItemDiffModifiedRow({
  entry,
}: {
  entry: ProgramDiffModifiedEntry<ProgramDayItemDiffEntry>;
}) {
  const fromCount = entry.from.workout_modifier_json?.modifiers?.length ?? 0;
  const toCount = entry.to.workout_modifier_json?.modifiers?.length ?? 0;
  return (
    <li className="program-diff-row" data-variant="modified">
      <span className="program-diff-marker">~</span>
      <span className="program-diff-uuid">{entry.uuid.slice(0, 6)}</span>
      <span className="program-diff-summary">
        workout commit #{entry.from.workout_commit_id} → #
        {entry.to.workout_commit_id}
        {fromCount !== toCount
          ? ` · modifiers ${fromCount} → ${toCount}`
          : ""}
      </span>
    </li>
  );
}
