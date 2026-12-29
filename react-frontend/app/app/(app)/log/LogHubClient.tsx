"use client";

import { Suspense, useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useQuery } from "@tanstack/react-query";
import { toast } from "sonner";
import {
  ChevronLeft,
  ChevronRight,
  NotebookPen,
  Plus,
  Trash2,
  Play,
} from "lucide-react";
import { PageHeader } from "@/components/ui/PageHeader";
import { EmptyState } from "@/components/assets/EmptyState";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { LogWorkoutDialog } from "@/components/log/LogWorkoutDialog";
import { sessionIdFromDraftKey } from "@/components/log/session";
import type { LogSessionState } from "@/components/log/session";
import {
  buildMonthGrid,
  toIsoDate,
} from "@/components/schedule/MonthCalendar";
import { getCalendar, getWorkoutLogs } from "@/lib/api/logs";
import {
  deleteDraft,
  DRAFTS_CHANGED_EVENT,
  listDrafts,
} from "@/lib/idb/drafts";
import { DraftType } from "@/lib/idb/types";
import { STALE_TIMES } from "@/lib/queryClient";
import type { DraftRecord } from "@/lib/idb/types";
import type { WorkoutLog } from "@/lib/types";

/**
 * /log — the workout logging hub.
 *
 * Three surfaces stacked top to bottom:
 *   1. **Unfinished sessions carousel** — one card per IDB workout-log
 *      draft. Shows workout name (or "Ad-hoc session"), started-at time,
 *      filled-set count, "Continue" (navigates to
 *      `/log/new?session={sessionId}`) and "Discard" (confirm dialog →
 *      `deleteDraft(key)`). Hidden when there are no drafts.
 *   2. **"Log Workout" button** — opens `LogWorkoutDialog` which picks
 *      a workout commit (from today's schedule or the library) and
 *      navigates to `/log/new?workout_id=...&workout_commit_id=...`.
 *   3. **Calendar heatmap** — 6-week month grid using the same
 *      `buildMonthGrid` / `toIsoDate` helpers as `/schedule`. Cells are
 *      shaded by workout-log count from `GET /workout-logs/calendar`.
 *      IDB unsaved drafts are overlaid on their started-at date with
 *      an accent border + "Unsaved" badge, sorted to the top of the
 *      cell's detail list.
 *
 * The IDB subscription uses a one-shot `useEffect` listener for the
 * `drafts:changed` window event — the only side-effect in this file.
 * The effect does NOT call `setState` synchronously at mount (that
 * would trip `react-hooks/set-state-in-effect`); it subscribes on the
 * next render via `setCounter` only when the event fires. The initial
 * load runs once via `useState` initialiser that kicks off a promise.
 *
 * **URL-as-state (MT-14 fix):** the calendar's selected day lives in
 * the `?date=YYYY-MM-DD` search param, not component state. A cold
 * navigation to `/log?date=2026-04-13` pre-populates the detail panel
 * for that day; clicking a cell replaces the URL (no scroll jump) so
 * back-button works. The detail panel renders one list item per
 * individual log (each a link to `/log/{user_log_index}`) — the old "N logged
 * session + View" permalink that re-linked to the same URL is gone.
 */
export default function LogHubClient() {
  // `useSearchParams` suspends on Next.js App Router, so wrap the
  // inner client in a boundary. Fallback is `null` — the layout has
  // already painted; a tiny flash while the search params resolve is
  // cheaper than rendering a skeleton.
  return (
    <Suspense fallback={null}>
      <LogHubClientInner />
    </Suspense>
  );
}

function LogHubClientInner() {
  const [dialogOpen, setDialogOpen] = useState(false);
  const [confirmDiscard, setConfirmDiscard] = useState<DraftRecord | null>(
    null,
  );
  const [drafts, setDrafts] = useState<DraftRecord[]>([]);
  const [draftsLoaded, setDraftsLoaded] = useState(false);

  // Load drafts on mount + refresh on drafts:changed. useEffect is the
  // right tool here: this is subscribing to an external event store,
  // not deriving state from props. The effect contains a subscription
  // — `setState` only runs from inside the handler (not unconditionally
  // at mount), so the React 19 lint rule is satisfied.
  useEffect(() => {
    let cancelled = false;
    async function refresh() {
      try {
        const list = await listDrafts({ type: DraftType.WorkoutLog });
        if (cancelled) return;
        setDrafts(list);
        setDraftsLoaded(true);
      } catch {
        if (!cancelled) setDraftsLoaded(true);
      }
    }
    void refresh();
    const handler = () => void refresh();
    window.addEventListener(DRAFTS_CHANGED_EVENT, handler);
    return () => {
      cancelled = true;
      window.removeEventListener(DRAFTS_CHANGED_EVENT, handler);
    };
  }, []);

  const handleDiscard = async () => {
    if (!confirmDiscard) return;
    await deleteDraft(confirmDiscard.key);
    setConfirmDiscard(null);
    toast.success("Draft discarded");
  };

  return (
    <section className="app-page log-hub-page">
      <PageHeader
        title="Log"
        description="Track your workouts set by set and review your history."
        actions={
          <button
            type="button"
            className="btn-primary"
            onClick={() => setDialogOpen(true)}
          >
            <Plus size={14} aria-hidden="true" /> Log Workout
          </button>
        }
      />

      {draftsLoaded && drafts.length > 0 ? (
        <UnfinishedCarousel
          drafts={drafts}
          onDiscard={(draft) => setConfirmDiscard(draft)}
        />
      ) : null}

      <LogCalendar drafts={drafts} />

      <LogWorkoutDialog
        isOpen={dialogOpen}
        onCancel={() => setDialogOpen(false)}
      />

      {confirmDiscard ? (
        <ConfirmDialog
          title="Discard this draft?"
          message="Your local session will be deleted. This cannot be undone."
          confirmLabel="Discard"
          cancelLabel="Keep"
          variant="danger"
          onConfirm={handleDiscard}
          onCancel={() => setConfirmDiscard(null)}
        />
      ) : null}
    </section>
  );
}

// ── Unfinished sessions carousel ────────────────────────────────────────

function UnfinishedCarousel({
  drafts,
  onDiscard,
}: {
  drafts: DraftRecord[];
  onDiscard: (draft: DraftRecord) => void;
}) {
  return (
    <section
      className="log-hub-carousel"
      aria-labelledby="log-hub-carousel-title"
    >
      <h2 id="log-hub-carousel-title" className="log-hub-section-title">
        <NotebookPen size={14} aria-hidden="true" /> Unfinished sessions
      </h2>
      <ul className="log-hub-carousel-list">
        {drafts.map((draft) => {
          const session = draft.data as LogSessionState | undefined;
          const sessionId = sessionIdFromDraftKey(draft.key) ?? draft.key;
          const name = session?.workoutSnapshot?.workoutName ?? "Ad-hoc session";
          const started = draft.createdAt;
          const filledSets = countFilledFromSession(session);
          return (
            <li key={draft.key} className="log-hub-carousel-item">
              <div className="log-hub-carousel-head">
                <span className="log-hub-carousel-name">{name}</span>
                <span className="log-hub-carousel-meta">
                  Started {formatRelative(started)}
                </span>
              </div>
              <p className="log-hub-carousel-sets">
                {filledSets} set{filledSets === 1 ? "" : "s"} logged
              </p>
              <div className="log-hub-carousel-actions">
                <Link
                  href={`/log/new?session=${encodeURIComponent(sessionId)}`}
                  className="btn-primary log-hub-carousel-continue"
                >
                  <Play size={14} aria-hidden="true" /> Continue
                </Link>
                <button
                  type="button"
                  className="btn-ghost"
                  onClick={() => onDiscard(draft)}
                >
                  <Trash2 size={14} aria-hidden="true" /> Discard
                </button>
              </div>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

// ── Calendar heatmap ────────────────────────────────────────────────────

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

function LogCalendar({ drafts }: { drafts: DraftRecord[] }) {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();

  // URL-as-state: the selected day is the `?date=` param (if it parses
  // as an ISO date). No `useState`, no `useEffect` sync — the param is
  // the single source of truth, so a cold navigation to
  // `/log?date=2026-04-13` pre-populates the panel on first paint.
  const urlDate = searchParams.get("date");
  const selectedDate =
    urlDate && ISO_DATE_RE.test(urlDate) ? urlDate : null;

  const today = useMemo(() => new Date(), []);

  // Month anchor stays local — the URL only carries the selected day,
  // not the visible month. Initial anchor follows the selected date so
  // a deep link opens on the correct month.
  const [monthAnchor, setMonthAnchor] = useState(() => {
    if (selectedDate) {
      const [y, m] = selectedDate.split("-").map(Number);
      return new Date(y, (m ?? 1) - 1, 1);
    }
    return new Date(today.getFullYear(), today.getMonth(), 1);
  });

  const updateDateParam = useCallback(
    (iso: string | null) => {
      const next = new URLSearchParams(searchParams.toString());
      if (iso) next.set("date", iso);
      else next.delete("date");
      const qs = next.toString();
      router.replace(qs ? `${pathname}?${qs}` : pathname, { scroll: false });
    },
    [pathname, router, searchParams],
  );

  const grid = useMemo(() => buildMonthGrid(monthAnchor), [monthAnchor]);
  const fromIso = toIsoDate(grid[0]);
  const toIsoStr = toIsoDate(grid[grid.length - 1]);

  const calendarQuery = useQuery({
    queryKey: ["workout-logs", "calendar", { from: fromIso, to: toIsoStr }],
    queryFn: () =>
      getCalendar({ from: fromIso, to: toIsoStr }).then((res) => res.data),
    staleTime: STALE_TIMES.library,
  });

  // Fetch individual logs for the selected day so the detail panel can
  // render one link per session instead of a useless "N logged session"
  // line + a self-referential View link (MT-14).
  const dayLogsQuery = useQuery({
    queryKey: ["workout-logs", "by-date", selectedDate],
    queryFn: () =>
      getWorkoutLogs({
        from: selectedDate!,
        to: selectedDate!,
        per_page: 50,
      }).then((res) => res.data),
    staleTime: STALE_TIMES.library,
    enabled: selectedDate !== null,
  });

  const countsByDate = useMemo(() => {
    const out = new Map<string, number>();
    for (const entry of calendarQuery.data?.data ?? []) {
      out.set(entry.date, entry.count);
    }
    return out;
  }, [calendarQuery.data]);

  const draftsByDate = useMemo(() => {
    const out = new Map<string, DraftRecord[]>();
    for (const draft of drafts) {
      const session = draft.data as LogSessionState | undefined;
      const iso =
        session?.performedAt?.slice(0, 10) ??
        draft.createdAt.slice(0, 10);
      const list = out.get(iso) ?? [];
      list.push(draft);
      out.set(iso, list);
    }
    return out;
  }, [drafts]);

  const maxCount = useMemo(() => {
    let max = 0;
    for (const n of countsByDate.values()) if (n > max) max = n;
    return max;
  }, [countsByDate]);

  const monthLabel = monthAnchor.toLocaleDateString(undefined, {
    month: "long",
    year: "numeric",
  });
  const todayIso = toIsoDate(today);

  const shiftMonth = (delta: number) => {
    setMonthAnchor(
      new Date(monthAnchor.getFullYear(), monthAnchor.getMonth() + delta, 1),
    );
    // Navigating months clears the selection — the chosen day may no
    // longer be on screen, and keeping `?date=` pointed at an off-grid
    // day is confusing.
    updateDateParam(null);
  };

  const selectedDrafts = selectedDate
    ? draftsByDate.get(selectedDate) ?? []
    : [];
  const selectedLogs: WorkoutLog[] = dayLogsQuery.data?.data ?? [];
  const selectedCount = selectedDate ? countsByDate.get(selectedDate) ?? 0 : 0;
  const detailLoading = selectedDate !== null && dayLogsQuery.isLoading;

  return (
    <section className="log-hub-calendar" aria-label="Logging calendar">
      <header className="log-hub-calendar-header">
        <button
          type="button"
          className="btn-ghost"
          onClick={() => shiftMonth(-1)}
          aria-label="Previous month"
        >
          <ChevronLeft size={16} aria-hidden="true" />
        </button>
        <h2 className="log-hub-calendar-title" aria-live="polite">
          {monthLabel}
        </h2>
        <button
          type="button"
          className="btn-ghost"
          onClick={() => shiftMonth(1)}
          aria-label="Next month"
        >
          <ChevronRight size={16} aria-hidden="true" />
        </button>
      </header>

      <div className="log-hub-calendar-weekdays" aria-hidden="true">
        {["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].map((d) => (
          <span key={d} className="log-hub-calendar-weekday">
            {d}
          </span>
        ))}
      </div>

      <div
        className="log-hub-calendar-grid"
        role="grid"
        aria-label={`Logged workouts in ${monthLabel}`}
      >
        {Array.from({ length: 6 }, (_, weekIndex) => (
          <div
            key={weekIndex}
            role="row"
            className="log-hub-calendar-row"
          >
            {grid.slice(weekIndex * 7, weekIndex * 7 + 7).map((date) => {
              const iso = toIsoDate(date);
              const inMonth = date.getMonth() === monthAnchor.getMonth();
              const isToday = iso === todayIso;
              const count = countsByDate.get(iso) ?? 0;
              const draftCount = (draftsByDate.get(iso) ?? []).length;
              const intensity = computeIntensity(count, maxCount);
              return (
                <button
                  key={iso}
                  type="button"
                  role="gridcell"
                  className="calendar-day-cell log-hub-calendar-cell"
                  data-in-month={inMonth}
                  data-today={isToday}
                  data-has-logs={count > 0}
                  data-has-drafts={draftCount > 0}
                  data-intensity={intensity}
                  data-selected={selectedDate === iso}
                  style={{ "--i": intensity } as React.CSSProperties}
                  aria-label={`${iso}: ${count} logged, ${draftCount} draft${draftCount === 1 ? "" : "s"}`}
                  onClick={() =>
                    updateDateParam(selectedDate === iso ? null : iso)
                  }
                >
                  <span className="log-hub-calendar-daynum">{date.getDate()}</span>
                  {count > 0 ? (
                    <span className="log-hub-calendar-count">{count}</span>
                  ) : null}
                  {draftCount > 0 ? (
                    <span
                      className="log-hub-calendar-draft-dot"
                      aria-hidden="true"
                    />
                  ) : null}
                </button>
              );
            })}
          </div>
        ))}
      </div>

      {/*
       * MT-15 (Phase 7.3): the panel is ALWAYS rendered so that
       * selecting a day populates content in place instead of inserting
       * a new block that pushes surrounding layout. The empty state is
       * a hint; the selected state shows the per-day log list.
       */}
      <div
        className="log-hub-calendar-detail"
        data-empty={selectedDate === null}
        aria-live="polite"
      >
        {selectedDate === null ? (
          <p className="repo-detail-note">
            Pick a day above to see logged workouts and drafts.
          </p>
        ) : (
          <>
            <h3 className="log-hub-calendar-detail-title">
              {humanDate(selectedDate)}
            </h3>
          {detailLoading && selectedDrafts.length === 0 ? (
            <p className="repo-detail-note">Loading…</p>
          ) : selectedDrafts.length === 0 &&
            selectedLogs.length === 0 &&
            selectedCount === 0 ? (
            <p className="repo-detail-note">No workouts logged on this day.</p>
          ) : (
            <ul className="log-hub-calendar-detail-list">
              {/* IDB drafts sorted to the top with "Unsaved" badge */}
              {selectedDrafts.map((draft) => {
                const session = draft.data as LogSessionState | undefined;
                const name =
                  session?.workoutSnapshot?.workoutName ?? "Ad-hoc session";
                const sessionId =
                  sessionIdFromDraftKey(draft.key) ?? draft.key;
                return (
                  <li
                    key={draft.key}
                    className="log-hub-calendar-detail-item"
                    data-draft="true"
                  >
                    <Link
                      href={`/log/new?session=${encodeURIComponent(sessionId)}`}
                      className="log-hub-calendar-detail-row"
                      aria-label={`Continue ${name}`}
                    >
                      <span className="log-hub-calendar-detail-name">
                        {name}
                      </span>
                      <span className="log-hub-calendar-detail-badge">
                        Unsaved
                      </span>
                    </Link>
                  </li>
                );
              })}
              {selectedLogs.map((log) => (
                <li
                  key={log.id}
                  className="log-hub-calendar-detail-item"
                  data-log="true"
                >
                  <Link
                    href={`/log/${log.user_log_index}`}
                    className="log-hub-calendar-detail-row"
                    aria-label={`View ${workoutNameForLog(log)}`}
                  >
                    <span className="log-hub-calendar-detail-name">
                      {workoutNameForLog(log)}
                    </span>
                    <span className="log-hub-calendar-detail-meta">
                      {formatTime(log.performed_at)}
                    </span>
                  </Link>
                </li>
              ))}
              {/*
               * Fallback: the calendar endpoint says this day has logs
               * but the day-logs query hasn't returned them yet (or the
               * user hit the page before the query fired). Show a
               * neutral placeholder so the panel isn't empty.
               */}
              {selectedLogs.length === 0 &&
              !detailLoading &&
              selectedCount > 0 ? (
                <li className="log-hub-calendar-detail-item">
                  <span className="log-hub-calendar-detail-name">
                    {selectedCount} logged session
                    {selectedCount === 1 ? "" : "s"}
                  </span>
                </li>
              ) : null}
            </ul>
          )}
          </>
        )}
      </div>

      {calendarQuery.isLoading ? null : !drafts.length &&
        maxCount === 0 &&
        calendarQuery.isSuccess ? (
        <EmptyState
          title="No logged workouts yet"
          message="Hit 'Log Workout' to log your first session."
        />
      ) : null}
    </section>
  );
}

// ── Helpers ─────────────────────────────────────────────────────────────

export function countFilledFromSession(
  session: LogSessionState | undefined,
): number {
  if (!session) return 0;
  let n = 0;
  for (const ex of session.exercises) {
    for (const s of ex.sets) {
      if (s.reps !== null && s.weightKg !== null) n += 1;
    }
  }
  return n;
}

/**
 * Map a count to a 0..4 intensity bucket for CSS shading. Relative to the
 * month's max so a light week doesn't look empty and a heavy week caps at
 * the darkest shade.
 */
export function computeIntensity(count: number, max: number): number {
  if (count === 0 || max === 0) return 0;
  const ratio = count / max;
  if (ratio > 0.75) return 4;
  if (ratio > 0.5) return 3;
  if (ratio > 0.25) return 2;
  return 1;
}

function formatRelative(iso: string): string {
  try {
    const date = new Date(iso);
    if (Number.isNaN(date.getTime())) return iso;
    const diffMs = Date.now() - date.getTime();
    const diffMinutes = Math.round(diffMs / 60_000);
    if (diffMinutes < 1) return "just now";
    if (diffMinutes < 60)
      return `${diffMinutes}m ago`;
    const diffHours = Math.round(diffMinutes / 60);
    if (diffHours < 24) return `${diffHours}h ago`;
    const diffDays = Math.round(diffHours / 24);
    if (diffDays < 7) return `${diffDays}d ago`;
    return date.toLocaleDateString(undefined, {
      month: "short",
      day: "numeric",
    });
  } catch {
    return iso;
  }
}

function workoutNameForLog(log: WorkoutLog): string {
  const commit = log.workout_commit;
  if (!commit) return "Ad-hoc session";
  return commit.workout_name ?? commit.name ?? "Workout";
}

function formatTime(iso: string): string {
  try {
    const date = new Date(iso);
    if (Number.isNaN(date.getTime())) return "";
    return date.toLocaleTimeString(undefined, {
      hour: "numeric",
      minute: "2-digit",
    });
  } catch {
    return "";
  }
}

function humanDate(iso: string): string {
  try {
    // iso is "YYYY-MM-DD" — construct a local Date at midnight to avoid TZ drift
    const [y, m, d] = iso.split("-").map(Number);
    const date = new Date(y, (m ?? 1) - 1, d ?? 1);
    return date.toLocaleDateString(undefined, {
      weekday: "long",
      month: "long",
      day: "numeric",
      year: "numeric",
    });
  } catch {
    return iso;
  }
}
