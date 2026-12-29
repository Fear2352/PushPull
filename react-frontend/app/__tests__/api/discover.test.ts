import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("@/lib/api/apiConfig", async () => {
  const actual = await vi.importActual<typeof import("@/lib/api/apiConfig")>(
    "@/lib/api/apiConfig"
  );
  return {
    ...actual,
    default: { get: vi.fn() },
  };
});

import { discover, getFeed } from "@/lib/api/discover";
import apiClient from "@/lib/api/apiConfig";
import { mockAxiosResponse } from "@/__tests__/helpers/paginatedMocks";

const mockedGet = apiClient.get as unknown as ReturnType<typeof vi.fn>;

beforeEach(() => {
  mockedGet.mockReset();
});

describe("discover()", () => {
  it("calls GET /discover with no params when called without arguments", async () => {
    mockedGet.mockResolvedValueOnce(
      mockAxiosResponse({
        data: [],
        next_cursor: null,
        has_more: false,
        types_included: ["exercise", "bundle", "workout", "program"],
        warnings: [],
      })
    );

    await discover();

    expect(mockedGet).toHaveBeenCalledWith("/discover", { params: undefined });
  });

  it("forwards filter params via the `params` option", async () => {
    mockedGet.mockResolvedValueOnce(
      mockAxiosResponse({
        data: [],
        next_cursor: null,
        has_more: false,
        types_included: ["exercise"],
        warnings: [],
      })
    );

    await discover({
      types: "exercise",
      search: "push",
      sort: "most_starred",
      exercise_muscles: "chest,biceps",
      cursor: "abc",
      per_page: 20,
    });

    expect(mockedGet).toHaveBeenCalledWith("/discover", {
      params: {
        types: "exercise",
        search: "push",
        sort: "most_starred",
        exercise_muscles: "chest,biceps",
        cursor: "abc",
        per_page: 20,
      },
    });
  });

  it("resolves the discriminated-union response unchanged", async () => {
    const body = {
      data: [
        {
          type: "exercise" as const,
          data: {
            id: 1,
            name: "Bench",
            description: null,
            creator: { id: 1, username: "alice" },
            visibility_type_id: 1,
            visibility: "public",
            is_forked: false,
            forked_origin_id: null,
            is_library: true,
            muscles: [],
            stars_count: 0,
            is_starred: false,
            created_at: "2026-04-01T00:00:00Z",
            updated_at: "2026-04-01T00:00:00Z",
          },
        },
      ],
      next_cursor: "opaque",
      has_more: true,
      types_included: ["exercise"],
      warnings: ["Some muscle names were not recognised"],
    };
    mockedGet.mockResolvedValueOnce(mockAxiosResponse(body));

    const res = await discover();
    expect(res.data).toEqual(body);
    expect(res.data.data[0].type).toBe("exercise");
    expect(res.data.warnings).toEqual(["Some muscle names were not recognised"]);
  });
});

describe("getFeed()", () => {
  it("calls GET /feed with forwarded pagination params", async () => {
    mockedGet.mockResolvedValueOnce(
      mockAxiosResponse({ data: [], next_cursor: null, has_more: false })
    );

    await getFeed({ cursor: "next-cursor", per_page: 40 });

    expect(mockedGet).toHaveBeenCalledWith("/feed", {
      params: { cursor: "next-cursor", per_page: 40 },
    });
  });
});
