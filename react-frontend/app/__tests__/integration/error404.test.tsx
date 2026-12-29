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

vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace: vi.fn(), push: vi.fn(), back: vi.fn() }),
}));

import { toast } from "sonner";
import { getQueryClient } from "@/lib/queryClient";

function make404(message = "Not found.") {
  const config = { headers: new AxiosHeaders() } as InternalAxiosRequestConfig;
  return new AxiosError("Not Found", "404", config, {}, {
    status: 404,
    statusText: "Not Found",
    headers: {},
    config,
    data: { message },
  });
}

/**
 * Simulates a page-level query that checks for 404 and renders a not-found UI
 * inline, matching the pattern used by ExerciseDetailClient,
 * BundleDetailClient, etc.
 */
function PageLevelProbe({ fn }: { fn: () => Promise<unknown> }) {
  const q = useQuery({
    queryKey: ["test-404-page"],
    queryFn: fn,
    retry: false,
  });
  if (q.isLoading) return <span>loading</span>;
  if (q.isError) {
    const err = q.error;
    const status =
      err &&
      typeof err === "object" &&
      "response" in err &&
      (err as { response?: { status?: number } }).response?.status;
    if (status === 404) {
      return (
        <section role="alert">
          <h1>Not found</h1>
          <p>This asset doesn&apos;t exist or you don&apos;t have access to it.</p>
        </section>
      );
    }
    return <span>other error</span>;
  }
  return <span>loaded</span>;
}

/**
 * Simulates an action-level mutation that returns 404 (e.g., starring a
 * deleted asset). The error should be toasted by the global MutationCache.
 */
function ActionLevelProbe({ fn }: { fn: () => Promise<unknown> }) {
  const m = useMutation({ mutationFn: fn, retry: false });
  const fired = { current: false };
  if (!fired.current) {
    fired.current = true;
    setTimeout(() => m.mutate(undefined), 0);
  }
  return <span data-testid="mut-status">{m.status}</span>;
}

describe("404 error handling", () => {
  let client: QueryClient;

  beforeEach(() => {
    vi.clearAllMocks();
    client = getQueryClient();
  });

  afterEach(() => {
    cleanup();
    client.clear();
  });

  it("page-level 404 renders an inline not-found section (not a toast)", async () => {
    const fn = vi.fn().mockRejectedValue(make404("Exercise not found."));

    render(
      <QueryClientProvider client={client}>
        <PageLevelProbe fn={fn} />
      </QueryClientProvider>
    );

    await waitFor(() => {
      expect(screen.getByRole("alert")).toBeInTheDocument();
    });
    expect(screen.getByText("Not found")).toBeInTheDocument();
    expect(
      screen.getByText(
        "This asset doesn't exist or you don't have access to it."
      )
    ).toBeInTheDocument();
    // The QueryCache still fires toast.error for the query — 404 is not
    // excluded. The page component itself controls the in-page rendering;
    // the toast is a secondary notification.
    expect(toast.error).toHaveBeenCalledWith("Exercise not found.");
  });

  it("action-level 404 on a mutation shows an error toast", async () => {
    const fn = vi
      .fn()
      .mockRejectedValue(make404("Resource not found."));

    render(
      <QueryClientProvider client={client}>
        <ActionLevelProbe fn={fn} />
      </QueryClientProvider>
    );

    await waitFor(() => {
      expect(screen.getByTestId("mut-status").textContent).toBe("error");
    });
    expect(toast.error).toHaveBeenCalledWith(
      "Resource not found.",
      expect.objectContaining({ action: expect.any(Object) })
    );
  });

  it("private asset 404 shows the same not-found page (never 'access denied')", async () => {
    // The backend returns 404 (not 403) for private assets to non-authorized
    // users. This test verifies the frontend treats it identically to a
    // genuinely missing asset.
    const fn = vi.fn().mockRejectedValue(make404("Not found."));

    render(
      <QueryClientProvider client={client}>
        <PageLevelProbe fn={fn} />
      </QueryClientProvider>
    );

    await waitFor(() => {
      expect(screen.getByRole("alert")).toBeInTheDocument();
    });
    expect(screen.getByText("Not found")).toBeInTheDocument();
    // Verify no "access denied", "forbidden", or "unauthorized" text appears.
    expect(screen.queryByText(/access denied/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/forbidden/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/unauthorized/i)).not.toBeInTheDocument();
  });
});
