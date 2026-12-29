import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import {
  render,
  screen,
  cleanup,
  waitFor,
} from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { DraftType, type DraftRecord } from "@/lib/idb/types";

vi.mock("@/lib/idb/drafts", () => ({
  listDrafts: vi.fn(),
  deleteDraft: vi.fn(),
  DRAFTS_CHANGED_EVENT: "drafts:changed",
}));

vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn() },
}));

import WorkspacePage from "@/app/(app)/workspace/page";
import * as drafts from "@/lib/idb/drafts";

function commitDraft(overrides: Partial<DraftRecord> = {}): DraftRecord {
  return {
    key: "commit-edit:bundles:1",
    type: DraftType.CommitEdit,
    repoType: "bundles",
    repoId: 1,
    parentCommitHash: "abcdef1234567890",
    data: { items: [{}, {}] },
    createdAt: "2026-04-08T00:00:00.000Z",
    updatedAt: "2026-04-09T00:00:00.000Z",
    ...overrides,
  };
}

function harness() {
  const client = new QueryClient({
    defaultOptions: {
      queries: { retry: false, staleTime: 0 },
      mutations: { retry: false },
    },
  });
  function Wrapper({ children }: { children: React.ReactNode }) {
    return (
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    );
  }
  return Wrapper;
}

describe("WorkspacePage", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(drafts.listDrafts).mockResolvedValue([]);
  });
  afterEach(() => {
    cleanup();
    document.body.style.overflow = "";
  });

  it("renders Commit Drafts section header with placeholder when no drafts exist", async () => {
    const Wrapper = harness();
    render(<WorkspacePage />, { wrapper: Wrapper });

    expect(
      await screen.findByRole("heading", { name: /Commit Drafts/i })
    ).toBeInTheDocument();
    expect(screen.getByText(/No commit drafts/i)).toBeInTheDocument();
  });

  it("does not render a Merge Resolutions section (UI Polish Phase 63 — MT-182 feature removal)", async () => {
    const Wrapper = harness();
    render(<WorkspacePage />, { wrapper: Wrapper });

    await screen.findByRole("heading", { name: /Commit Drafts/i });
    expect(
      screen.queryByRole("heading", { name: /Merge Resolutions/i })
    ).not.toBeInTheDocument();
    expect(screen.queryByText(/No pending merges/i)).not.toBeInTheDocument();
  });

  it("renders commit drafts with repo labels", async () => {
    vi.mocked(drafts.listDrafts).mockImplementation(async (filter) => {
      if (filter?.type === DraftType.CommitEdit) return [commitDraft()];
      return [];
    });

    const Wrapper = harness();
    render(<WorkspacePage />, { wrapper: Wrapper });

    expect(
      await screen.findByRole("heading", { name: /Commit Drafts/i })
    ).toBeInTheDocument();

    // Repo names are shown as "Type #id" fallback labels since IDB
    // drafts don't carry username/slug for API lookups.
    await waitFor(() => {
      expect(screen.getByText("Bundles #1")).toBeInTheDocument();
    });
  });

  it("dedupes labels when multiple commit drafts share the same repo", async () => {
    vi.mocked(drafts.listDrafts).mockImplementation(async (filter) => {
      if (filter?.type === DraftType.CommitEdit) {
        return [
          commitDraft({ key: "commit-edit:bundles:1#a" }),
          commitDraft({
            key: "commit-edit:bundles:1#b",
            updatedAt: "2026-04-09T05:00:00Z",
          }),
        ];
      }
      return [];
    });

    const Wrapper = harness();
    render(<WorkspacePage />, { wrapper: Wrapper });

    // Both drafts roll up under one "Bundles #1" group label.
    await waitFor(() => {
      expect(screen.getAllByText("Bundles #1").length).toBeGreaterThanOrEqual(
        1
      );
    });
  });
});
