import { describe, it, expect } from "vitest";
import { z } from "zod";
import {
  AuthUserResponseSchema,
  UserProfileResponseSchema,
  UserProfileSchema,
  FollowUserSchema,
} from "@/lib/types/userSchema";
import { PaginatedResponseSchema } from "@/lib/types/sharedSchema";
import authUserFixture from "@/test/fixtures/auth/user.json";
import aliceProfileFixture from "@/test/fixtures/users/profile.alice.json";
import bobProfileFixture from "@/test/fixtures/users/profile.bob.json";
import userSearchFixture from "@/test/fixtures/users/search.json";
import followersPopulatedFixture from "@/test/fixtures/users/followers.populated.json";
import followersEmptyFixture from "@/test/fixtures/users/followers.empty.json";
import followingPopulatedFixture from "@/test/fixtures/users/following.populated.json";
import followingEmptyFixture from "@/test/fixtures/users/following.empty.json";

/**
 * Phase A Phase 7 — fixture-parse canaries for user-facing endpoints.
 *
 * Covers: auth self, public profile (authed viewer + non-self),
 * user-search paginated list, followers/following paginated lists
 * (populated + empty — the empty-payload case was the exact drift
 * that took down `/active-programs` on 2026-04-17).
 */
function parse<S extends z.ZodTypeAny>(schema: S, data: unknown, label: string): z.infer<S> {
  const result = schema.safeParse(data);
  if (!result.success) {
    throw new Error(
      `Fixture failed schema validation (${label}):\n` +
        JSON.stringify(result.error.issues, null, 2)
    );
  }
  return result.data;
}

describe("userSchema — captured fixture canaries", () => {
  it("AuthUserResponseSchema parses /auth/user", () => {
    const parsed = parse(AuthUserResponseSchema, authUserFixture, "/auth/user");
    expect(parsed.data.email).toBeDefined();
    expect(typeof parsed.data.email_verified_at === "string" || parsed.data.email_verified_at === null).toBe(true);
  });

  it("UserProfileResponseSchema parses /users/:username (alice)", () => {
    const parsed = parse(
      UserProfileResponseSchema,
      aliceProfileFixture,
      "/users/fixture_alice"
    );
    expect(typeof parsed.data.follower_count).toBe("number");
    expect(typeof parsed.data.exercise_count).toBe("number");
  });

  it("UserProfileResponseSchema parses /users/:username (bob)", () => {
    const parsed = parse(
      UserProfileResponseSchema,
      bobProfileFixture,
      "/users/fixture_bob"
    );
    expect(parsed.data.username).toBe("fixture_bob");
  });

  it("PaginatedResponseSchema(UserProfileSchema) parses /users?search=", () => {
    const Schema = PaginatedResponseSchema(UserProfileSchema);
    const parsed = parse(Schema, userSearchFixture, "/users?search=");
    expect(Array.isArray(parsed.data)).toBe(true);
    // Paginated transform: meta fields flatten to the root.
    expect(typeof parsed.current_page).toBe("number");
    expect(typeof parsed.last_page).toBe("number");
    expect(typeof parsed.per_page).toBe("number");
    expect(typeof parsed.total).toBe("number");
    // The transform strips `meta` from the output shape.
    expect((parsed as unknown as { meta?: unknown }).meta).toBeUndefined();
  });

  it("PaginatedResponseSchema(FollowUserSchema) parses populated followers", () => {
    const Schema = PaginatedResponseSchema(FollowUserSchema);
    const parsed = parse(
      Schema,
      followersPopulatedFixture,
      "/users/fixture_alice/followers (populated)"
    );
    expect(parsed.data.length).toBeGreaterThan(0);
    expect(typeof parsed.data[0].username).toBe("string");
    // FollowUser is the lighter shape — no email, no bio.
    expect((parsed.data[0] as unknown as { email?: unknown }).email).toBeUndefined();
    expect((parsed.data[0] as unknown as { bio?: unknown }).bio).toBeUndefined();
  });

  it("PaginatedResponseSchema(FollowUserSchema) parses empty followers", () => {
    const Schema = PaginatedResponseSchema(FollowUserSchema);
    const parsed = parse(
      Schema,
      followersEmptyFixture,
      "/users/fixture_bob/followers (empty)"
    );
    expect(parsed.data).toEqual([]);
    expect(parsed.total).toBe(0);
    expect(parsed.last_page).toBeGreaterThanOrEqual(1);
  });

  it("PaginatedResponseSchema(FollowUserSchema) parses populated following", () => {
    const Schema = PaginatedResponseSchema(FollowUserSchema);
    const parsed = parse(
      Schema,
      followingPopulatedFixture,
      "/users/fixture_bob/following (populated)"
    );
    expect(parsed.data.length).toBeGreaterThan(0);
  });

  it("PaginatedResponseSchema(FollowUserSchema) parses empty following", () => {
    const Schema = PaginatedResponseSchema(FollowUserSchema);
    const parsed = parse(
      Schema,
      followingEmptyFixture,
      "/users/fixture_alice/following (empty)"
    );
    expect(parsed.data).toEqual([]);
    expect(parsed.total).toBe(0);
  });
});
