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

vi.mock("@/lib/api/bundles", () => ({
  getBundle: vi.fn(),
  updateBundle: vi.fn(),
  updateBundleMetadata: vi.fn(),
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

import EditBundleClient from "@/app/(app)/users/[username]/bundles/[slug]/edit/EditBundleClient";
import * as bundlesApi from "@/lib/api/bundles";
import type { ExerciseBundle } from "@/lib/types";

const BUNDLE: ExerciseBundle = {
  id: 7,
  name: "Push Bundle",
  slug: "push-bundle",
  description: "Chest, shoulders, triceps exercises.",
  creator: { id: 1, username: "alice" },
  visibility_type_id: 1,
  visibility: "public",
  is_forked: false,
  forked_origin_id: null,
  is_library: true,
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
      <EditBundleClient username="alice" slug="push-bundle" />
    </QueryClientProvider>
  );
}

describe("EditBundleClient", () => {
  beforeEach(() => {
    pushMock.mockClear();
    replaceMock.mockClear();
    vi.mocked(bundlesApi.getBundle).mockReset();
    vi.mocked(bundlesApi.updateBundle).mockReset();
    vi.mocked(bundlesApi.updateBundleMetadata).mockReset();
    vi.mocked(bundlesApi.getBundle).mockResolvedValue(
      ax({ data: BUNDLE }) as never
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

    it("renders metadata section", async () => {
      harness();
      await screen.findByDisplayValue("Chest, shoulders, triceps exercises.");
      expect(screen.getByText(/Metadata/)).toBeInTheDocument();
    });

    it("description submit routes to updateBundle only", async () => {
      vi.mocked(bundlesApi.updateBundle).mockResolvedValue(
        ax({ data: { ...BUNDLE, description: "Updated." } }) as never
      );

      harness();
      const desc = await screen.findByDisplayValue(
        "Chest, shoulders, triceps exercises."
      );
      fireEvent.change(desc, { target: { value: "Updated." } });
      fireEvent.click(screen.getByRole("button", { name: /save description/i }));

      await waitFor(() => {
        expect(bundlesApi.updateBundle).toHaveBeenCalledWith(
          "alice",
          "push-bundle",
          { description: "Updated." }
        );
      });
      expect(bundlesApi.updateBundleMetadata).not.toHaveBeenCalled();
    });

    it("metadata submit routes to updateBundleMetadata only", async () => {
      vi.mocked(bundlesApi.updateBundleMetadata).mockResolvedValue(
        ax({
          data: {
            ...BUNDLE,
            name: "Pull Bundle",
            slug: "pull-bundle",
          },
        }) as never
      );

      harness();
      const nameInput = await screen.findByDisplayValue("Push Bundle");
      fireEvent.change(nameInput, { target: { value: "Pull Bundle" } });
      fireEvent.click(screen.getByRole("button", { name: /save metadata/i }));

      await waitFor(() => {
        expect(bundlesApi.updateBundleMetadata).toHaveBeenCalled();
      });
      expect(bundlesApi.updateBundle).not.toHaveBeenCalled();
    });
  });

  describe("as non-owner", () => {
    beforeEach(() => {
      authMock.mockReturnValue({
        user: { id: 3, username: "charlie" },
        loading: false,
      });
    });

    it("non-owner is redirected away", async () => {
      harness();
      await waitFor(() => {
        expect(replaceMock).toHaveBeenCalledWith(
          "/users/alice/bundles/push-bundle"
        );
      });
    });
  });
});
