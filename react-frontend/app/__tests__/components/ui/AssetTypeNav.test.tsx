import { describe, it, expect, afterEach } from "vitest";
import { render, screen, cleanup } from "@testing-library/react";
import { AssetTypeNav } from "@/components/ui/AssetTypeNav";

afterEach(() => {
  cleanup();
});

const TABS = [
  { label: "All", href: "/library" },
  { label: "Exercises", href: "/library/exercises" },
  { label: "Bundles", href: "/library/bundles" },
  { label: "Workouts", href: "/library/workouts" },
  { label: "Programs", href: "/library/programs" },
] as const;

describe("AssetTypeNav", () => {
  it("renders every tab as a link with the expected href", () => {
    render(<AssetTypeNav tabs={TABS} currentPath="/library" />);
    for (const tab of TABS) {
      const link = screen.getByRole("link", { name: tab.label });
      expect(link.getAttribute("href")).toBe(tab.href);
    }
  });

  it("marks the tab matching currentPath with aria-current=\"page\"", () => {
    render(<AssetTypeNav tabs={TABS} currentPath="/library/bundles" />);
    const active = screen.getByRole("link", { name: "Bundles" });
    expect(active.getAttribute("aria-current")).toBe("page");
    expect(active.getAttribute("data-active")).toBe("true");

    const inactive = screen.getByRole("link", { name: "All" });
    expect(inactive.getAttribute("aria-current")).toBeNull();
    expect(inactive.getAttribute("data-active")).toBe("false");
  });

  it("honours an explicit `active: true` flag over the currentPath match", () => {
    // Simulates the user-profile case where tab switching is driven by
    // query params, so href equality with currentPath isn't reliable.
    const tabs = [
      { label: "Exercises", href: "/users/alice", active: true },
      { label: "Bundles", href: "/users/alice?tab=bundles" },
      { label: "Workouts", href: "/users/alice?tab=workouts" },
      { label: "Programs", href: "/users/alice?tab=programs" },
    ] as const;
    render(<AssetTypeNav tabs={tabs} currentPath="/users/alice?tab=bundles" />);

    const exercises = screen.getByRole("link", { name: "Exercises" });
    expect(exercises.getAttribute("aria-current")).toBe("page");

    // Even though currentPath matches Bundles' href, the explicit flag is
    // off, so it must not claim `aria-current`.
    const bundles = screen.getByRole("link", { name: "Bundles" });
    expect(bundles.getAttribute("aria-current")).toBeNull();
  });

  it("exposes the custom ariaLabel on the underlying nav", () => {
    render(
      <AssetTypeNav
        tabs={TABS}
        currentPath="/library"
        ariaLabel="Library asset types"
      />
    );
    expect(
      screen.getByRole("navigation", { name: "Library asset types" })
    ).toBeInTheDocument();
  });
});
