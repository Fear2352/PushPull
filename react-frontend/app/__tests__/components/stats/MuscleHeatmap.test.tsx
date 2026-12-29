import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, cleanup, fireEvent } from "@testing-library/react";
import {
  MuscleHeatmap,
  RankedGroupList,
  intensityToColor,
  rampGradientCss,
} from "@/components/stats/MuscleHeatmap";
import {
  BACK_MUSCLES,
  BACK_SILHOUETTE_PATHS,
  FRONT_MUSCLES,
  FRONT_SILHOUETTE_PATHS,
  VISUAL_REGION_IDS,
} from "@/components/stats/bodyRegions";
import type { MuscleGroupVolumeEntry } from "@/lib/api/stats";

const SAMPLE_GROUPS: MuscleGroupVolumeEntry[] = [
  {
    muscle_group_id: 1,
    muscle_group_name: "Chest",
    muscle_group_display_name: "Chest (pectoralis)",
    svg_region_id: "chest",
    weighted_volume: 1200,
    raw_volume: 1200,
  },
  {
    muscle_group_id: 2,
    muscle_group_name: "Biceps",
    muscle_group_display_name: "Biceps (flexores brachii)",
    svg_region_id: "biceps",
    weighted_volume: 600,
    raw_volume: 600,
  },
  {
    muscle_group_id: 3,
    muscle_group_name: "Adductors",
    muscle_group_display_name: "Adductors (adductores)",
    svg_region_id: null,
    weighted_volume: 300,
    raw_volume: 300,
  },
];

afterEach(() => {
  cleanup();
});

describe("MuscleHeatmap", () => {
  it("renders the Front and Back silhouette labels", () => {
    const { container } = render(
      <MuscleHeatmap groupVolumeData={SAMPLE_GROUPS} />,
    );
    const labels = Array.from(
      container.querySelectorAll(".muscle-heatmap-panel-label"),
    ).map((n) => n.textContent);
    expect(labels).toEqual(["Front", "Back"]);
  });

  it("renders SVG paths for each muscle region", () => {
    const { container } = render(
      <MuscleHeatmap groupVolumeData={SAMPLE_GROUPS} />,
    );
    const regions = container.querySelectorAll(".muscle-heatmap-region");
    expect(regions.length).toBeGreaterThan(0);
  });

  it("renders the silhouette layer for each panel with the correct path count", () => {
    const { container } = render(
      <MuscleHeatmap groupVolumeData={SAMPLE_GROUPS} />,
    );
    const silhouetteGroups = container.querySelectorAll(
      ".muscle-heatmap-silhouette",
    );
    // One <g class="muscle-heatmap-silhouette"> per panel (front + back).
    expect(silhouetteGroups.length).toBe(2);
    // Front silhouette group holds the FRONT path count, back holds BACK.
    const [frontGroup, backGroup] = silhouetteGroups;
    expect(frontGroup.querySelectorAll("path").length).toBe(
      FRONT_SILHOUETTE_PATHS.length,
    );
    expect(backGroup.querySelectorAll("path").length).toBe(
      BACK_SILHOUETTE_PATHS.length,
    );
  });

  it("renders one <g data-region-id> per region with the volume-driven fill", () => {
    const { container } = render(
      <MuscleHeatmap groupVolumeData={SAMPLE_GROUPS} />,
    );
    const groups = container.querySelectorAll("g[data-region-id]");
    // Front + back regions, each as its own <g>.
    expect(groups.length).toBe(FRONT_MUSCLES.length + BACK_MUSCLES.length);
    // Chest has volume in the fixture → expect a non-neutral fill.
    const chestGroups = Array.from(groups).filter(
      (g) => g.getAttribute("data-region-id") === "chest",
    );
    expect(chestGroups.length).toBe(1); // chest only on front
    const chestFill = chestGroups[0].getAttribute("fill");
    expect(chestFill).not.toBe("var(--surface-3)");
    expect(chestFill?.startsWith("hsl(")).toBe(true);
  });

  it("renders the Front/Back flip toggle and switches mobile-view on click", () => {
    const { container } = render(
      <MuscleHeatmap groupVolumeData={SAMPLE_GROUPS} />,
    );
    const tablist = container.querySelector('[role="tablist"]');
    expect(tablist).not.toBeNull();
    const panels = container.querySelector(".muscle-heatmap-panels");
    expect(panels?.getAttribute("data-mobile-view")).toBe("front");
    const backTab = screen
      .getAllByRole("tab")
      .find((b) => b.textContent === "Back");
    fireEvent.click(backTab!);
    expect(panels?.getAttribute("data-mobile-view")).toBe("back");
  });

  it("fires onGroupClick with the muscle_group_id when a region is clicked", () => {
    const handler = vi.fn();
    const { container } = render(
      <MuscleHeatmap
        groupVolumeData={SAMPLE_GROUPS}
        onGroupClick={handler}
      />,
    );
    // Chest region surfaces the group name in its aria-label when the
    // group has volume.
    const chestRegion = container.querySelector(
      '[aria-label^="Chest — weighted volume"]',
    );
    expect(chestRegion).not.toBeNull();
    fireEvent.click(chestRegion!);
    expect(handler).toHaveBeenCalledWith(1, "Chest");
  });
});

describe("intensityToColor (Phase 6.2 HSL ramp)", () => {
  it("returns the surface fallback when the muscle has no logged volume", () => {
    expect(intensityToColor(0, false)).toBe("var(--surface-3)");
    // Even high intensity stays grey if `hasVolume` is false (defensive).
    expect(intensityToColor(0.9, false)).toBe("var(--surface-3)");
  });

  it("interpolates blue at intensity 0", () => {
    expect(intensityToColor(0, true)).toBe("hsl(240.0, 70%, 50%)");
  });

  it("interpolates green at intensity 0.5", () => {
    expect(intensityToColor(0.5, true)).toBe("hsl(120.0, 70%, 50%)");
  });

  it("interpolates red at intensity 1.0", () => {
    expect(intensityToColor(1, true)).toBe("hsl(0.0, 70%, 50%)");
  });

  it("clamps out-of-range intensities", () => {
    expect(intensityToColor(-0.5, true)).toBe(intensityToColor(0, true));
    expect(intensityToColor(2, true)).toBe(intensityToColor(1, true));
  });

  it("rampGradientCss produces a linear-gradient with stops at every step", () => {
    const css = rampGradientCss(3);
    expect(css).toContain("linear-gradient(90deg,");
    expect(css).toContain("hsl(240.0,");
    expect(css).toContain("hsl(120.0,");
    expect(css).toContain("hsl(0.0,");
  });
});

describe("bodyRegions coverage", () => {
  // Phase 6.A invariant: every backend muscle_group with a non-null
  // svg_region_id must have at least one path on either silhouette,
  // otherwise the heatmap silently drops that group.
  const BACKEND_REGION_IDS = [
    "chest",
    "upper_back",
    "lats",
    "lower_back",
    "shoulders",
    "biceps",
    "triceps",
    "forearms",
    "abs",
    "obliques",
    "quads",
    "hamstrings",
    "glutes",
    "adductors",
    "calves",
    "neck",
  ] as const;

  it.each(BACKEND_REGION_IDS)(
    "covers backend region '%s' with at least one SVG path",
    (regionId) => {
      expect(VISUAL_REGION_IDS.has(regionId)).toBe(true);
    },
  );

  it("front + back muscle paths only reference known region ids", () => {
    const allKnown = new Set(BACKEND_REGION_IDS);
    for (const region of [...FRONT_MUSCLES, ...BACK_MUSCLES]) {
      expect(allKnown.has(region.regionId as (typeof BACKEND_REGION_IDS)[number])).toBe(true);
    }
  });
});

describe("RankedGroupList", () => {
  it("renders groups sorted by weighted volume DESC", () => {
    render(<RankedGroupList groupVolumeData={SAMPLE_GROUPS} />);
    const names = screen
      .getAllByRole("button")
      .map((button) => button.querySelector(".muscle-rank-name")?.textContent);
    expect(names).toEqual(["Chest", "Biceps", "Adductors"]);
  });

  it("fires onSelect with the group id + name when a row is clicked", () => {
    const handler = vi.fn();
    render(
      <RankedGroupList
        groupVolumeData={SAMPLE_GROUPS}
        onSelect={handler}
      />,
    );
    const chestButton = screen
      .getAllByRole("button")
      .find((b) => b.textContent?.includes("Chest"));
    fireEvent.click(chestButton!);
    expect(handler).toHaveBeenCalledWith(1, "Chest");
  });

  it("shows empty state when no group volume data", () => {
    render(<RankedGroupList groupVolumeData={[]} />);
    expect(
      screen.getByText(/no muscle volume yet/i),
    ).toBeInTheDocument();
  });

  it("marks the selected row with data-selected", () => {
    const { container } = render(
      <RankedGroupList
        groupVolumeData={SAMPLE_GROUPS}
        selectedGroupId={2}
      />,
    );
    const selected = container.querySelector('[data-selected="true"]');
    expect(selected).not.toBeNull();
    expect(selected?.textContent).toContain("Biceps");
  });
});
