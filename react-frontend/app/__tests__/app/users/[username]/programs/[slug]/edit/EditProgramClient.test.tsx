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

vi.mock("@/lib/api/programs", () => ({
  getProgram: vi.fn(),
  updateProgram: vi.fn(),
  updateProgramMetadata: vi.fn(),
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

import EditProgramClient from "@/app/(app)/users/[username]/programs/[slug]/edit/EditProgramClient";
import * as programsApi from "@/lib/api/programs";
import type { Program } from "@/lib/types";

const PROGRAM: Program = {
  id: 7,
  name: "PPL Program",
  slug: "ppl-program",
  description: "Push pull legs split.",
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
      <EditProgramClient username="alice" slug="ppl-program" />
    </QueryClientProvider>
  );
}

describe("EditProgramClient", () => {
  beforeEach(() => {
    pushMock.mockClear();
    replaceMock.mockClear();
    vi.mocked(programsApi.getProgram).mockReset();
    vi.mocked(programsApi.updateProgram).mockReset();
    vi.mocked(programsApi.updateProgramMetadata).mockReset();
    vi.mocked(programsApi.getProgram).mockResolvedValue(
      ax({ data: PROGRAM }) as never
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

    it("description submit routes to updateProgram only", async () => {
      vi.mocked(programsApi.updateProgram).mockResolvedValue(
        ax({ data: { ...PROGRAM, description: "Updated." } }) as never
      );

      harness();
      const desc = await screen.findByDisplayValue("Push pull legs split.");
      fireEvent.change(desc, { target: { value: "Updated." } });
      fireEvent.click(screen.getByRole("button", { name: /save description/i }));

      await waitFor(() => {
        expect(programsApi.updateProgram).toHaveBeenCalledWith(
          "alice",
          "ppl-program",
          { description: "Updated." }
        );
      });
      expect(programsApi.updateProgramMetadata).not.toHaveBeenCalled();
    });

    it("metadata submit routes to updateProgramMetadata only", async () => {
      vi.mocked(programsApi.updateProgramMetadata).mockResolvedValue(
        ax({
          data: {
            ...PROGRAM,
            name: "PHUL Program",
            slug: "phul-program",
          },
        }) as never
      );

      harness();
      const nameInput = await screen.findByDisplayValue("PPL Program");
      fireEvent.change(nameInput, { target: { value: "PHUL Program" } });
      fireEvent.click(screen.getByRole("button", { name: /save metadata/i }));

      await waitFor(() => {
        expect(programsApi.updateProgramMetadata).toHaveBeenCalled();
      });
      expect(programsApi.updateProgram).not.toHaveBeenCalled();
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
          "/users/alice/programs/ppl-program"
        );
      });
    });
  });
});
