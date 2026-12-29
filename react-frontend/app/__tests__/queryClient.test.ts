import { describe, it, expect } from "vitest";
import { AxiosError, AxiosHeaders, type InternalAxiosRequestConfig } from "axios";
import { ZodError } from "zod";

import {
  MAX_MUTATION_RETRIES,
  mutationRetry,
  mutationRetryDelay,
  SHAPE_ERROR_MESSAGE,
} from "@/lib/queryClient";
import { ApiShapeError, parseResponse } from "@/lib/api/apiConfig";
import { WorkoutSchema } from "@/lib/types/workoutSchema";
import { z } from "zod";

function axiosErrorWith(status?: number): AxiosError {
  const config = {
    headers: new AxiosHeaders(),
  } as InternalAxiosRequestConfig;

  return new AxiosError(
    "Request failed",
    status ? String(status) : undefined,
    config,
    {},
    status
      ? { status, statusText: "", headers: {}, config, data: {} }
      : undefined
  );
}

describe("mutationRetry", () => {
  it("retries network errors until the retry cap", () => {
    const err = axiosErrorWith(); // no response = network error
    expect(mutationRetry(0, err)).toBe(true);
    expect(mutationRetry(1, err)).toBe(true);
    expect(mutationRetry(MAX_MUTATION_RETRIES, err)).toBe(false);
  });

  it("retries 5xx until the cap", () => {
    const err = axiosErrorWith(503);
    expect(mutationRetry(0, err)).toBe(true);
    expect(mutationRetry(1, err)).toBe(true);
    expect(mutationRetry(2, err)).toBe(false);
  });

  it("retries 408 and 429", () => {
    expect(mutationRetry(0, axiosErrorWith(408))).toBe(true);
    expect(mutationRetry(0, axiosErrorWith(429))).toBe(true);
  });

  it("does NOT retry other 4xx statuses", () => {
    for (const status of [400, 401, 403, 404, 409, 422]) {
      expect(mutationRetry(0, axiosErrorWith(status))).toBe(false);
    }
  });

  it("gives up at the retry cap even for otherwise retryable errors", () => {
    const err = axiosErrorWith(500);
    expect(mutationRetry(MAX_MUTATION_RETRIES, err)).toBe(false);
    expect(mutationRetry(MAX_MUTATION_RETRIES + 1, err)).toBe(false);
  });

  it("does NOT retry on ApiShapeError (schema drift)", () => {
    const zodError = new ZodError([]);
    const err = new ApiShapeError("GET /test", zodError);
    expect(mutationRetry(0, err)).toBe(false);
    expect(mutationRetry(1, err)).toBe(false);
  });
});

describe("ApiShapeError via parseResponse", () => {
  it("parseResponse throws ApiShapeError on mismatch", () => {
    const schema = z.object({ id: z.number(), name: z.string() });
    expect(() =>
      parseResponse(schema, { id: "one", name: 42 }, "test endpoint")
    ).toThrow(ApiShapeError);
  });

  it("parseResponse returns parsed data on success", () => {
    const schema = z.object({ id: z.number() });
    const result = parseResponse(schema, { id: 42 }, "test");
    expect(result).toEqual({ id: 42 });
  });

  it("ApiShapeError carries endpoint and issues", () => {
    const schema = z.object({ blocks: z.array(z.number()) });
    try {
      parseResponse(schema, { blocks: ["not a number"] }, "GET /workouts/:id");
      throw new Error("expected throw");
    } catch (err) {
      expect(err).toBeInstanceOf(ApiShapeError);
      const e = err as ApiShapeError;
      expect(e.endpoint).toBe("GET /workouts/:id");
      expect(e.issues.length).toBeGreaterThan(0);
    }
  });

  it("SHAPE_ERROR_MESSAGE is a non-empty string", () => {
    expect(typeof SHAPE_ERROR_MESSAGE).toBe("string");
    expect(SHAPE_ERROR_MESSAGE.length).toBeGreaterThan(0);
  });

  it("drift on the workout-commit canary throws ApiShapeError", () => {
    // Regression canary: the old {id, name} block_type shape must NOT
    // parse as a Workout. If it does, H2 ships again.
    const bad = {
      id: 1,
      name: "x",
      slug: "x",
      description: null,
      creator: { id: 1, username: "a" },
      visibility_type_id: 1,
      visibility: "public",
      is_forked: false,
      forked_origin_id: null,
      is_library: true,
      stars_count: 0,
      created_at: "",
      updated_at: "",
      latest_commit: {
        id: 1,
        name: "",
        message: "",
        hash: "",
        parent_commit_id: null,
        merge_parent_commit_id: null,
        creator: { id: 1, username: "a" },
        blocks: [
          {
            uuid: "u",
            block_type_id: 1,
            // H2 shape: object instead of string
            block_type: { id: 1, name: "straight_set" },
            order_index: 0,
            sets: 3,
            rest_after_round_seconds: 60,
            exercises: [],
            children: [],
          },
        ],
        created_at: "",
      },
    };
    expect(() => parseResponse(WorkoutSchema, bad, "canary")).toThrow(
      ApiShapeError
    );
  });
});

describe("mutationRetryDelay", () => {
  it("follows exponential backoff starting at 1s", () => {
    expect(mutationRetryDelay(0)).toBe(1000);
    expect(mutationRetryDelay(1)).toBe(2000);
    expect(mutationRetryDelay(2)).toBe(4000);
    expect(mutationRetryDelay(3)).toBe(8000);
  });

  it("caps the delay at 10 seconds", () => {
    expect(mutationRetryDelay(4)).toBe(10000);
    expect(mutationRetryDelay(5)).toBe(10000);
    expect(mutationRetryDelay(10)).toBe(10000);
  });
});
