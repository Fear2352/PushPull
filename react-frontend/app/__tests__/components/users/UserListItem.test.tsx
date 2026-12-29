import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, cleanup, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

vi.mock("@/lib/api/users", () => ({
  follow: vi.fn(),
  unfollow: vi.fn(),
}));

import { UserListItem } from "@/components/users/UserListItem";
import * as usersApi from "@/lib/api/users";
import type { User } from "@/lib/types";

function harness(client: QueryClient) {
  function Wrapper({ children }: { children: React.ReactNode }) {
    return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
  }
  return Wrapper;
}

const sampleUser: User = {
  id: 42,
  username: "bob",
  email: "bob@example.com",
  email_verified_at: "2026-04-01T00:00:00.000Z",
  bio: null,
  created_at: "2026-04-01T00:00:00.000Z",
  email_otp_enabled: false,
  two_factor_confirmed: false,
};

describe("UserListItem", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });
  afterEach(() => {
    cleanup();
  });

  it("renders username with profile link", () => {
    const client = new QueryClient({
      defaultOptions: { mutations: { retry: false } },
    });
    render(
      <UserListItem
        user={sampleUser}
        isSelf={false}
        authViewerExists={true}
        currentlyFollowing={false}
      />,
      { wrapper: harness(client) }
    );
    expect(screen.getByText("@bob")).toBeInTheDocument();
    const link = screen.getAllByRole("link")[0];
    expect(link).toHaveAttribute("href", "/users/bob");
  });

  it("hides follow button when viewer is the same user", () => {
    const client = new QueryClient({
      defaultOptions: { mutations: { retry: false } },
    });
    render(
      <UserListItem
        user={sampleUser}
        isSelf={true}
        authViewerExists={true}
        currentlyFollowing={false}
      />,
      { wrapper: harness(client) }
    );
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
  });

  it("hides follow button for unauthenticated viewers", () => {
    const client = new QueryClient({
      defaultOptions: { mutations: { retry: false } },
    });
    render(
      <UserListItem
        user={sampleUser}
        isSelf={false}
        authViewerExists={false}
        currentlyFollowing={false}
      />,
      { wrapper: harness(client) }
    );
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
  });

  it("renders Follow label when currentlyFollowing is false", () => {
    const client = new QueryClient({
      defaultOptions: { mutations: { retry: false } },
    });
    render(
      <UserListItem
        user={sampleUser}
        isSelf={false}
        authViewerExists={true}
        currentlyFollowing={false}
      />,
      { wrapper: harness(client) }
    );
    const btn = screen.getByRole("button");
    expect(btn).toHaveTextContent("Follow");
    expect(btn).toHaveAttribute("aria-pressed", "false");
  });

  it("renders Unfollow label when currentlyFollowing is true", () => {
    const client = new QueryClient({
      defaultOptions: { mutations: { retry: false } },
    });
    render(
      <UserListItem
        user={sampleUser}
        isSelf={false}
        authViewerExists={true}
        currentlyFollowing={true}
      />,
      { wrapper: harness(client) }
    );
    const btn = screen.getByRole("button");
    expect(btn).toHaveTextContent("Unfollow");
    expect(btn).toHaveAttribute("aria-pressed", "true");
  });

  it("calls follow API when Follow is clicked", async () => {
    const client = new QueryClient({
      defaultOptions: { mutations: { retry: false } },
    });
    vi.mocked(usersApi.follow).mockResolvedValue({} as never);

    render(
      <UserListItem
        user={sampleUser}
        isSelf={false}
        authViewerExists={true}
        currentlyFollowing={false}
      />,
      { wrapper: harness(client) }
    );
    screen.getByRole("button").click();
    await waitFor(() => {
      expect(usersApi.follow).toHaveBeenCalledWith("bob");
    });
  });
});
