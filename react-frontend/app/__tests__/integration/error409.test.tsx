import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import {
  render,
  screen,
  cleanup,
  waitFor,
} from "@testing-library/react";
import {
  QueryClient,
  QueryClientProvider,
  useMutation,
} from "@tanstack/react-query";
import { AxiosError, AxiosHeaders, type InternalAxiosRequestConfig } from "axios";

vi.mock("sonner", () => ({
  toast: {
    error: vi.fn(),
    loading: vi.fn(),
    dismiss: vi.fn(),
    success: vi.fn(),
  },
}));

import { toast } from "sonner";
import { getQueryClient } from "@/lib/queryClient";

function make409(message: string, data?: Record<string, unknown>) {
  const config = { headers: new AxiosHeaders() } as InternalAxiosRequestConfig;
  return new AxiosError("Conflict", "409", config, {}, {
    status: 409,
    statusText: "Conflict",
    headers: {},
    config,
    data: { message, ...data },
  });
}

/**
 * Simulates a merge mutation that opts-in to 409 handling via
 * `meta: { handles409: true }`. This should suppress the global toast so
 * the component can render its own conflict UI.
 */
function MergeProbe({ fn }: { fn: () => Promise<unknown> }) {
  const m = useMutation({
    mutationFn: fn,
    meta: { handles409: true },
    retry: false,
    onError: (error: unknown) => {
      const err = error as AxiosError;
      if (err.response?.status === 409) {
        // In the real component this opens a merge conflict resolver.
        // Here we just render a marker element.
      }
    },
  });
  const fired = { current: false };
  if (!fired.current) {
    fired.current = true;
    setTimeout(() => m.mutate(undefined), 0);
  }
  return (
    <div>
      <span data-testid="status">{m.status}</span>
      {m.isError &&
        (m.error as AxiosError)?.response?.status === 409 && (
          <div data-testid="conflict-ui">Merge conflict detected</div>
        )}
    </div>
  );
}

/**
 * Simulates a delete mutation that receives a 409 (blocked by reference).
 * Without `handles409`, the global MutationCache fires the error toast.
 */
function DeleteProbe({ fn }: { fn: () => Promise<unknown> }) {
  const m = useMutation({
    mutationFn: fn,
    retry: false,
  });
  const fired = { current: false };
  if (!fired.current) {
    fired.current = true;
    setTimeout(() => m.mutate(undefined), 0);
  }
  return <span data-testid="del-status">{m.status}</span>;
}

describe("409 error handling", () => {
  let client: QueryClient;

  beforeEach(() => {
    vi.clearAllMocks();
    client = getQueryClient();
  });

  afterEach(() => {
    cleanup();
    client.clear();
  });

  it("merge 409 with handles409 meta suppresses global toast and shows conflict UI", async () => {
    const fn = vi.fn().mockRejectedValue(
      make409("Merge conflict", { conflicts: [{ field: "name" }] })
    );

    render(
      <QueryClientProvider client={client}>
        <MergeProbe fn={fn} />
      </QueryClientProvider>
    );

    await waitFor(() => {
      expect(screen.getByTestId("status").textContent).toBe("error");
    });
    // Conflict UI renders in the component.
    expect(screen.getByTestId("conflict-ui")).toBeInTheDocument();
    expect(screen.getByText("Merge conflict detected")).toBeInTheDocument();
    // Global toast.error should NOT have been called — the mutation's
    // `handles409: true` meta flag tells the MutationCache to stay silent.
    expect(toast.error).not.toHaveBeenCalled();
  });

  it("delete 409 without handles409 shows global error toast", async () => {
    const fn = vi.fn().mockRejectedValue(
      make409("This workout is referenced by an active program and cannot be deleted.")
    );

    render(
      <QueryClientProvider client={client}>
        <DeleteProbe fn={fn} />
      </QueryClientProvider>
    );

    await waitFor(() => {
      expect(screen.getByTestId("del-status").textContent).toBe("error");
    });
    expect(toast.error).toHaveBeenCalledWith(
      "This workout is referenced by an active program and cannot be deleted.",
      expect.objectContaining({ action: expect.any(Object) })
    );
  });
});
