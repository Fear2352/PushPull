"use client";

import Link from "next/link";
import { Moon } from "lucide-react";
import type {
  ProgramCommit,
  ProgramDay,
  ProgramDayItem,
  WorkoutModifier,
  WorkoutModifierPayload,
} from "@/lib/types";
import { repoUrl } from "@/lib/urls/repoUrls";

/**
 * Read-only renderer for a program commit's day tree. Shown on the
 * Content tab of the program repo detail page. The commit payload comes
 * pre-loaded from the backend with days + items + embedded workout
 * commit summaries (see `ProgramCommitResource` + `ProgramDayItemResource`).
 *
 * Each day card shows:
 *   - Day label ("Day N" for now — the builder's view toggle is
 *     author-only UX; viewers always see the indexed label)
 *   - Rest day indicator (if `is_rest_day`)
 *   - Assigned workout items in array order (no `order_index` column)
 *   - Per-item modifier summary (deltas rendered as "sets -1", etc.)
 *   - Click-through link to the pinned workout commit
 */
export function ProgramCommitContent({ commit }: { commit: ProgramCommit }) {
  if (!commit.days || commit.days.length === 0) {
    return (
      <p className="repo-detail-note">
        This commit has no days. (This shouldn&apos;t happen under Option 3 —
        please report it if you see this.)
      </p>
    );
  }

  const days = [...commit.days].sort((a, b) => a.day_index - b.day_index);

  return (
    <div className="repo-commit-content">
      <div className="repo-commit-meta">
        <span className="repo-commit-hash">{commit.hash.slice(0, 7)}</span>
        <span className="repo-commit-name">{commit.name}</span>
        {commit.message ? (
          <p className="repo-commit-message">{commit.message}</p>
        ) : null}
      </div>
      <ol className="program-content-list">
        {days.map((day) => (
          <DayCard key={day.uuid} day={day} />
        ))}
      </ol>
    </div>
  );
}

function DayCard({ day }: { day: ProgramDay }) {
  return (
    <li
      className="program-content-day"
      data-rest={day.is_rest_day || undefined}
    >
      <header className="program-content-day-header">
        <span className="program-content-day-label">Day {day.day_index + 1}</span>
        {day.is_rest_day ? (
          <span className="program-content-day-rest">
            <Moon size={12} aria-hidden="true" /> Rest day
          </span>
        ) : null}
      </header>
      {day.is_rest_day ? (
        <p className="program-content-day-message">
          No workouts scheduled on this day.
        </p>
      ) : day.items.length === 0 ? (
        <p className="program-content-day-message">
          No workouts scheduled.
        </p>
      ) : (
        <ol className="program-content-items">
          {day.items.map((item, itemIndex) => (
            <ItemRow key={item.uuid} item={item} displayIndex={itemIndex} />
          ))}
        </ol>
      )}
    </li>
  );
}

function ItemRow({
  item,
  displayIndex,
}: {
  item: ProgramDayItem;
  displayIndex: number;
}) {
  const workoutCommit = item.workout_commit;
  const href =
    workoutCommit?.workout_slug && workoutCommit?.workout_creator
      ? `${repoUrl("workouts", workoutCommit.workout_creator.username, workoutCommit.workout_slug)}?commit=${workoutCommit.id}`
      : null;
  const modifiers = (item.workout_modifier_json as WorkoutModifierPayload | null)
    ?.modifiers ?? [];
  return (
    <li className="program-content-item">
      <span className="bundle-picker-order">{displayIndex + 1}</span>
      <div className="program-content-item-body">
        <p className="program-content-item-title">
          {href ? (
            <Link href={href}>
              {workoutCommit?.workout_name ?? workoutCommit?.name ?? "Workout"}
            </Link>
          ) : (
            (workoutCommit?.workout_name ?? workoutCommit?.name ?? "Workout")
          )}
        </p>
        <p className="program-content-item-meta">
          {workoutCommit?.name ?? `Commit #${item.workout_commit_id}`}
        </p>
        {modifiers.length > 0 ? (
          <ul className="program-content-modifiers">
            {modifiers.map((mod, i) => (
              <li key={i} className="program-content-modifier">
                {formatModifier(mod)}
              </li>
            ))}
          </ul>
        ) : null}
      </div>
    </li>
  );
}

function formatModifier(mod: WorkoutModifier): string {
  const label = modifierFieldLabel(mod.field);
  const sign = mod.delta > 0 ? "+" : "";
  return `${label} ${sign}${mod.delta}`;
}

function modifierFieldLabel(field: WorkoutModifier["field"]): string {
  switch (field) {
    case "sets":
      return "sets";
    case "rest_after_round_seconds":
      return "rest";
    case "target_rep_range_min":
      return "rep min";
    case "target_rep_range_max":
      return "rep max";
  }
}
