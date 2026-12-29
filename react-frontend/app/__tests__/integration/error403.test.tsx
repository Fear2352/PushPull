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
  useQuery,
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

function make403(message = "This action is unauthorized.") {
  const config = { headers: new AxiosHeaders() } as InternalAxiosRequestConfig;
  return new AxiosError("Forbidden", "403", config, {}, {
    status: 403,
    statusText: "Forbidden",
    headers: {},
    config,
    data: { message },
  });
}

/** Probe that fires a query returning a 403 error. */
function QueryProbe({ fn }: { fn: () => Promise<unknown> }) {
  const q = useQuery({
    queryKey: ["test-403-query"],
    queryFn: fn,
    retry: false,
  });
  return <span data-testid="status">{q.status}</span>;
}

/** Probe that fires a mutation returning a 403 error on mount. */
function MutationProbe({ fn }: { fn: () => Promise<unknown> }) {
  const m = useMutation({
    mutationFn: fn,
    retry: false,
  });
  // Fire once on mount.
  const fired = { current: false };
  if (!fired.current) {
    fired.current = true;
    // Defer to avoid React "Cannot update during render" warning.
    setTimeout(() => m.mutate(undefined), 0);
  }
  return <span data-testid="mut-status">{m.status}</span>;
}

describe("403 error handling — error toast", () => {
  let client: QueryClient;

  beforeEach(() => {
    vi.clearAllMocks();
    client = getQueryClient();
  });

  afterEach(() => {
    cleanup();
    client.clear();
  });

  it("query 403 triggers an error toast with the API message", async () => {
    const fn = vi.fn().mockRejectedValue(make403("Email not verified."));

    render(
      <QueryClientProvider client={client}>
        <QueryProbe fn={fn} />
      </QueryClientProvider>
    );

    await waitFor(() => {
      expect(screen.getByTestId("status").textContent).toBe("error");
    });
    expect(toast.error).toHaveBeenCalledWith("Email not verified.");
  });

  it("mutation 403 triggers an error toast with the API message", async () => {
    const fn = vi
      .fn()
      .mockRejectedValue(make403("Only the owner can merge."));

    render(
      <QueryClientProvider client={client}>
        <MutationProbe fn={fn} />
      </QueryClientProvider>
    );

    await waitFor(() => {
      expect(screen.getByTestId("mut-status").textContent).toBe("error");
    });
    expect(toast.error).toHaveBeenCalledWith(
      "Only the owner can merge.",
      expect.objectContaining({ action: expect.any(Object) })
    );
  });
});
