"use client";

import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import {
  BookMarked,
  Calendar,
  ClipboardList,
  Compass,
  LineChart,
  NotebookPen,
} from "lucide-react";
import { PageHeader } from "@/components/ui/PageHeader";
import { EmptyState } from "@/components/assets/EmptyState";
import { TodayWorkoutCard } from "@/components/schedule/TodayWorkoutCard";
import { getActivePrograms } from "@/lib/api/activePrograms";
import { STALE_TIMES } from "@/lib/queryClient";

/**
 * `/dashboard` — authenticated home.
 *
 * Two stacked surfaces per the architecture doc → Dashboard:
 *
 *   1. **Today's training** — one `TodayWorkoutCard` per active program,
 *      reusing the Phase 16 component verbatim. Empty state guides the
 *      user to activate a program if they have none.
 *   2. **Quick action grid** — six navigation tiles to the most-used
 *      destinations (Log, Schedule, Library, Discover, Stats, Active
 *      Programs). Pure links — no data fetching, no mutations.
 *
 * The sidebar already exposes every destination, so the grid is a
 * convenience surface for users landing on the dashboard cold.
 */
export default function DashboardPage() {
  // Reuse the same query key as `/schedule` so navigating between the two
  // is instant and React Query dedupes the network request.
  const activeProgramsQuery = useQuery({
    queryKey: ["active-programs", "list"],
    queryFn: () =>
      getActivePrograms({ page: 1, per_page: 100 }).then((res) => res.data),
    staleTime: STALE_TIMES.library,
  });

  const activePrograms = activeProgramsQuery.data?.data ?? [];

  return (
    <section className="app-page dashboard-page">
      <PageHeader title="Dashboard" />

      <section
        className="dashboard-section"
        aria-labelledby="dashboard-today-title"
      >
        <h2 id="dashboard-today-title" className="dashboard-section-title">
          Today
        </h2>
        {activeProgramsQuery.isLoading ? (
          <p className="library-loading" role="status">
            Loading today&apos;s workouts...
          </p>
        ) : activeProgramsQuery.isError ? (
          <p className="library-error" role="alert">
            Couldn&apos;t load your active programs.
          </p>
        ) : activePrograms.length === 0 ? (
          <EmptyState
            icon={<Calendar size={24} aria-hidden="true" />}
            title="No active programs"
            message="Activate a program to start seeing today's workout."
            action={{ label: "Manage Programs", href: "/active-programs" }}
          />
        ) : (
          <ul className="dashboard-today-list">
            {activePrograms.map((ap) => (
              <li key={ap.id}>
                <TodayWorkoutCard activeProgram={ap} />
              </li>
            ))}
          </ul>
        )}
      </section>

      <section
        className="dashboard-section"
        aria-labelledby="dashboard-quick-actions-title"
      >
        <h2
          id="dashboard-quick-actions-title"
          className="dashboard-section-title"
        >
          Quick actions
        </h2>
        <ul className="dashboard-quick-grid">
          {QUICK_ACTIONS.map((action) => (
            <li key={action.href}>
              <Link href={action.href} className="dashboard-quick-tile">
                <span className="dashboard-quick-tile-icon" aria-hidden="true">
                  <action.Icon size={20} />
                </span>
                <span className="dashboard-quick-tile-body">
                  <span className="dashboard-quick-tile-title">{action.title}</span>
                  <span className="dashboard-quick-tile-desc">{action.description}</span>
                </span>
              </Link>
            </li>
          ))}
        </ul>
      </section>
    </section>
  );
}

interface QuickAction {
  title: string;
  description: string;
  href: string;
  Icon: typeof NotebookPen;
}

/**
 * Stable list of quick-action tiles in render order. Each tile is a pure
 * Next Link to a sidebar destination — no client state, no side effects.
 */
const QUICK_ACTIONS: readonly QuickAction[] = [
  {
    title: "Log Workout",
    description: "Start a new logging session",
    href: "/log",
    Icon: NotebookPen,
  },
  {
    title: "View Schedule",
    description: "Today's plan and the month at a glance",
    href: "/schedule",
    Icon: Calendar,
  },
  {
    title: "My Library",
    description: "Bundles, workouts, and programs",
    href: "/library",
    Icon: BookMarked,
  },
  {
    title: "Discover",
    description: "Browse public assets from the community",
    href: "/discover",
    Icon: Compass,
  },
  {
    title: "Stats",
    description: "Volume heatmap and exercise progression",
    href: "/stats",
    Icon: LineChart,
  },
  {
    title: "Active Programs",
    description: "Manage your activated programs",
    href: "/active-programs",
    Icon: ClipboardList,
  },
] as const;
