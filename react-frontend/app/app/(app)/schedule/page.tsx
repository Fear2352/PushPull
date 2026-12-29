"use client";

import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { Settings } from "lucide-react";
import { PageHeader } from "@/components/ui/PageHeader";
import { ScheduleTodayColumn } from "@/components/schedule/ScheduleTodayColumn";
import { MonthCalendar } from "@/components/schedule/MonthCalendar";
import { getActivePrograms } from "@/lib/api/activePrograms";
import { STALE_TIMES } from "@/lib/queryClient";

/**
 * `/schedule` — two-column layout per architecture doc → Schedule.
 *
 *  - Left (narrow): `TodayWorkoutCard` per active program with modifiers
 *    applied + "Manage Programs" cross-navigation.
 *  - Right (wide): month calendar grid powered by the aggregate schedule.
 *
 * On mobile, the two columns stack (Today on top, calendar below) via CSS
 * responsive breakpoint.
 */
export default function SchedulePage() {
  const activeProgramsQuery = useQuery({
    queryKey: ["active-programs", "list"],
    queryFn: () =>
      getActivePrograms({ page: 1, per_page: 100 }).then((res) => res.data),
    staleTime: STALE_TIMES.library,
  });

  const activePrograms = activeProgramsQuery.data?.data ?? [];

  return (
    <section className="app-page schedule-page">
      <PageHeader
        title="Schedule"
        description="Today's prescribed workout and a month-at-a-glance view across every active program."
        actions={
          <Link href="/active-programs" className="btn-ghost">
            <Settings size={14} aria-hidden="true" /> Manage Programs
          </Link>
        }
      />

      <div className="schedule-grid">
        <aside
          className="schedule-today-column"
          aria-labelledby="schedule-today-heading"
        >
          <h2 id="schedule-today-heading" className="visually-hidden">
            Today
          </h2>
          <ScheduleTodayColumn
            isLoading={activeProgramsQuery.isLoading}
            isError={activeProgramsQuery.isError}
            activePrograms={activePrograms}
          />
        </aside>

        <div className="schedule-calendar-column">
          <MonthCalendar />
        </div>
      </div>
    </section>
  );
}
