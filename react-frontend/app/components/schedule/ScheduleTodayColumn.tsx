"use client";

import { useEffect, useRef } from "react";
import { CalendarClock, ChevronDown } from "lucide-react";
import { EmptyState } from "@/components/assets/EmptyState";
import { TodayWorkoutCard } from "@/components/schedule/TodayWorkoutCard";
import type { UserActiveProgram } from "@/lib/types";

const DESKTOP_OPEN_QUERY = "(min-width: 1101px)";

/**
 * Today's prescribed workouts column for the Schedule page.
 *
 * On ≥1101 px (sidebar-open layout room for the 2-col grid) the list is
 * expanded by default so desktop users see every active program immediately.
 * On narrower viewports the list collapses into a `<details>` disclosure so
 * the calendar stays above the fold (MT-91 evidence: at 375 px the prior
 * unconstrained list pushed the calendar ~600 px down the page).
 *
 * The `open` attribute is set imperatively from `matchMedia` on mount + on
 * breakpoint change so that user-driven toggles (clicking the summary on
 * mobile) are preserved between matchMedia events — a controlled `open`
 * prop would snap the state back on every click.
 */
export function ScheduleTodayColumn({
  isLoading,
  isError,
  activePrograms,
}: {
  isLoading: boolean;
  isError: boolean;
  activePrograms: UserActiveProgram[];
}) {
  const detailsRef = useRef<HTMLDetailsElement>(null);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const mq = window.matchMedia(DESKTOP_OPEN_QUERY);
    const apply = () => {
      if (detailsRef.current) detailsRef.current.open = mq.matches;
    };
    apply();
    mq.addEventListener("change", apply);
    return () => mq.removeEventListener("change", apply);
  }, [activePrograms.length]);

  if (isLoading) {
    return (
      <p className="library-loading" role="status">
        Loading today&apos;s workouts...
      </p>
    );
  }
  if (isError) {
    return (
      <p className="library-error" role="alert">
        Couldn&apos;t load active programs.
      </p>
    );
  }
  if (activePrograms.length === 0) {
    return (
      <EmptyState
        icon={<CalendarClock size={24} aria-hidden="true" />}
        title="No active programs"
        message="Activate a program to start seeing today's workout."
        action={{ label: "Manage Programs", href: "/active-programs" }}
      />
    );
  }

  return (
    <details ref={detailsRef} className="schedule-today-dropdown">
      <summary className="schedule-today-summary">
        <span className="schedule-today-summary-label">
          Today&apos;s workouts ({activePrograms.length})
        </span>
        <ChevronDown
          size={16}
          aria-hidden="true"
          className="schedule-today-chevron"
        />
      </summary>
      <ul className="schedule-today-list">
        {activePrograms.map((ap) => (
          <li key={ap.id}>
            <TodayWorkoutCard activeProgram={ap} />
          </li>
        ))}
      </ul>
    </details>
  );
}
