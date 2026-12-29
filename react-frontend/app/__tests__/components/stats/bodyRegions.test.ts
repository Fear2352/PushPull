import { describe, it, expect } from "vitest";
import {
  BACK_MUSCLES,
  FRONT_MUSCLES,
  VISUAL_REGION_IDS,
  isVisualRegion,
} from "@/components/stats/bodyRegions";

describe("bodyRegions", () => {
  it("VISUAL_REGION_IDS mirrors the union of front + back region ids", () => {
    const fromRegions = new Set([
      ...FRONT_MUSCLES.map((m) => m.regionId),
      ...BACK_MUSCLES.map((m) => m.regionId),
    ]);
    expect(VISUAL_REGION_IDS).toEqual(fromRegions);
  });

  it("every region has at least one non-empty SVG path", () => {
    for (const region of [...FRONT_MUSCLES, ...BACK_MUSCLES]) {
      expect(region.paths.length).toBeGreaterThan(0);
      for (const d of region.paths) {
        expect(d.trim().length).toBeGreaterThan(0);
      }
    }
  });

  it("isVisualRegion returns true for a known region id and false for unknown / null", () => {
    expect(isVisualRegion("chest")).toBe(true);
    expect(isVisualRegion("quads")).toBe(true);
    expect(isVisualRegion("lats")).toBe(true);
    expect(isVisualRegion(null)).toBe(false);
    expect(isVisualRegion("definitely-not-a-region")).toBe(false);
  });

  it("Front and Back silhouettes include key muscle-group regions", () => {
    const frontIds = new Set(FRONT_MUSCLES.map((m) => m.regionId));
    expect(frontIds.has("chest")).toBe(true);
    expect(frontIds.has("quads")).toBe(true);
    expect(frontIds.has("abs")).toBe(true);

    const backIds = new Set(BACK_MUSCLES.map((m) => m.regionId));
    expect(backIds.has("lats")).toBe(true);
    expect(backIds.has("glutes")).toBe(true);
    expect(backIds.has("hamstrings")).toBe(true);
    expect(backIds.has("upper_back")).toBe(true);
  });
});
