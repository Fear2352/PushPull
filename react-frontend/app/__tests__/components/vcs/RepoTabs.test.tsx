import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, cleanup, fireEvent } from "@testing-library/react";
import { RepoTabs } from "@/components/vcs/RepoTabs";

describe("RepoTabs", () => {
  afterEach(() => cleanup());

  const tabs = [
    { key: "content" as const, label: "Content" },
    { key: "graph" as const, label: "Graph" },
  ];

  it("renders all tabs and marks the active one", () => {
    render(
      <RepoTabs activeTab="content" onTabChange={() => {}} tabs={tabs} />
    );
    const content = screen.getByRole("tab", { name: "Content" });
    const graph = screen.getByRole("tab", { name: "Graph" });
    expect(content).toHaveAttribute("aria-selected", "true");
    expect(graph).toHaveAttribute("aria-selected", "false");
  });

  it("fires onTabChange when a different tab is clicked", () => {
    const onTabChange = vi.fn();
    render(
      <RepoTabs activeTab="content" onTabChange={onTabChange} tabs={tabs} />
    );
    fireEvent.click(screen.getByRole("tab", { name: "Graph" }));
    expect(onTabChange).toHaveBeenCalledWith("graph");
  });

  it("renders a badge only when badge > 0", () => {
    render(
      <RepoTabs
        activeTab="content"
        onTabChange={() => {}}
        tabs={[
          { key: "content", label: "Content", badge: 0 },
          { key: "graph", label: "Graph", badge: 3 },
        ]}
      />
    );
    // badge=0 should not render any badge element
    expect(screen.queryByLabelText(/0 drafts/i)).not.toBeInTheDocument();
    // badge=3 should render
    expect(screen.getByLabelText("3 drafts")).toBeInTheDocument();
    expect(screen.getByText("3")).toBeInTheDocument();
  });
});
