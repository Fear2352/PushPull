import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import {
  render,
  screen,
  cleanup,
  fireEvent,
  waitFor,
} from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

// NOTE: test mocks are hand-rolled to match the current wire shape.
// Phase 8 of the Reaudit 1 implementation plan replaces these with
// zod-derived fixtures captured from the live API.

const pushMock = vi.fn();
const replaceMock = vi.fn();
vi.mock("next/navigation", () => ({
  useRouter: () => ({
    push: pushMock,
    replace: replaceMock,
    back: vi.fn(),
  }),
}));

vi.mock("@/lib/api/exercises", () => ({
  getExercise: vi.fn(),
  updateExercise: vi.fn(),
  updateExerciseMetadata: vi.fn(),
  updateExerciseMuscles: vi.fn(),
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
  getMuscles: vi.fn().mockResolvedValue({ data: { data: [] } }),
  getCategories: vi.fn().mockResolvedValue({ data: { data: [] } }),
}));

const authMock = vi.fn();
vi.mock("@/lib/context/AuthContext", () => ({
  useAuth: () => authMock(),
}));

vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn() },
}));

import EditExerciseClient from "@/app/(app)/users/[username]/exercises/[slug]/edit/EditExerciseClient";
import * as exercisesApi from "@/lib/api/exercises";
import type { Exercise } from "@/lib/types";

const EXERCISE: Exercise = {
  id: 42,
  name: "Bench Press",
  slug: "bench-press",
  description: "Flat barbell bench press.",
  visibility_type_id: 1,
  visibility: "public",
  creator: { id: 1, username: "alice" },
  is_forked: false,
  forked_origin_id: null,
  is_library: true,
  is_starred: false,
  stars_count: 5,
  muscles: [],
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
      <EditExerciseClient username="alice" slug="bench-press" />
    </QueryClientProvider>
  );
}

describe("EditExerciseClient — L-BE7 split (creator-only, degenerate)", () => {
  beforeEach(() => {
    pushMock.mockClear();
    replaceMock.mockClear();
    vi.mocked(exercisesApi.getExercise).mockReset();
    vi.mocked(exercisesApi.updateExercise).mockReset();
    vi.mocked(exercisesApi.updateExerciseMetadata).mockReset();
    vi.mocked(exercisesApi.updateExerciseMuscles).mockReset();
    vi.mocked(exercisesApi.getExercise).mockResolvedValue(
      ax({ data: EXERCISE }) as never
    );
  });

  afterEach(() => {
    cleanup();
  });

  it("creator submits description + metadata split across both endpoints", async () => {
    authMock.mockReturnValue({
      user: { id: 1, username: "alice" },
      loading: false,
    });

    vi.mocked(exercisesApi.updateExercise).mockResolvedValue(
      ax({ data: { ...EXERCISE, description: "New." } }) as never
    );
    vi.mocked(exercisesApi.updateExerciseMetadata).mockResolvedValue(
      ax({ data: { ...EXERCISE, name: "Incline Bench", slug: "incline-bench" } }) as never
    );
    vi.mocked(exercisesApi.updateExerciseMuscles).mockResolvedValue(
      ax({ data: { ...EXERCISE } }) as never
    );

    harness();
    await screen.findByDisplayValue("Flat barbell bench press.");
    fireEvent.change(screen.getByDisplayValue("Bench Press"), {
      target: { value: "Incline Bench" },
    });
    fireEvent.change(screen.getByDisplayValue("Flat barbell bench press."), {
      target: { value: "New." },
    });
    fireEvent.click(
      screen.getByRole("button", { name: /save changes/i })
    );

    await waitFor(() => {
      expect(exercisesApi.updateExercise).toHaveBeenCalledWith(
        "alice",
        "bench-press",
        { description: "New." }
      );
      expect(exercisesApi.updateExerciseMetadata).toHaveBeenCalledWith(
        "alice",
        "bench-press",
        expect.objectContaining({
          name: "Incline Bench",
          visibility_type_id: 1,
          is_library: true,
        })
      );
      // Muscles called with the slug from the metadata response (post-rename).
      expect(exercisesApi.updateExerciseMuscles).toHaveBeenCalledWith(
        "alice",
        "incline-bench",
        []
      );
    });
  });

  it("non-creator is redirected to read-only detail page", async () => {
    authMock.mockReturnValue({
      user: { id: 2, username: "bob" },
      loading: false,
    });

    harness();
    await waitFor(() => {
      expect(replaceMock).toHaveBeenCalledWith(
        "/users/alice/exercises/bench-press"
      );
    });
  });
});
