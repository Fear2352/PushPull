import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import {
  render,
  screen,
  cleanup,
  fireEvent,
  waitFor,
} from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

const pushMock = vi.fn();
const replaceMock = vi.fn();
vi.mock("next/navigation", () => ({
  useRouter: () => ({
    push: pushMock,
    replace: replaceMock,
    back: vi.fn(),
  }),
}));

vi.mock("@/lib/api/workouts", () => ({
  getWorkout: vi.fn(),
  updateWorkout: vi.fn(),
  updateWorkoutMetadata: vi.fn(),
}));

vi.mock("@/lib/api/lookups", () => ({
  getVisibilityTypes: vi.fn().mockResolvedValue({
    data: {
      data: [
        { id: 1, name: "public" },
        { id: 2, name: "unlisted" },
        { id: 3, name: "private" },
      ],
    },
  }),
}));

const authMock = vi.fn();
vi.mock("@/lib/context/AuthContext", () => ({
  useAuth: () => authMock(),
}));

vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn() },
}));

import EditWorkoutClient from "@/app/(app)/users/[username]/workouts/[slug]/edit/EditWorkoutClient";
import * as workoutsApi from "@/lib/api/workouts";
import type { Workout } from "@/lib/types";

const WORKOUT: Workout = {
  id: 7,
  name: "Push Day",
  slug: "push-day",
  description: "Chest, shoulders, triceps.",
  creator: { id: 1, username: "alice" },
  visibility_type_id: 1,
  visibility: "public",
  is_library: true,
  is_forked: false,
  forked_origin_id: null,
  stars_count: 0,
  is_starred: false,
  latest_commit: null,
  created_at: "2026-01-01T00:00:00Z",
  updated_at: "2026-04-01T00:00:00Z",
};

function ax<T>(data: T) {
  return {
    data,
    status: 200,
    statusText: "OK",
    headers: {},
    config: {} as never,
  };
}

function harness() {
  const client = new QueryClient({
    defaultOptions: {
      queries: { retry: false },
      mutations: { retry: false },
    },
  });
  return render(
    <QueryClientProvider client={client}>
      <EditWorkoutClient username="alice" slug="push-day" />
    </QueryClientProvider>
  );
}

describe("EditWorkoutClient", () => {
  beforeEach(() => {
    pushMock.mockClear();
    replaceMock.mockClear();
    vi.mocked(workoutsApi.getWorkout).mockReset();
    vi.mocked(workoutsApi.updateWorkout).mockReset();
    vi.mocked(workoutsApi.updateWorkoutMetadata).mockReset();
    vi.mocked(workoutsApi.getWorkout).mockResolvedValue(
      ax({ data: WORKOUT }) as never
    );
  });

  afterEach(() => {
    cleanup();
  });

  describe("as owner", () => {
    beforeEach(() => {
      authMock.mockReturnValue({
        user: { id: 1, username: "alice" },
        loading: false,
      });
    });

    it("renders description and metadata sections", async () => {
      harness();
      await screen.findByDisplayValue("Chest, shoulders, triceps.");
      expect(screen.getByDisplayValue("Push Day")).toBeInTheDocument();
      expect(screen.getByText(/Metadata/)).toBeInTheDocument();
      expect(screen.getByLabelText(/^Name$/i)).toBeInTheDocument();
      expect(screen.getByLabelText(/^Visibility$/i)).toBeInTheDocument();
    });

    it("submitting description calls updateWorkout only", async () => {
      vi.mocked(workoutsApi.updateWorkout).mockResolvedValue(
        ax({ data: { ...WORKOUT, description: "New desc." } }) as never
      );

      harness();
      const desc = await screen.findByDisplayValue("Chest, shoulders, triceps.");
      fireEvent.change(desc, { target: { value: "New desc." } });
      fireEvent.click(screen.getByRole("button", { name: /save description/i }));

      await waitFor(() => {
        expect(workoutsApi.updateWorkout).toHaveBeenCalledWith(
          "alice",
          "push-day",
          { description: "New desc." }
        );
      });
      expect(workoutsApi.updateWorkoutMetadata).not.toHaveBeenCalled();
    });

    it("submitting metadata calls updateWorkoutMetadata only", async () => {
      vi.mocked(workoutsApi.updateWorkoutMetadata).mockResolvedValue(
        ax({
          data: {
            ...WORKOUT,
            name: "Push Day 2",
            slug: "push-day-2",
            visibility_type_id: 3,
            visibility: "private",
          },
        }) as never
      );

      harness();
      const nameInput = await screen.findByDisplayValue("Push Day");
      fireEvent.change(nameInput, { target: { value: "Push Day 2" } });
      // Visibility is now a `<Select>` (Phase 57.3) — open + pick "Private".
      const visibilityTrigger = screen.getByRole("combobox", {
        name: /visibility/i,
      });
      fireEvent.click(visibilityTrigger);
      fireEvent.click(await screen.findByRole("option", { name: "private" }));
      fireEvent.click(screen.getByRole("button", { name: /save metadata/i }));

      await waitFor(() => {
        expect(workoutsApi.updateWorkoutMetadata).toHaveBeenCalledWith(
          "alice",
          "push-day",
          { name: "Push Day 2", visibility_type_id: 3, is_library: true }
        );
      });
      expect(workoutsApi.updateWorkout).not.toHaveBeenCalled();
    });
  });

  describe("as non-owner", () => {
    beforeEach(() => {
      authMock.mockReturnValue({
        user: { id: 3, username: "charlie" },
        loading: false,
      });
    });

    it("redirects non-owners away from the edit page", async () => {
      harness();
      await waitFor(() => {
        expect(replaceMock).toHaveBeenCalledWith(
          "/users/alice/workouts/push-day"
        );
      });
    });
  });
});
