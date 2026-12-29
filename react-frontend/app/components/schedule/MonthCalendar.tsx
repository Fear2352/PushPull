"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { getAggregateSchedule } from "@/lib/api/activePrograms";
import { useTheme } from "@/lib/hooks/useTheme";
import { STALE_TIMES } from "@/lib/queryClient";
import type { ScheduleDayEntry } from "@/lib/types";

const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

/**
 * Month-at-a-glance calendar powered by `GET /active-programs/schedule`
 * (aggregate schedule across every active program). Each day cell paints
 * one small colored block per scheduled workout, color-coded by
 * `active_program_id`. A "+N" overflow indicator appears when there are
 * more blocks than fit (4 default). Clicking a day expands an inline detail
 * row below the grid showing the workout names + modifier counts.
 *
 * Month navigation is via left/right arrow buttons. Data is refetched only
 * when the displayed month changes (the query key includes the `from`/`to`
 * pair).
 */
export function MonthCalendar({
  initialDate,
}: {
  /** Anchor date; defaults to today. */
  initialDate?: Date;
} = {}) {
  const today = useMemo(() => initialDate ?? new Date(), [initialDate]);
  // `monthAnchor` is always the first day of the displayed month.
  const [monthAnchor, setMonthAnchor] = useState(
    () => new Date(today.getFullYear(), today.getMonth(), 1)
  );
  const [selectedDate, setSelectedDate] = useState<string | null>(null);

  const grid = useMemo(() => buildMonthGrid(monthAnchor), [monthAnchor]);
  const fromIso = toIsoDate(grid[0]);
  const toIso = toIsoDate(grid[grid.length - 1]);

  const query = useQuery({
    queryKey: ["active-programs", "schedule", { from: fromIso, to: toIso }],
    queryFn: () =>
      getAggregateSchedule({ from: fromIso, to: toIso }).then(
        (res) => res.data
      ),
    staleTime: STALE_TIMES.library,
  });

  const entriesByDate = useMemo(() => {
    const out = new Map<string, ScheduleDayEntry[]>();
    for (const entry of query.data?.data ?? []) {
      const existing = out.get(entry.date) ?? [];
      // Skip days with no underlying ProgramDay (is_rest_day === null means
      // the program ended and has no day for that date — paint nothing).
      if (entry.day_index === null) continue;
      existing.push(entry);
      out.set(entry.date, existing);
    }
    return out;
  }, [query.data]);

  const { theme } = useTheme();
  const programColors = useMemo(
    () => assignProgramColors(query.data?.data ?? [], theme),
    [query.data, theme]
  );

  const monthLabel = monthAnchor.toLocaleDateString(undefined, {
    month: "long",
    year: "numeric",
  });
  const todayIso = toIsoDate(today);

  const shiftMonth = (delta: number) => {
    const next = new Date(
      monthAnchor.getFullYear(),
      monthAnchor.getMonth() + delta,
      1
    );
    setMonthAnchor(next);
    setSelectedDate(null);
  };

  const selectedEntries = selectedDate
    ? (entriesByDate.get(selectedDate) ?? [])
    : [];

  return (
    <section className="month-calendar" aria-label="Schedule calendar">
      <header className="month-calendar-header">
        <button
          type="button"
          className="btn-ghost month-calendar-nav"
          onClick={() => shiftMonth(-1)}
          aria-label="Previous month"
        >
          <ChevronLeft size={16} aria-hidden="true" />
        </button>
        <h2 className="month-calendar-title" aria-live="polite">
          {monthLabel}
        </h2>
        <button
          type="button"
          className="btn-ghost month-calendar-nav"
          onClick={() => shiftMonth(1)}
          aria-label="Next month"
        >
          <ChevronRight size={16} aria-hidden="true" />
        </button>
      </header>

      {query.isError ? (
        <p className="month-calendar-error" role="alert">
          Couldn&apos;t load the schedule.
        </p>
      ) : null}

      <div
        className="month-calendar-grid"
        role="grid"
        aria-label={`Calendar for ${monthLabel}`}
      >
        <div className="month-calendar-weekdays" role="row">
          {WEEKDAYS.map((label) => (
            <span key={label} role="columnheader" className="month-calendar-weekday">
              {label}
            </span>
          ))}
        </div>
        <div className="month-calendar-cells">
          {Array.from({ length: 6 }, (_, weekIndex) => (
            <div
              key={weekIndex}
              role="row"
              className="month-calendar-row"
            >
              {grid.slice(weekIndex * 7, weekIndex * 7 + 7).map((date) => {
                const iso = toIsoDate(date);
                const entries = entriesByDate.get(iso) ?? [];
                const inMonth = date.getMonth() === monthAnchor.getMonth();
                const isToday = iso === todayIso;
                const isSelected = iso === selectedDate;

                // Flatten to one block per prescribed workout item.
                const items = entries.flatMap((entry) =>
                  (entry.items ?? []).map((item) => ({
                    entry,
                    item,
                  }))
                );
                const maxVisible = 4;
                const overflow = Math.max(0, items.length - maxVisible);

                return (
                  <button
                    type="button"
                    key={iso}
                    role="gridcell"
                    aria-selected={isSelected}
                    className="calendar-day-cell month-calendar-cell"
                    data-in-month={inMonth}
                    data-today={isToday || undefined}
                    data-selected={isSelected || undefined}
                    data-rest={
                      entries.length > 0 &&
                      entries.every((e) => e.is_rest_day === true) || undefined
                    }
                    onClick={() => setSelectedDate(isSelected ? null : iso)}
                  >
                    <span className="month-calendar-cell-day">{date.getDate()}</span>
                    {items.length > 0 ? (
                      <span
                        className="month-calendar-cell-blocks"
                        aria-hidden="true"
                      >
                        {items.slice(0, maxVisible).map(({ entry }, index) => {
                          const color =
                            entry.active_program_id !== undefined
                              ? programColors.get(entry.active_program_id)
                              : "var(--text-subtle)";
                          return (
                            <span
                              key={`${iso}-${index}`}
                              className="month-calendar-cell-block"
                              style={{ background: color }}
                            />
                          );
                        })}
                        {overflow > 0 ? (
                          <span className="month-calendar-cell-overflow">
                            +{overflow}
                          </span>
                        ) : null}
                      </span>
                    ) : null}
                    {items.length === 0 &&
                    entries.some((e) => e.is_rest_day === true) ? (
                      <span
                        className="month-calendar-cell-rest"
                        aria-label="Rest day"
                      >
                        Rest
                      </span>
                    ) : null}
                  </button>
                );
              })}
            </div>
          ))}
        </div>
      </div>

      {selectedDate ? (
        <aside className="month-calendar-detail" aria-live="polite">
          <h3 className="month-calendar-detail-title">{selectedDate}</h3>
          {selectedEntries.length === 0 ? (
            <p className="month-calendar-detail-empty">
              Nothing scheduled for this day.
            </p>
          ) : (
            <ul className="month-calendar-detail-list">
              {selectedEntries.flatMap((entry) => {
                if (entry.is_rest_day) {
                  return [
                    <li
                      key={`${entry.active_program_id}-${entry.date}-rest`}
                      className="month-calendar-detail-row"
                    >
                      <div className="month-calendar-detail-body">
                        <span
                          className="month-calendar-cell-block"
                          style={{
                            background:
                              entry.active_program_id !== undefined
                                ? programColors.get(entry.active_program_id)
                                : "var(--text-subtle)",
                          }}
                          aria-hidden="true"
                        />
                        <span className="month-calendar-detail-name">
                          {entry.program_name ?? "Program"}
                        </span>
                        <span className="month-calendar-detail-meta">Rest day</span>
                      </div>
                    </li>,
                  ];
                }
                return (entry.items ?? []).map((item, idx) => {
                  const commit = item.workout_commit;
                  const workoutName =
                    commit?.workout_name ?? commit?.name ?? "Workout";
                  const modifierCount = countModifiers(item.workout_modifier_json);
                  const ownerUsername = commit?.workout_creator?.username;
                  const workoutSlug = commit?.workout_slug;
                  const commitHash = commit?.hash;
                  const detailUrl =
                    ownerUsername && workoutSlug && commitHash
                      ? `/users/${encodeURIComponent(ownerUsername)}/workouts/${encodeURIComponent(workoutSlug)}?commit=${commitHash}`
                      : null;
                  const rowBody = (
                    <>
                      <span
                        className="month-calendar-cell-block"
                        style={{
                          background:
                            entry.active_program_id !== undefined
                              ? programColors.get(entry.active_program_id)
                              : "var(--text-subtle)",
                        }}
                        aria-hidden="true"
                      />
                      <span className="month-calendar-detail-name">
                        {workoutName}
                      </span>
                      <span className="month-calendar-detail-meta">
                        {entry.program_name ?? ""}
                        {modifierCount > 0
                          ? ` · ${modifierCount} modifier${modifierCount === 1 ? "" : "s"}`
                          : ""}
                      </span>
                    </>
                  );
                  return (
                    <li
                      key={`${entry.active_program_id}-${entry.date}-${idx}-${item.uuid}`}
                      className="month-calendar-detail-row"
                    >
                      {detailUrl ? (
                        <Link
                          href={detailUrl}
                          className="month-calendar-detail-body"
                          aria-label={`View ${workoutName}`}
                        >
                          {rowBody}
                        </Link>
                      ) : (
                        <div className="month-calendar-detail-body">{rowBody}</div>
                      )}
                    </li>
                  );
                });
              })}
            </ul>
          )}
        </aside>
      ) : null}
    </section>
  );
}

// ── Helpers ───────────────────────────────────────────────────────

/**
 * Return 42 `Date`s covering the 6-week grid for the given month anchor
 * (first of month). The grid starts on the Sunday on or before the first,
 * and ends on the Saturday on or after the last.
 */
export function buildMonthGrid(monthAnchor: Date): Date[] {
  const year = monthAnchor.getFullYear();
  const month = monthAnchor.getMonth();
  const firstOfMonth = new Date(year, month, 1);
  const startOffset = firstOfMonth.getDay(); // 0..6 with 0 = Sunday
  const gridStart = new Date(year, month, 1 - startOffset);
  const out: Date[] = [];
  for (let i = 0; i < 42; i++) {
    out.push(new Date(gridStart.getFullYear(), gridStart.getMonth(), gridStart.getDate() + i));
  }
  return out;
}

/**
 * Format a JS Date as a local `YYYY-MM-DD` string. We use the local-date
 * accessors instead of `toISOString()` because the backend stores dates in
 * the user's local day, not UTC.
 */
export function toIsoDate(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

/**
 * Assign a deterministic color to each `active_program_id` present in the
 * schedule. The colors are pulled from a fixed palette so a given program
 * id always maps to the same color within one render pass.
 *
 * Phase 45.4 (MT-130 part 2): dark-mode-tuned lime / blue-400 / orange-500
 * pills collapsed to 1-2:1 on lightmode `#f0f0f0` cells. Split into
 * theme-aware palettes — DARK keeps the legacy 8, LIGHT uses
 * Tailwind-700/800 shades that clear ≥ 3:1 (most clear 4.5:1) on
 * `#f0f0f0`.
 */
const PROGRAM_PALETTE_DARK = [
  "#d4ff00", // accent
  "#60a5fa", // blue-400
  "#f97316", // orange-500
  "#a855f7", // purple-500
  "#22c55e", // green-500
  "#ec4899", // pink-500
  "#facc15", // yellow-400
  "#ef4444", // red-500
];

const PROGRAM_PALETTE_LIGHT = [
  "#15803d", // green-700
  "#1d4ed8", // blue-700
  "#c2410c", // orange-700
  "#7c3aed", // purple-600
  "#166534", // green-800
  "#be185d", // pink-700
  "#a16207", // yellow-700
  "#b91c1c", // red-700
];

export function assignProgramColors(
  entries: ScheduleDayEntry[],
  theme: "dark" | "light" = "dark"
): Map<number, string> {
  const palette = theme === "light" ? PROGRAM_PALETTE_LIGHT : PROGRAM_PALETTE_DARK;
  const out = new Map<number, string>();
  let index = 0;
  for (const entry of entries) {
    const id = entry.active_program_id;
    if (id === undefined || out.has(id)) continue;
    out.set(id, palette[index % palette.length]);
    index += 1;
  }
  return out;
}

/**
 * Count how many modifier entries a day-item carries without trusting the
 * unknown-typed `workout_modifier_json`. Treats anything that isn't a plain
 * object with a `modifiers: unknown[]` field as zero.
 */
function countModifiers(json: unknown): number {
  if (json == null || typeof json !== "object") return 0;
  const modifiers = (json as { modifiers?: unknown }).modifiers;
  return Array.isArray(modifiers) ? modifiers.length : 0;
}
