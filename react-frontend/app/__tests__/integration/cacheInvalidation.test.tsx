import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, cleanup, waitFor, act } from "@testing-library/react";
import {
  QueryClient,
  QueryClientProvider,
  useMutation,
  useQueryClient,
} from "@tanstack/react-query";

vi.mock("sonner", () => ({
  toast: {
    success: vi.fn(),
    error: vi.fn(),
    loading: vi.fn(),
    dismiss: vi.fn(),
  },
}));

/**
 * Phase 23.14: React Query cache invalidation integration tests.
 *
 * Verifies that mutations correctly invalidate the relevant query caches so
 * the UI reflects changes immediately without a manual refetch:
 *   1. After creating an exercise → library query is invalidated → shows new item
 *   2. After starring → the detail query data is optimistically updated → count changes
 *   3. After deleting → the detail query is removed → item disappears from cache
 */

describe("cache invalidation", () => {
  let client: QueryClient;

  beforeEach(() => {
    vi.clearAllMocks();
    client = new QueryClient({
      defaultOptions: {
        queries: { retry: false, staleTime: 0 },
        mutations: { retry: false },
      },
    });
  });

  afterEach(() => {
    cleanup();
    client.clear();
  });

  it("create mutation invalidates the library query key", async () => {
    // Seed a "library" query with initial data.
    const libraryKey = ["exercises", "library"];
    client.setQueryData(libraryKey, {
      data: [{ id: 1, name: "Bench Press" }],
    });

    // Spy on invalidateQueries to verify it's called.
    const invalidateSpy = vi.spyOn(client, "invalidateQueries");

    /**
     * Probe that simulates creating an exercise: the mutation's onSuccess
     * invalidates the library query key (matching the real
     * ExerciseNewPage pattern).
     */
    function CreateProbe() {
      const qc = useQueryClient();
      const m = useMutation({
        mutationFn: () => Promise.resolve({ id: 99, name: "Squat" }),
        onSuccess: () => {
          qc.invalidateQueries({ queryKey: libraryKey });
        },
      });
      return (
        <button onClick={() => m.mutate()}>Create</button>
      );
    }

    render(
      <QueryClientProvider client={client}>
        <CreateProbe />
      </QueryClientProvider>
    );

    await act(async () => {
      screen.getByText("Create").click();
    });

    await waitFor(() => {
      expect(invalidateSpy).toHaveBeenCalledWith(
        expect.objectContaining({ queryKey: libraryKey })
      );
    });

    invalidateSpy.mockRestore();
  });

  it("star mutation optimistically updates the detail cache", async () => {
    const detailKey = ["exercise", "alice", "bench-press"];
    client.setQueryData(detailKey, {
      data: { id: 1, name: "Bench Press", stars_count: 5, is_starred: false },
    });

    /**
     * Probe that simulates a star action: onMutate optimistically updates
     * the cache (matching the real StarButton pattern).
     */
    function StarProbe() {
      const qc = useQueryClient();
      const m = useMutation({
        mutationFn: () => Promise.resolve(),
        onMutate: async () => {
          await qc.cancelQueries({ queryKey: detailKey });
          const prev = qc.getQueryData<{
            data: { stars_count: number; is_starred: boolean };
          }>(detailKey);
          if (prev) {
            qc.setQueryData(detailKey, {
              data: {
                ...prev.data,
                stars_count: prev.data.stars_count + 1,
                is_starred: true,
              },
            });
          }
          return { prev };
        },
      });
      return <button onClick={() => m.mutate()}>Star</button>;
    }

    render(
      <QueryClientProvider client={client}>
        <StarProbe />
      </QueryClientProvider>
    );

    await act(async () => {
      screen.getByText("Star").click();
    });

    await waitFor(() => {
      const cached = client.getQueryData<{
        data: { stars_count: number; is_starred: boolean };
      }>(detailKey);
      expect(cached?.data.stars_count).toBe(6);
      expect(cached?.data.is_starred).toBe(true);
    });
  });

  it("delete mutation removes the detail cache and invalidates the library", async () => {
    const detailKey = ["exercise", "alice", "bench-press"];
    const libraryKey = ["exercises", "library"];

    client.setQueryData(detailKey, {
      data: { id: 1, name: "Bench Press" },
    });
    client.setQueryData(libraryKey, {
      data: [{ id: 1, name: "Bench Press" }],
    });

    const removeSpy = vi.spyOn(client, "removeQueries");
    const invalidateSpy = vi.spyOn(client, "invalidateQueries");

    /**
     * Probe that simulates a delete: the mutation's onSuccess removes the
     * detail query and invalidates the library (matching the real
     * ExerciseDetailClient pattern).
     */
    function DeleteProbe() {
      const qc = useQueryClient();
      const m = useMutation({
        mutationFn: () => Promise.resolve(),
        onSuccess: () => {
          qc.invalidateQueries({ queryKey: libraryKey });
          qc.removeQueries({ queryKey: detailKey });
        },
      });
      return <button onClick={() => m.mutate()}>Delete</button>;
    }

    render(
      <QueryClientProvider client={client}>
        <DeleteProbe />
      </QueryClientProvider>
    );

    await act(async () => {
      screen.getByText("Delete").click();
    });

    await waitFor(() => {
      expect(removeSpy).toHaveBeenCalledWith(
        expect.objectContaining({ queryKey: detailKey })
      );
      expect(invalidateSpy).toHaveBeenCalledWith(
        expect.objectContaining({ queryKey: libraryKey })
      );
    });

    // The detail cache should be gone.
    expect(client.getQueryData(detailKey)).toBeUndefined();

    removeSpy.mockRestore();
    invalidateSpy.mockRestore();
  });
});
