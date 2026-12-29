import { describe, it, expect, afterEach } from "vitest";
import { render, cleanup } from "@testing-library/react";
import { RepoRow } from "@/components/library/RepoRow";
import type { RepoKind } from "@/lib/urls/repoUrls";

/**
 * Phase 27.5 (MT-86) — pin the type→icon mapping on the canonical
 * listing row. A regression here would revert Workouts + Programs back
 * to the generic `lucide-git-branch` fallback documented in
 * manual-testing-findings.md (the bug this phase closes).
 */

function renderRow(type: RepoKind) {
  return render(
    <RepoRow
      type={type}
      href={`/users/qa-user/${type}/seed`}
      name={`Seed ${type}`}
      visibility="public"
      starsCount={0}
    />,
  );
}

describe("RepoRow type → icon mapping (MT-86)", () => {
  afterEach(() => cleanup());

  it("exercises render the Dumbbell icon", () => {
    const { container } = renderRow("exercises");
    expect(container.querySelector(".lucide-dumbbell")).not.toBeNull();
  });

  it("bundles render the Layers icon", () => {
    const { container } = renderRow("bundles");
    expect(container.querySelector(".lucide-layers")).not.toBeNull();
  });

  it("workouts render the ClipboardList icon (not git-branch)", () => {
    const { container } = renderRow("workouts");
    expect(container.querySelector(".lucide-clipboard-list")).not.toBeNull();
    expect(container.querySelector(".lucide-git-branch")).toBeNull();
  });

  it("programs render the CalendarDays icon (not git-branch)", () => {
    const { container } = renderRow("programs");
    expect(container.querySelector(".lucide-calendar-days")).not.toBeNull();
    expect(container.querySelector(".lucide-git-branch")).toBeNull();
  });
});

/**
 * vcs_engine_fixes.md Phase E.3 (MT-168) — when `latestCommitAt` is
 * strictly newer than `updatedAt`, the "Updated X ago" footer reads
 * from the commit timestamp. Defensive fallback for the deploy window
 * before the Phase E.2 backfill heals stale `assets.updated_at`.
 */
describe("RepoRow timestamp fallback (Phase E.3)", () => {
  afterEach(() => cleanup());

  function renderWithStamps(args: {
    updatedAt?: string;
    latestCommitAt?: string | null;
  }) {
    return render(
      <RepoRow
        type="workouts"
        href="/users/qa-user/workouts/seed"
        name="Seed workout"
        visibility="public"
        starsCount={0}
        updatedAt={args.updatedAt}
        latestCommitAt={args.latestCommitAt}
      />,
    );
  }

  it("prefers latestCommitAt when it is strictly newer than updatedAt", () => {
    const old = "2026-01-01T00:00:00Z";
    const fresh = new Date(Date.now() - 30 * 1000).toISOString(); // 30s ago
    const { getByText } = renderWithStamps({
      updatedAt: old,
      latestCommitAt: fresh,
    });
    // 30s ago resolves to "just now" via the relativeTime helper.
    expect(getByText(/Updated just now/)).toBeTruthy();
  });

  it("keeps updatedAt when it is newer than latestCommitAt", () => {
    const olderCommit = "2026-01-01T00:00:00Z";
    const recentUpdated = new Date(Date.now() - 30 * 1000).toISOString();
    const { getByText } = renderWithStamps({
      updatedAt: recentUpdated,
      latestCommitAt: olderCommit,
    });
    expect(getByText(/Updated just now/)).toBeTruthy();
  });

  it("falls through to updatedAt when latestCommitAt is null", () => {
    const recentUpdated = new Date(Date.now() - 30 * 1000).toISOString();
    const { getByText } = renderWithStamps({
      updatedAt: recentUpdated,
      latestCommitAt: null,
    });
    expect(getByText(/Updated just now/)).toBeTruthy();
  });

  it("renders nothing when both stamps are absent", () => {
    const { container } = renderWithStamps({});
    expect(container.querySelector(".repo-row-time")).toBeNull();
  });
});
