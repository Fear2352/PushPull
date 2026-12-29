import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

/**
 * Coverage for the Phase G user-profile rewrite:
 *
 *   - URL → getUserLibrary param flow (mirrors LibraryHubClient).
 *   - Viewer gating: isLibrary + visibility slots omitted when the
 *     authed viewer is NOT the profile user; present when they are.
 *   - Empty states (filtered vs unfiltered) + error branch.
 *   - PageHeader actions: Edit Profile on own profile, Follow/Unfollow
 *     for different-user viewer.
 *
 * Access-control enforcement is server-side (verified in
 * `UserProfileLibraryIndexTest.php`) — the frontend omit here is a
 * UX simplification, not the line of defense.
 */

let urlSearch = "";
const replaceMock = vi.fn((href: string) => {
  urlSearch = href.startsWith("?") ? href.slice(1) : href;
});

vi.mock("next/navigation", () => ({
  useRouter: () => ({
    push: vi.fn(),
    back: vi.fn(),
    replace: replaceMock,
  }),
  useSearchParams: () => new URLSearchParams(urlSearch),
}));

vi.mock("@/lib/api/library", () => ({
  getUserLibrary: vi.fn(),
}));

vi.mock("@/lib/api/users", () => ({
  getUserProfile: vi.fn(),
}));

vi.mock("@/lib/hooks/useLookups", () => ({
  useMuscles: () => ({ data: [{ id: 1, name: "Chest" }] }),
  useMuscleGroups: () => ({ data: [{ id: 10, name: "Push" }] }),
  useCategories: () => ({ data: [{ id: 20, name: "Strength" }] }),
}));

const followToggleMock = vi.fn();
vi.mock("@/lib/hooks/useFollowMutation", () => ({
  useFollowMutation: () => ({
    toggle: followToggleMock,
    isPending: false,
  }),
}));

// Authed viewer mock — overridden per-test by reassigning `viewerMock`.
let viewerMock: { id: number; username: string } | null = {
  id: 42,
  username: "alice",
};
vi.mock("@/lib/context/AuthContext", () => ({
  useAuth: () => ({
    user: viewerMock,
    loading: false,
    login: vi.fn(),
    logout: vi.fn(),
    register: vi.fn(),
  }),
}));

vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn() },
}));

import UserProfileClient from "@/app/(app)/users/[username]/UserProfileClient";
import * as libraryApi from "@/lib/api/library";
import * as usersApi from "@/lib/api/users";
import { mockLibraryResponse } from "@/__tests__/helpers/paginatedMocks";
import type { Exercise } from "@/lib/types";
import type { LibraryItem } from "@/lib/types/librarySchema";
import type { AxiosResponse } from "axios";

const mockedGetUserLibrary = vi.mocked(libraryApi.getUserLibrary);
const mockedGetUserProfile = vi.mocked(usersApi.getUserProfile);

function exerciseItem(overrides: Partial<Exercise> = {}): LibraryItem {
  return {
    type: "exercise",
    data: {
      id: 101,
      name: "Bench Press",
      slug: "bench-press",
      description: null,
      creator: { id: 42, username: "alice" },
      visibility_type_id: 1,
      visibility: "public",
      is_forked: false,
      forked_origin_id: null,
      is_library: true,
      muscles: [],
      stars_count: 2,
      is_starred: false,
      forks_count: 0,
      created_at: "2026-04-10T00:00:00Z",
      updated_at: "2026-04-10T00:00:00Z",
      ...overrides,
    } as Exercise,
  };
}

function profileResponse(
  overrides: Partial<{
    id: number;
    username: string;
    bio: string | null;
    is_following: boolean;
  }> = {},
): AxiosResponse<{
  data: {
    id: number;
    username: string;
    bio: string | null;
    created_at: string;
    exercise_count: number;
    exercise_bundle_count: number;
    workout_count: number;
    program_count: number;
    follower_count: number;
    following_count: number;
    is_following?: boolean;
  };
}> {
  return {
    data: {
      data: {
        id: 42,
        username: "alice",
        bio: null,
        created_at: "2026-01-01T00:00:00Z",
        exercise_count: 0,
        exercise_bundle_count: 0,
        workout_count: 0,
        program_count: 0,
        follower_count: 3,
        following_count: 2,
        is_following: false,
        ...overrides,
      },
    },
    status: 200,
    statusText: "OK",
    headers: {},
    config: {} as AxiosResponse["config"],
  };
}

function renderProfile(username = "alice") {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={client}>
      <UserProfileClient username={username} />
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  urlSearch = "";
  replaceMock.mockClear();
  followToggleMock.mockClear();
  mockedGetUserLibrary.mockReset();
  mockedGetUserProfile.mockReset();
  viewerMock = { id: 42, username: "alice" };
  window.localStorage.clear();
});

afterEach(() => cleanup());

describe("UserProfileClient", () => {
  it("fetches getUserLibrary with the username + URL filters as params", async () => {
    urlSearch = new URLSearchParams({
      search: "bench",
      types: "exercise",
      sort: "most_starred",
      page: "2",
      per_page: "50",
    }).toString();
    mockedGetUserProfile.mockResolvedValue(profileResponse());
    mockedGetUserLibrary.mockResolvedValue(
      mockLibraryResponse([exerciseItem()], {
        page: 2,
        per_page: 50,
        total: 60,
      }),
    );

    renderProfile("alice");

    await waitFor(() =>
      expect(mockedGetUserLibrary).toHaveBeenCalledTimes(1),
    );
    const [passedUsername, passedParams] =
      mockedGetUserLibrary.mock.calls[0] as [
        string,
        Record<string, unknown> | undefined,
      ];
    expect(passedUsername).toBe("alice");
    expect(passedParams?.search).toBe("bench");
    expect(passedParams?.types).toBe("exercise");
    expect(passedParams?.sort).toBe("most_starred");
    expect(passedParams?.page).toBe(2);
    expect(passedParams?.per_page).toBe(50);
    expect(passedParams?.is_library).toBe("true");
  });

  it("mounts isLibrary + visibility slots when viewer is the profile user", async () => {
    // Viewer id 42 == profile user id 42.
    viewerMock = { id: 42, username: "alice" };
    mockedGetUserProfile.mockResolvedValue(profileResponse({ id: 42 }));
    mockedGetUserLibrary.mockResolvedValue(
      mockLibraryResponse([exerciseItem()], {
        per_page: 20,
        total: 1,
      }),
    );

    renderProfile("alice");

    await waitFor(() =>
      expect(mockedGetUserLibrary).toHaveBeenCalled(),
    );

    // Own profile → library-scope pill group (isLibrary slot) + a
    // visibility <select> (visibility slot) are rendered.
    expect(screen.queryAllByRole("group", { name: /library scope/i }).length)
      .toBeGreaterThan(0);
    expect(screen.queryAllByLabelText("Visibility").length).toBeGreaterThan(0);

    // Own profile → "Edit Profile" CTA in the header; no Follow button.
    expect(screen.queryByRole("link", { name: /edit your profile/i }))
      .not.toBeNull();
    expect(screen.queryByRole("button", { name: /^follow$|^unfollow$/i }))
      .toBeNull();
  });

  it("omits isLibrary + visibility slots when viewer is a different user", async () => {
    // Viewer id 99 != profile user id 42.
    viewerMock = { id: 99, username: "bob" };
    mockedGetUserProfile.mockResolvedValue(profileResponse({ id: 42 }));
    mockedGetUserLibrary.mockResolvedValue(
      mockLibraryResponse([exerciseItem()], {
        per_page: 20,
        total: 1,
      }),
    );

    renderProfile("alice");

    await waitFor(() =>
      expect(mockedGetUserLibrary).toHaveBeenCalled(),
    );

    expect(
      screen.queryAllByRole("group", { name: /library scope/i }).length,
    ).toBe(0);
    expect(screen.queryAllByLabelText("Visibility").length).toBe(0);

    // Viewer is a different user → "Follow" button visible, no Edit.
    expect(screen.queryByRole("link", { name: /edit your profile/i }))
      .toBeNull();
    expect(screen.queryByRole("button", { name: /Follow|Unfollow/ }))
      .not.toBeNull();
  });

  it("omits isLibrary + visibility slots for unauthenticated viewer", async () => {
    viewerMock = null;
    mockedGetUserProfile.mockResolvedValue(profileResponse({ id: 42 }));
    mockedGetUserLibrary.mockResolvedValue(
      mockLibraryResponse([exerciseItem()], {
        per_page: 20,
        total: 1,
      }),
    );

    renderProfile("alice");

    await waitFor(() =>
      expect(mockedGetUserLibrary).toHaveBeenCalled(),
    );

    expect(
      screen.queryAllByRole("group", { name: /library scope/i }).length,
    ).toBe(0);
    expect(screen.queryAllByLabelText("Visibility").length).toBe(0);
    // Unauthed viewer → no Edit and no Follow (canFollow requires auth).
    expect(screen.queryByRole("link", { name: /edit your profile/i }))
      .toBeNull();
    expect(screen.queryByRole("button", { name: /Follow|Unfollow/ }))
      .toBeNull();
  });

  it("toggling a type chip updates URL and resets page", async () => {
    urlSearch = "page=3";
    mockedGetUserProfile.mockResolvedValue(profileResponse());
    mockedGetUserLibrary.mockResolvedValue(
      mockLibraryResponse([exerciseItem()], {
        page: 3,
        per_page: 20,
        total: 60,
      }),
    );

    renderProfile("alice");

    await waitFor(() =>
      expect(mockedGetUserLibrary).toHaveBeenCalled(),
    );

    const workoutsChip = await screen.findByRole("checkbox", {
      name: "Workouts",
    });
    fireEvent.click(workoutsChip);

    await waitFor(() => {
      const last = replaceMock.mock.calls.at(-1)![0] as string;
      expect(last).toContain("types=workout");
      expect(last).not.toContain("page=3");
    });
  });

  it("renders filtered empty-state copy when a filter is active and no results", async () => {
    viewerMock = { id: 99, username: "bob" };
    urlSearch = "search=nothing";
    mockedGetUserProfile.mockResolvedValue(profileResponse({ id: 42 }));
    mockedGetUserLibrary.mockResolvedValue(
      mockLibraryResponse([], { per_page: 20, total: 0 }),
    );

    renderProfile("alice");
    await screen.findByText("No repos match your filters");
  });

  it("renders own-profile unfiltered empty-state when no filter and no results", async () => {
    viewerMock = { id: 42, username: "alice" };
    mockedGetUserProfile.mockResolvedValue(profileResponse({ id: 42 }));
    mockedGetUserLibrary.mockResolvedValue(
      mockLibraryResponse([], { per_page: 20, total: 0 }),
    );

    renderProfile("alice");
    await screen.findByText("You haven't published any repos yet");
  });

  it("renders different-viewer unfiltered empty-state copy", async () => {
    viewerMock = { id: 99, username: "bob" };
    mockedGetUserProfile.mockResolvedValue(profileResponse({ id: 42 }));
    mockedGetUserLibrary.mockResolvedValue(
      mockLibraryResponse([], { per_page: 20, total: 0 }),
    );

    renderProfile("alice");
    await screen.findByText("@alice hasn't published any repos yet");
  });

  it("renders Pagination top + bottom when total > 0", async () => {
    mockedGetUserProfile.mockResolvedValue(profileResponse());
    mockedGetUserLibrary.mockResolvedValue(
      mockLibraryResponse([exerciseItem()], {
        per_page: 20,
        total: 1,
      }),
    );

    renderProfile("alice");

    await waitFor(() => {
      const selects = screen.getAllByLabelText("Items per page");
      expect(selects.length).toBe(2);
    });
  });

  it("renders the error branch when getUserLibrary throws", async () => {
    mockedGetUserProfile.mockResolvedValue(profileResponse());
    mockedGetUserLibrary.mockRejectedValue(new Error("shape mismatch"));

    renderProfile("alice");

    await waitFor(() => {
      expect(
        screen.getByRole("alert").textContent,
      ).toMatch(/Couldn.t load @alice.s assets/);
    });
  });

  it("renders the 404 branch when getUserProfile returns 404", async () => {
    const axiosError = Object.assign(new Error("not found"), {
      isAxiosError: true,
      response: { status: 404 },
    });
    mockedGetUserProfile.mockRejectedValue(axiosError);

    renderProfile("ghost");
    await screen.findByText("User not found");
  });
});
