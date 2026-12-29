import { describe, it, expect, afterEach } from "vitest";
import { render, screen, cleanup, fireEvent } from "@testing-library/react";
import { CreateRepoMenu, REPO_OPTIONS } from "@/components/library/CreateRepoMenu";

describe("CreateRepoMenu", () => {
  afterEach(() => cleanup());

  it("renders the trigger labeled for accessibility", () => {
    render(<CreateRepoMenu />);
    const trigger = screen.getByRole("button", { name: "Create a new repo" });
    expect(trigger).toBeInTheDocument();
    expect(trigger).toHaveTextContent(/new repo/i);
  });

  it("opens the menu on click and renders all four repo-type options", () => {
    render(<CreateRepoMenu />);
    const trigger = screen.getByRole("button", { name: "Create a new repo" });
    fireEvent.click(trigger);

    const items = screen.getAllByRole("menuitem");
    expect(items).toHaveLength(REPO_OPTIONS.length);

    const labels = items.map((el) => el.textContent ?? "");
    expect(labels.some((t) => t.includes("New exercise"))).toBe(true);
    expect(labels.some((t) => t.includes("New bundle"))).toBe(true);
    expect(labels.some((t) => t.includes("New workout"))).toBe(true);
    expect(labels.some((t) => t.includes("New program"))).toBe(true);
  });

  it("points each option at its per-type /library/{type}/new route", () => {
    render(<CreateRepoMenu />);
    fireEvent.click(screen.getByRole("button", { name: "Create a new repo" }));

    const items = screen.getAllByRole("menuitem") as HTMLAnchorElement[];
    const hrefs = items.map((a) => a.getAttribute("href"));
    expect(hrefs).toEqual(
      expect.arrayContaining([
        "/library/exercises/new",
        "/library/bundles/new",
        "/library/workouts/new",
        "/library/programs/new",
      ])
    );
  });
});
