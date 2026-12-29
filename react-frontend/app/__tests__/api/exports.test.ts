import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

vi.mock("@/lib/api/apiConfig", async () => {
  const actual = await vi.importActual<typeof import("@/lib/api/apiConfig")>(
    "@/lib/api/apiConfig"
  );
  return {
    ...actual,
    default: { get: vi.fn() },
  };
});

import {
  buildExportFilename,
  downloadExport,
  downloadExerciseExport,
  downloadBundleExport,
  downloadWorkoutExport,
  downloadProgramExport,
  downloadLogExport,
} from "@/lib/api/exports";
import apiClient from "@/lib/api/apiConfig";

const mockedGet = apiClient.get as unknown as ReturnType<typeof vi.fn>;

describe("buildExportFilename", () => {
  it("formats the kind, identifier, and .json extension", () => {
    expect(buildExportFilename("exercise", 42)).toBe("exercise-42.json");
    expect(buildExportFilename("workout", 7)).toBe("workout-7.json");
  });

  it("appends a 7-char commit hash slug when provided", () => {
    expect(buildExportFilename("bundle", 5, "abcdef1234567890")).toBe(
      "bundle-5-abcdef1.json"
    );
  });

  it("strips unsafe characters from the identifier", () => {
    expect(buildExportFilename("program", "1/2 3", null)).toBe(
      "program-1_2_3.json"
    );
  });

  it("strips unsafe characters from the commit hash before slicing", () => {
    expect(
      buildExportFilename("workout", 9, "abc-d!e@f1234567890")
    ).toBe("workout-9-abcdef1.json");
  });
});

describe("downloadExport", () => {
  let createObjectURLSpy: ReturnType<typeof vi.spyOn>;
  let revokeObjectURLSpy: ReturnType<typeof vi.spyOn>;
  let createElementSpy: ReturnType<typeof vi.spyOn>;
  let appendSpy: ReturnType<typeof vi.spyOn>;
  let removeSpy: ReturnType<typeof vi.spyOn>;
  let clickSpy: ReturnType<typeof vi.fn>;
  let appendedAnchor: HTMLAnchorElement | null;

  beforeEach(() => {
    mockedGet.mockReset();
    appendedAnchor = null;
    clickSpy = vi.fn();

    // happy-dom doesn't define URL.createObjectURL by default — provide a
    // stub before spying so spyOn finds the property to wrap.
    if (typeof URL.createObjectURL !== "function") {
      Object.defineProperty(URL, "createObjectURL", {
        configurable: true,
        writable: true,
        value: () => "",
      });
    }
    if (typeof URL.revokeObjectURL !== "function") {
      Object.defineProperty(URL, "revokeObjectURL", {
        configurable: true,
        writable: true,
        value: () => undefined,
      });
    }
    createObjectURLSpy = vi
      .spyOn(URL, "createObjectURL")
      .mockReturnValue("blob:mock-url");
    revokeObjectURLSpy = vi
      .spyOn(URL, "revokeObjectURL")
      .mockImplementation(() => undefined);

    const realCreate = document.createElement.bind(document);
    createElementSpy = vi
      .spyOn(document, "createElement")
      .mockImplementation((tag: string) => {
        const el = realCreate(tag) as HTMLAnchorElement;
        if (tag === "a") {
          // Replace click with our spy so we can assert it was invoked.
          (el as unknown as { click: typeof clickSpy }).click = clickSpy;
          appendedAnchor = el;
        }
        return el;
      });
    appendSpy = vi.spyOn(document.body, "appendChild");
    removeSpy = vi.spyOn(document.body, "removeChild");
  });

  afterEach(() => {
    createObjectURLSpy.mockRestore();
    revokeObjectURLSpy.mockRestore();
    createElementSpy.mockRestore();
    appendSpy.mockRestore();
    removeSpy.mockRestore();
  });

  it("requests the URL with responseType blob", async () => {
    mockedGet.mockResolvedValue({ data: new Blob(["{}"], { type: "application/json" }) });
    await downloadExport("/exercises/1/export", "exercise-1.json");
    expect(mockedGet).toHaveBeenCalledWith("/exercises/1/export", {
      responseType: "blob",
      params: undefined,
    });
  });

  it("forwards params to the API call when provided", async () => {
    mockedGet.mockResolvedValue({ data: new Blob() });
    await downloadExport("/workouts/3/export", "workout-3-abc.json", {
      commit_id: 99,
    });
    expect(mockedGet).toHaveBeenCalledWith("/workouts/3/export", {
      responseType: "blob",
      params: { commit_id: 99 },
    });
  });

  it("creates an object URL, clicks the anchor, and revokes the URL", async () => {
    mockedGet.mockResolvedValue({ data: new Blob(["{}"]) });
    await downloadExport("/exercises/1/export", "exercise-1.json");
    expect(createObjectURLSpy).toHaveBeenCalledTimes(1);
    expect(clickSpy).toHaveBeenCalledTimes(1);
    expect(appendSpy).toHaveBeenCalledTimes(1);
    expect(removeSpy).toHaveBeenCalledTimes(1);
    expect(revokeObjectURLSpy).toHaveBeenCalledWith("blob:mock-url");
    expect(appendedAnchor?.getAttribute("download")).toBe("exercise-1.json");
    expect(appendedAnchor?.getAttribute("href")).toBe("blob:mock-url");
  });

  it("propagates errors so callers can toast", async () => {
    mockedGet.mockRejectedValue(new Error("nope"));
    await expect(
      downloadExport("/exercises/1/export", "exercise-1.json")
    ).rejects.toThrow("nope");
    expect(clickSpy).not.toHaveBeenCalled();
    expect(createObjectURLSpy).not.toHaveBeenCalled();
  });
});

describe("per-asset helpers", () => {
  beforeEach(() => {
    mockedGet.mockReset();
    mockedGet.mockResolvedValue({ data: new Blob() });
    if (typeof URL.createObjectURL !== "function") {
      Object.defineProperty(URL, "createObjectURL", {
        configurable: true,
        writable: true,
        value: () => "blob:mock",
      });
    } else {
      vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:mock");
    }
    if (typeof URL.revokeObjectURL !== "function") {
      Object.defineProperty(URL, "revokeObjectURL", {
        configurable: true,
        writable: true,
        value: () => undefined,
      });
    } else {
      vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => undefined);
    }
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("downloadExerciseExport hits /users/{user}/exercises/{slug}/export", async () => {
    await downloadExerciseExport("alice", "push-up");
    expect(mockedGet).toHaveBeenCalledWith(
      "/users/alice/exercises/push-up/export",
      expect.objectContaining({ responseType: "blob", params: undefined })
    );
  });

  it("downloadBundleExport forwards commit_id when provided", async () => {
    await downloadBundleExport("alice", "pull-bundle", 12, "abcdef1234567");
    expect(mockedGet).toHaveBeenCalledWith(
      "/users/alice/exercise-bundles/pull-bundle/export",
      expect.objectContaining({
        responseType: "blob",
        params: { commit_id: 12 },
      })
    );
  });

  it("downloadWorkoutExport omits commit_id when not provided", async () => {
    await downloadWorkoutExport("bob", "leg-day");
    expect(mockedGet).toHaveBeenCalledWith(
      "/users/bob/workouts/leg-day/export",
      expect.objectContaining({ responseType: "blob", params: undefined })
    );
  });

  it("downloadProgramExport forwards commit_id when provided", async () => {
    await downloadProgramExport("alice", "ppl-6w", 22);
    expect(mockedGet).toHaveBeenCalledWith(
      "/users/alice/programs/ppl-6w/export",
      expect.objectContaining({
        responseType: "blob",
        params: { commit_id: 22 },
      })
    );
  });

  it("downloadLogExport forwards from/to query params", async () => {
    await downloadLogExport({ from: "2026-01-01", to: "2026-04-01" });
    expect(mockedGet).toHaveBeenCalledWith(
      "/workout-logs/export",
      expect.objectContaining({
        responseType: "blob",
        params: { from: "2026-01-01", to: "2026-04-01" },
      })
    );
  });
});
