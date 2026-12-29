import { describe, it, expect, vi, beforeEach } from "vitest";
import { AxiosError, AxiosHeaders, type InternalAxiosRequestConfig } from "axios";

import {
  extractErrorMessage,
  idempotentPost,
  isRetryableError,
  newIdempotencyKey,
} from "@/lib/api/apiConfig";
import apiClient from "@/lib/api/apiConfig";

/**
 * Build a minimal AxiosError for tests. Only the fields exercised by the
 * helpers are populated — this keeps tests readable without dragging in
 * the full axios runtime.
 */
function makeAxiosError(params: {
  status?: number;
  data?: unknown;
  message?: string;
}): AxiosError {
  const config = {
    headers: new AxiosHeaders(),
  } as InternalAxiosRequestConfig;

  const err = new AxiosError(
    params.message ?? "Request failed",
    params.status ? String(params.status) : undefined,
    config,
    {},
    params.status
      ? {
          status: params.status,
          statusText: "",
          headers: {},
          config,
          data: params.data,
        }
      : undefined
  );
  return err;
}

describe("extractErrorMessage", () => {
  it("returns the first validation error when 422", () => {
    const err = makeAxiosError({
      status: 422,
      data: {
        message: "The given data was invalid.",
        errors: {
          email: ["The email has already been taken.", "Other"],
          password: ["Too short"],
        },
      },
    });
    expect(extractErrorMessage(err)).toBe("The email has already been taken.");
  });

  it("returns the API message when present and no validation errors", () => {
    const err = makeAxiosError({
      status: 404,
      data: { message: "Exercise not found." },
    });
    expect(extractErrorMessage(err)).toBe("Exercise not found.");
  });

  it("returns a network-error message when there is no response", () => {
    const err = makeAxiosError({ message: "Network Error" });
    expect(extractErrorMessage(err)).toMatch(/network/i);
  });

  it("returns a generic fallback for plain Error without message", () => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    expect(extractErrorMessage({} as any)).toMatch(/went wrong/i);
  });

  it("returns the Error.message for plain Errors", () => {
    expect(extractErrorMessage(new Error("boom"))).toBe("boom");
  });
});

describe("isRetryableError", () => {
  it("retries on network errors (no response)", () => {
    expect(isRetryableError(makeAxiosError({ message: "Network Error" }))).toBe(
      true
    );
  });

  it("retries on 5xx", () => {
    expect(isRetryableError(makeAxiosError({ status: 500 }))).toBe(true);
    expect(isRetryableError(makeAxiosError({ status: 502 }))).toBe(true);
    expect(isRetryableError(makeAxiosError({ status: 599 }))).toBe(true);
  });

  it("retries on 408 Request Timeout", () => {
    expect(isRetryableError(makeAxiosError({ status: 408 }))).toBe(true);
  });

  it("retries on 429 Rate Limited", () => {
    expect(isRetryableError(makeAxiosError({ status: 429 }))).toBe(true);
  });

  it("does NOT retry on other 4xx", () => {
    for (const status of [400, 401, 403, 404, 409, 422]) {
      expect(isRetryableError(makeAxiosError({ status }))).toBe(false);
    }
  });

  it("does NOT retry on non-axios errors", () => {
    expect(isRetryableError(new Error("boom"))).toBe(false);
    expect(isRetryableError("string")).toBe(false);
    expect(isRetryableError(null)).toBe(false);
  });
});

describe("newIdempotencyKey", () => {
  it("returns a non-empty string", () => {
    const key = newIdempotencyKey();
    expect(typeof key).toBe("string");
    expect(key.length).toBeGreaterThan(0);
  });

  it("returns unique values across calls", () => {
    const keys = new Set(Array.from({ length: 32 }, () => newIdempotencyKey()));
    expect(keys.size).toBe(32);
  });

  it("produces 36-char UUIDs when crypto.randomUUID is available", () => {
    // Node 20+ exposes crypto.randomUUID globally. Only assert the format
    // when the runtime has it — the fallback branch is covered by unit
    // semantics above.
    if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
      const key = newIdempotencyKey();
      expect(key).toMatch(
        /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
      );
    }
  });
});

describe("idempotentPost", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it("attaches the Idempotency-Key header when a key is provided", async () => {
    const spy = vi.spyOn(apiClient, "post").mockResolvedValue({ data: {} });
    await idempotentPost("/exercises", { name: "Squat" }, "abc-123");

    expect(spy).toHaveBeenCalledTimes(1);
    expect(spy).toHaveBeenCalledWith(
      "/exercises",
      { name: "Squat" },
      { headers: { "Idempotency-Key": "abc-123" } }
    );
  });

  it("omits the Idempotency-Key header when no key is provided", async () => {
    const spy = vi.spyOn(apiClient, "post").mockResolvedValue({ data: {} });
    await idempotentPost("/exercises", { name: "Squat" });

    expect(spy).toHaveBeenCalledTimes(1);
    expect(spy).toHaveBeenCalledWith(
      "/exercises",
      { name: "Squat" },
      { headers: undefined }
    );
  });

  it("forwards undefined data (for fork-style posts without a body)", async () => {
    const spy = vi.spyOn(apiClient, "post").mockResolvedValue({ data: {} });
    await idempotentPost("/exercises/1/fork", undefined, "key-1");

    expect(spy).toHaveBeenCalledWith(
      "/exercises/1/fork",
      undefined,
      { headers: { "Idempotency-Key": "key-1" } }
    );
  });

  it("does NOT mutate the key on retry — same call sends the same key", async () => {
    // Simulates React Query retrying the mutationFn with the same variables.
    // A stable key is the whole point of the helper — regression guard.
    const spy = vi.spyOn(apiClient, "post").mockResolvedValue({ data: {} });
    const key = "stable-key-42";
    await idempotentPost("/workouts", { name: "A" }, key);
    await idempotentPost("/workouts", { name: "A" }, key);

    expect(spy).toHaveBeenCalledTimes(2);
    expect(spy.mock.calls[0][2]).toEqual({
      headers: { "Idempotency-Key": "stable-key-42" },
    });
    expect(spy.mock.calls[1][2]).toEqual({
      headers: { "Idempotency-Key": "stable-key-42" },
    });
  });
});
