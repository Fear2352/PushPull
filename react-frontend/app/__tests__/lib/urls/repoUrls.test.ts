import { describe, it, expect } from "vitest";
import {
  repoUrl,
  repoEditUrl,
  repoNewCommitUrl,
  statsDetailUrl,
} from "@/lib/urls/repoUrls";

describe("repoUrl", () => {
  it("builds an exercise detail URL", () => {
    expect(repoUrl("exercises", "alice", "push-up")).toBe(
      "/users/alice/exercises/push-up"
    );
  });

  it("builds a bundle detail URL using the short `bundles` segment", () => {
    expect(repoUrl("bundles", "alice", "push-pull-split")).toBe(
      "/users/alice/bundles/push-pull-split"
    );
  });

  it("builds a workout detail URL", () => {
    expect(repoUrl("workouts", "alice", "monday-push")).toBe(
      "/users/alice/workouts/monday-push"
    );
  });

  it("builds a program detail URL", () => {
    expect(repoUrl("programs", "alice", "ppl-6-day")).toBe(
      "/users/alice/programs/ppl-6-day"
    );
  });

  it("percent-encodes usernames with special characters", () => {
    // Usernames can legally contain characters that need escaping in a URL.
    expect(repoUrl("exercises", "ali ce", "push-up")).toBe(
      "/users/ali%20ce/exercises/push-up"
    );
  });

  it("percent-encodes slugs defensively even though backend slugs are safe", () => {
    // If a caller ever passes an unverified string (e.g. from a test
    // fixture), the helper should still emit a safe URL.
    expect(repoUrl("exercises", "alice", "push up")).toBe(
      "/users/alice/exercises/push%20up"
    );
  });

  it("percent-encodes path-separator attempts in slugs", () => {
    // Defense in depth: a slash in a slug would otherwise create a nested
    // route segment that the backend scoped binding couldn't match.
    expect(repoUrl("exercises", "alice", "foo/bar")).toBe(
      "/users/alice/exercises/foo%2Fbar"
    );
  });
});

describe("repoEditUrl", () => {
  it("appends /edit to the repo detail URL", () => {
    expect(repoEditUrl("bundles", "alice", "push-pull-split")).toBe(
      "/users/alice/bundles/push-pull-split/edit"
    );
  });

  it("percent-encodes username and slug the same way as repoUrl", () => {
    expect(repoEditUrl("workouts", "bob jones", "leg day")).toBe(
      "/users/bob%20jones/workouts/leg%20day/edit"
    );
  });
});

describe("repoNewCommitUrl", () => {
  it("appends /commits/new to a bundle URL", () => {
    expect(repoNewCommitUrl("bundles", "alice", "push-pull-split")).toBe(
      "/users/alice/bundles/push-pull-split/commits/new"
    );
  });

  it("appends /commits/new to a workout URL", () => {
    expect(repoNewCommitUrl("workouts", "alice", "monday-push")).toBe(
      "/users/alice/workouts/monday-push/commits/new"
    );
  });

  it("appends /commits/new to a program URL", () => {
    expect(repoNewCommitUrl("programs", "alice", "ppl-6-day")).toBe(
      "/users/alice/programs/ppl-6-day/commits/new"
    );
  });

  it("round-trips a composed URL through repoUrl for consistency", () => {
    // The helper should be a strict superset of repoUrl; the /commits/new
    // suffix is the only difference.
    const base = repoUrl("bundles", "alice", "push-pull-split");
    expect(repoNewCommitUrl("bundles", "alice", "push-pull-split")).toBe(
      `${base}/commits/new`
    );
  });
});

describe("statsDetailUrl", () => {
  it("builds a stats detail URL with username and slug", () => {
    expect(statsDetailUrl("alice", "bench-press")).toBe(
      "/stats/users/alice/exercises/bench-press"
    );
  });

  it("percent-encodes usernames with special characters", () => {
    expect(statsDetailUrl("ali ce", "bench-press")).toBe(
      "/stats/users/ali%20ce/exercises/bench-press"
    );
  });

  it("percent-encodes slugs defensively", () => {
    expect(statsDetailUrl("alice", "push up")).toBe(
      "/stats/users/alice/exercises/push%20up"
    );
  });
});
