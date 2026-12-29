import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, cleanup } from "@testing-library/react";

vi.mock("@/lib/hooks/useTheme", () => ({
  useTheme: () => ({ theme: "dark", setTheme: vi.fn() }),
}));

vi.mock("@/lib/hooks/useWeightUnit", () => ({
  useWeightUnit: () => ({ unit: "kg", setUnit: vi.fn() }),
}));

import AppearanceSettingsPage from "@/app/(app)/settings/appearance/page";

describe("AppearanceSettingsPage", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });
  afterEach(() => {
    cleanup();
  });

  it("renders Theme and Weight unit sections", () => {
    render(<AppearanceSettingsPage />);
    expect(
      screen.getByRole("heading", { level: 2, name: /Theme/i }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("heading", { level: 2, name: /Weight unit/i }),
    ).toBeInTheDocument();
  });

  it("does NOT render the Search history section (moved to Profile in Phase 12.3)", () => {
    render(<AppearanceSettingsPage />);
    expect(
      screen.queryByRole("heading", { name: /Search history/i }),
    ).toBeNull();
    expect(
      screen.queryByRole("button", { name: /Clear search history/i }),
    ).toBeNull();
  });
});
