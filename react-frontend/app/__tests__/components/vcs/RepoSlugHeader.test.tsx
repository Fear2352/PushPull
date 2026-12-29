import { describe, it, expect, afterEach } from "vitest";
import { render, screen, cleanup } from "@testing-library/react";
import { ClipboardList } from "lucide-react";
import { RepoSlugHeader } from "@/components/vcs/RepoSlugHeader";

describe("RepoSlugHeader", () => {
  afterEach(() => cleanup());

  const baseProps = {
    backHref: "/library/workouts",
    backLabel: "workouts",
    icon: <ClipboardList size={20} aria-hidden="true" />,
    name: "Seeder: Workout #050",
    username: "qa-user",
    visibility: "public",
    isForked: false,
    forkedOrigin: null,
  };

  it("renders title as `<icon> @username / name` with visibility badge", () => {
    render(<RepoSlugHeader {...baseProps} />);
    expect(screen.getByRole("link", { name: "@qa-user" })).toBeInTheDocument();
    expect(screen.getByText("Seeder: Workout #050")).toBeInTheDocument();
    // VisibilityBadge renders the label text "Public" capitalised.
    expect(screen.getByText("Public")).toBeInTheDocument();
  });

  it("BackLink points to the caller-provided href + label", () => {
    render(<RepoSlugHeader {...baseProps} />);
    const back = screen.getByRole("link", { name: /back to workouts/i });
    expect(back).toHaveAttribute("href", "/library/workouts");
  });

  it("renders primaryActions in the right cluster when provided", () => {
    render(
      <RepoSlugHeader
        {...baseProps}
        primaryActions={<button type="button">Start log</button>}
      />,
    );
    expect(
      screen.getByRole("button", { name: /start log/i }),
    ).toBeInTheDocument();
  });

  it("renders ForkBadge when isForked + forkedOrigin provided", () => {
    render(
      <RepoSlugHeader
        {...baseProps}
        isForked={true}
        forkedOrigin={{
          url: "/users/alice/workouts/origin",
          creatorUsername: "alice",
          name: "Origin Workout",
        }}
      />,
    );
    // ForkBadge renders the text "Forked from @alice/Origin Workout"
    // split across inline spans; assert the source span exists.
    expect(screen.getByText("@alice/Origin Workout")).toBeInTheDocument();
  });

  it("does not render ForkBadge when isForked=false", () => {
    render(<RepoSlugHeader {...baseProps} />);
    expect(screen.queryByText(/forked/i)).not.toBeInTheDocument();
  });

  it("renders metaRow below the title row when provided", () => {
    render(
      <RepoSlugHeader
        {...baseProps}
        metaRow={<div data-testid="meta-row">commit bar</div>}
      />,
    );
    expect(screen.getByTestId("meta-row")).toBeInTheDocument();
  });
});
