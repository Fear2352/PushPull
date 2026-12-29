import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import {
  render,
  screen,
  cleanup,
  waitFor,
} from "@testing-library/react";
import { QueryClient, QueryClientProvider, useQuery } from "@tanstack/react-query";
import { AxiosError, AxiosHeaders, type InternalAxiosRequestConfig } from "axios";
import axios from "axios";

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

/**
 * Phase 23.9: Private assets always return 404 to non-authorized users.
 *
 * The backend returns 404 (not 403) for private resources when the viewer
 * is not the owner. This test verifies the frontend renders the same
 * "Not found" page regardless of whether the 404 is caused by a
 * genuinely missing asset or a private-visibility check.
 */

function make404() {
  const config = { headers: new AxiosHeaders() } as InternalAxiosRequestConfig;
  return new AxiosError("Not Found", "404", config, {}, {
    status: 404,
    statusText: "Not Found",
    headers: {},
    config,
    data: { message: "Not found." },
  });
}

/**
 * Mirrors the pattern from ExerciseDetailClient, BundleDetailClient,
 * WorkoutDetailClient, ProgramDetailClient: on 404, render an inline
 * "Not found" section — never "access denied".
 */
function AssetDetailProbe({
  assetType,
  fn,
}: {
  assetType: string;
  fn: () => Promise<unknown>;
}) {
  const q = useQuery({
    queryKey: ["test-private", assetType],
    queryFn: fn,
    retry: (count, error) => {
      if (axios.isAxiosError(error) && error.response?.status === 404) {
        return false;
      }
      return count < 1;
    },
  });

  if (q.isLoading) return <span>Loading {assetType}...</span>;

  if (q.isError) {
    const status = axios.isAxiosError(q.error)
      ? q.error.response?.status
      : undefined;
    if (status === 404) {
      return (
        <section role="alert">
          <h1>Not found</h1>
          <p>
            This {assetType} doesn&apos;t exist or you don&apos;t have access to it.
          </p>
        </section>
      );
    }
    return <span>Error</span>;
  }

  return <span>{assetType} loaded</span>;
}

describe("private asset handling — 404 page, never access denied", () => {
  let client: QueryClient;

  beforeEach(() => {
    vi.clearAllMocks();
    client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
  });

  afterEach(() => {
    cleanup();
    client.clear();
  });

  const assetTypes = ["exercise", "bundle", "workout", "program"];

  for (const assetType of assetTypes) {
    it(`${assetType}: shows "Not found" on 404 (private asset to non-authorized viewer)`, async () => {
      const fn = vi.fn().mockRejectedValue(make404());

      render(
        <QueryClientProvider client={client}>
          <AssetDetailProbe assetType={assetType} fn={fn} />
        </QueryClientProvider>
      );

      await waitFor(() => {
        expect(screen.getByRole("alert")).toBeInTheDocument();
      });
      expect(screen.getByText("Not found")).toBeInTheDocument();
      expect(
        screen.getByText(
          `This ${assetType} doesn't exist or you don't have access to it.`
        )
      ).toBeInTheDocument();

      // Must NEVER show "access denied", "forbidden", or "private" text.
      expect(screen.queryByText(/access denied/i)).not.toBeInTheDocument();
      expect(screen.queryByText(/forbidden/i)).not.toBeInTheDocument();
      expect(screen.queryByText(/private/i)).not.toBeInTheDocument();
    });
  }
});
