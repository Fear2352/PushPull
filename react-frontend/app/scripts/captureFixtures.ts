/**
 * Fixture capture script — hits every major frontend API call path against
 * a running dev stack seeded with `FixtureCaptureSeeder`, validates each
 * response through its Phase 8 zod schema, and writes the result to
 * `test/fixtures/<type>/<endpoint>.<scenario>.json`.
 *
 * Run via: `npx tsx scripts/captureFixtures.ts`
 * Or via: `make capture-fixtures` (which seeds + runs this script).
 *
 * Reaudit 1 Phase 9.
 */

import axios, { type AxiosInstance } from "axios";
import { ZodType } from "zod";
import * as fs from "node:fs";
import * as path from "node:path";

// ── Schemas ─────────────────────────────────────────────────────────────
import {
  MusclesResponseSchema,
  MuscleGroupsResponseSchema,
  CategoriesResponseSchema,
  BlockTypesResponseSchema,
  VisibilityTypesResponseSchema,
} from "../lib/types/lookupsSchema";
import {
  AuthUserResponseSchema,
  UserProfileResponseSchema,
  UserProfileSchema,
  FollowUserSchema,
} from "../lib/types/userSchema";
import {
  ExerciseShowResponseSchema,
  ExercisesListResponseSchema,
} from "../lib/types/exerciseSchema";
import {
  ExerciseBundleShowResponseSchema,
  ExerciseBundlesListResponseSchema,
  ExerciseBundleCommitShowResponseSchema,
  ExerciseBundleCommitsListResponseSchema,
} from "../lib/types/bundleSchema";
import {
  WorkoutShowResponseSchema,
  WorkoutsListResponseSchema,
  WorkoutCommitShowResponseSchema,
  WorkoutCommitsListResponseSchema,
} from "../lib/types/workoutSchema";
import {
  ProgramShowResponseSchema,
  ProgramsListResponseSchema,
  ProgramCommitShowResponseSchema,
  ProgramCommitsListResponseSchema,
} from "../lib/types/programSchema";
import { PaginatedLibraryResponseSchema } from "../lib/types/librarySchema";
import {
  UserActiveProgramShowResponseSchema,
  TodayWorkoutResponseSchema,
  ScheduleResponseSchema,
} from "../lib/types/activeProgramSchema";
import {
  WorkoutLogShowResponseSchema,
  WorkoutLogsListResponseSchema,
  CalendarResponseSchema,
} from "../lib/types/logSchema";
import {
  ExerciseStatsResponseSchema,
  ExerciseSummariesResponseSchema,
  MuscleVolumeResponseSchema,
} from "../lib/types/statsSchema";
import { PaginatedResponseSchema } from "../lib/types/sharedSchema";
import { UserActiveProgramSchema } from "../lib/types/activeProgramSchema";

// ── Config ──────────────────────────────────────────────────────────────

const BASE_URL =
  process.env.NEXT_PUBLIC_API_URL ?? "https://api.push-pull.dev";
const CSRF_URL = (() => {
  try {
    const u = new URL(BASE_URL);
    return `${u.origin}/sanctum/csrf-cookie`;
  } catch {
    return "https://api.push-pull.dev/sanctum/csrf-cookie";
  }
})();

const ALICE_EMAIL = "fixture_alice@pushpull.test";
const ALICE_PASSWORD = "fixture-password-alice";
const ALICE_USERNAME = "fixture_alice";
const BOB_USERNAME = "fixture_bob";

const FIXTURES_DIR = path.resolve(__dirname, "../test/fixtures");

// ── HTTP client ─────────────────────────────────────────────────────────

const cookies: Record<string, string> = {};

// Frontend origin that Sanctum is configured to trust (via
// SANCTUM_STATEFUL_DOMAINS). Required so the backend's
// `EnsureFrontendRequestsAreStateful` middleware attaches the session
// store to the request; without it the login route returns 500
// "Session store not set on request."
const FRONTEND_ORIGIN =
  process.env.NEXT_PUBLIC_FRONTEND_URL ?? "https://push-pull.dev";

function createClient(): AxiosInstance {
  const client = axios.create({
    baseURL: BASE_URL,
    headers: {
      Accept: "application/json",
      Origin: FRONTEND_ORIGIN,
      Referer: FRONTEND_ORIGIN + "/",
    },
    // Don't use withCredentials — we manage cookies manually for Node.
    withCredentials: false,
  });

  client.interceptors.request.use((config) => {
    const cookieHeader = Object.entries(cookies)
      .map(([k, v]) => `${k}=${v}`)
      .join("; ");
    if (cookieHeader) {
      config.headers.Cookie = cookieHeader;
    }
    // Attach XSRF token if we have one.
    if (cookies["XSRF-TOKEN"]) {
      config.headers["X-XSRF-TOKEN"] = decodeURIComponent(
        cookies["XSRF-TOKEN"]
      );
    }
    return config;
  });

  client.interceptors.response.use((response) => {
    const setCookies = response.headers["set-cookie"];
    if (setCookies) {
      for (const raw of setCookies) {
        const [pair] = raw.split(";");
        const [name, ...valueParts] = pair.split("=");
        cookies[name.trim()] = valueParts.join("=").trim();
      }
    }
    return response;
  });

  return client;
}

// ── Helpers ─────────────────────────────────────────────────────────────

function sortKeys(obj: unknown): unknown {
  if (Array.isArray(obj)) return obj.map(sortKeys);
  if (obj !== null && typeof obj === "object") {
    const sorted: Record<string, unknown> = {};
    for (const key of Object.keys(obj as Record<string, unknown>).sort()) {
      sorted[key] = sortKeys((obj as Record<string, unknown>)[key]);
    }
    return sorted;
  }
  return obj;
}

function writeFixture(subdir: string, filename: string, data: unknown): void {
  const dir = path.join(FIXTURES_DIR, subdir);
  fs.mkdirSync(dir, { recursive: true });
  const filepath = path.join(dir, filename);
  fs.writeFileSync(filepath, JSON.stringify(sortKeys(data), null, 2) + "\n");
  console.log(`  ✓ ${subdir}/${filename}`);
}

function validate<T>(schema: ZodType<T>, data: unknown, label: string): T {
  const result = schema.safeParse(data);
  if (!result.success) {
    console.error(`  ✗ SCHEMA VALIDATION FAILED: ${label}`);
    console.error(JSON.stringify(result.error.issues, null, 2));
    process.exit(1);
  }
  return result.data;
}

let capturedCount = 0;

// Dev nginx `limit_req zone=api` bursts at 30 req/s; firing ~40 captures
// back-to-back regularly trips the limit. A 100ms pause keeps the rate
// below the burst ceiling without noticeably lengthening the capture
// run (the total extra wait is ~4s). Phase 8 of the Reaudit Testing
// Infra plan removes this coupling entirely by env-splitting the
// nginx burst (dev=200, prod=30); once landed, we can drop the pause.
const CAPTURE_PAUSE_MS = 100;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function capture<T>(
  client: AxiosInstance,
  method: "get" | "post",
  url: string,
  schema: ZodType<T>,
  subdir: string,
  filename: string,
  data?: unknown
): Promise<T> {
  const res =
    method === "get"
      ? await client.get(url)
      : await client.post(url, data);
  const validated = validate(schema, res.data, `${method.toUpperCase()} ${url}`);
  writeFixture(subdir, filename, res.data);
  capturedCount++;
  await sleep(CAPTURE_PAUSE_MS);
  return validated;
}

// ── Main ────────────────────────────────────────────────────────────────

async function main() {
  console.log(`\nFixture capture — base URL: ${BASE_URL}\n`);

  const client = createClient();

  // 1. CSRF cookie
  console.log("Fetching CSRF cookie...");
  await axios.get(CSRF_URL, {
    headers: {
      Accept: "application/json",
      Origin: FRONTEND_ORIGIN,
      Referer: FRONTEND_ORIGIN + "/",
    },
  }).then((res) => {
    const setCookies = res.headers["set-cookie"];
    if (setCookies) {
      for (const raw of setCookies) {
        const [pair] = raw.split(";");
        const [name, ...valueParts] = pair.split("=");
        cookies[name.trim()] = valueParts.join("=").trim();
      }
    }
  });

  // 2. Login as fixture_alice
  console.log("Logging in as fixture_alice...");
  const loginRes = await client.post("/auth/login", {
    email: ALICE_EMAIL,
    password: ALICE_PASSWORD,
  });
  validate(AuthUserResponseSchema, loginRes.data, "POST /auth/login");
  console.log("  ✓ logged in\n");

  // 3. Capture fixtures
  console.log("Capturing fixtures...\n");

  // -- Auth --
  await capture(client, "get", "/auth/user", AuthUserResponseSchema, "auth", "user.json");

  // -- Lookups --
  await capture(client, "get", "/muscles", MusclesResponseSchema, "lookups", "muscles.json");
  await capture(client, "get", "/muscle-groups", MuscleGroupsResponseSchema, "lookups", "muscle-groups.json");
  await capture(client, "get", "/categories", CategoriesResponseSchema, "lookups", "categories.json");
  await capture(client, "get", "/block-types", BlockTypesResponseSchema, "lookups", "block-types.json");
  await capture(client, "get", "/visibility-types", VisibilityTypesResponseSchema, "lookups", "visibility-types.json");

  // -- User profile --
  await capture(client, "get", `/users/${ALICE_USERNAME}`, UserProfileResponseSchema, "users", "profile.alice.json");
  await capture(client, "get", `/users/${BOB_USERNAME}`, UserProfileResponseSchema, "users", "profile.bob.json");

  // -- User search (paginated `UserProfile` collection) --
  const PaginatedUserProfilesResponseSchema = PaginatedResponseSchema(UserProfileSchema);
  await capture(client, "get", "/users?search=fixture", PaginatedUserProfilesResponseSchema, "users", "search.json");

  // -- Follow listings (paginated `FollowUser` collection) --
  const PaginatedFollowUsersResponseSchema = PaginatedResponseSchema(FollowUserSchema);
  // Populated: bob follows alice, so alice has a follower and bob has a following row.
  await capture(client, "get", `/users/${ALICE_USERNAME}/followers`, PaginatedFollowUsersResponseSchema, "users", "followers.populated.json");
  await capture(client, "get", `/users/${BOB_USERNAME}/following`, PaginatedFollowUsersResponseSchema, "users", "following.populated.json");
  // Empty: alice follows nobody, bob has no followers.
  await capture(client, "get", `/users/${ALICE_USERNAME}/following`, PaginatedFollowUsersResponseSchema, "users", "following.empty.json");
  await capture(client, "get", `/users/${BOB_USERNAME}/followers`, PaginatedFollowUsersResponseSchema, "users", "followers.empty.json");

  // -- Unified library (replaces the 4 retired per-type own-index
  //    captures: /exercises, /exercise-bundles, /workouts, /programs.
  //    Library + filter rework Phase A, 2026-04-24.) --
  const libraryList = await capture(
    client,
    "get",
    "/library",
    PaginatedLibraryResponseSchema,
    "library",
    "index.own.json",
  );

  // -- Exercises --
  const firstExerciseItem = libraryList.data.find((i) => i.type === "exercise");
  const firstExercise =
    firstExerciseItem && firstExerciseItem.type === "exercise"
      ? firstExerciseItem.data
      : undefined;
  if (firstExercise) {
    await capture(client, "get", `/users/${ALICE_USERNAME}/exercises/${firstExercise.slug}`, ExerciseShowResponseSchema, "exercises", "show.public.json");
  }
  // Public user-scoped variant (`/users/:username/exercises`) still
  // uses the per-type envelope; unrelated to Phase A's own-index work.
  await capture(client, "get", `/users/${ALICE_USERNAME}/exercises`, ExercisesListResponseSchema, "exercises", "index.user-public.json");

  // -- Bundles --
  const firstBundleItem = libraryList.data.find((i) => i.type === "bundle");
  const firstBundle =
    firstBundleItem && firstBundleItem.type === "bundle"
      ? firstBundleItem.data
      : undefined;
  if (firstBundle) {
    await capture(client, "get", `/users/${ALICE_USERNAME}/exercise-bundles/${firstBundle.slug}`, ExerciseBundleShowResponseSchema, "bundles", "show.public.json");
    const bundleCommits = await capture(client, "get", `/users/${ALICE_USERNAME}/exercise-bundles/${firstBundle.slug}/commits`, ExerciseBundleCommitsListResponseSchema, "bundles", "commits.list.json");
    if (bundleCommits.data[0]) {
      await capture(client, "get", `/users/${ALICE_USERNAME}/exercise-bundles/${firstBundle.slug}/commits/${bundleCommits.data[0].id}`, ExerciseBundleCommitShowResponseSchema, "bundles", "commit.show.json");
    }
  }
  await capture(client, "get", `/users/${ALICE_USERNAME}/exercise-bundles`, ExerciseBundlesListResponseSchema, "bundles", "index.user-public.json");

  // -- Phase 3 (RT-02) comprehensive bundle: "Full Push Bundle" —
  //    3-commit tree with a merge commit (parent + merge_parent both
  //    populated). Captures:
  //    * commits list — pins the `latest_commit` resolution across
  //      divergent ancestry.
  //    * merge commit show — pins the `merge_parent_commit_id`
  //      non-null path that no prior fixture exercised.
  const fullBundleSlug = "full-push-bundle";
  const fullBundleCommits = await capture(
    client,
    "get",
    `/users/${ALICE_USERNAME}/exercise-bundles/${fullBundleSlug}/commits`,
    ExerciseBundleCommitsListResponseSchema,
    "bundles",
    "full-push-bundle.commits.list.json",
  );
  const mergeCommit = fullBundleCommits.data.find(
    (c) => c.merge_parent_commit_id !== null,
  );
  if (mergeCommit) {
    await capture(
      client,
      "get",
      `/users/${ALICE_USERNAME}/exercise-bundles/${fullBundleSlug}/commits/${mergeCommit.id}`,
      ExerciseBundleCommitShowResponseSchema,
      "bundles",
      "full-push-bundle.merge-commit.show.json",
    );
  }

  // -- Workouts --
  const firstWorkoutItem = libraryList.data.find((i) => i.type === "workout");
  const firstWorkout =
    firstWorkoutItem && firstWorkoutItem.type === "workout"
      ? firstWorkoutItem.data
      : undefined;
  if (firstWorkout) {
    await capture(client, "get", `/users/${ALICE_USERNAME}/workouts/${firstWorkout.slug}`, WorkoutShowResponseSchema, "workouts", "show.public.json");
    const woCommits = await capture(client, "get", `/users/${ALICE_USERNAME}/workouts/${firstWorkout.slug}/commits`, WorkoutCommitsListResponseSchema, "workouts", "commits.list.json");
    if (woCommits.data[0]) {
      await capture(client, "get", `/users/${ALICE_USERNAME}/workouts/${firstWorkout.slug}/commits/${woCommits.data[0].id}`, WorkoutCommitShowResponseSchema, "workouts", "commit.show.json");
    }
  }
  await capture(client, "get", `/users/${ALICE_USERNAME}/workouts`, WorkoutsListResponseSchema, "workouts", "index.user-public.json");

  // -- Phase 3 (RT-02) comprehensive workout: "Full Push (Nested)" —
  //    captures a tip commit whose block tree has depth ≥ 2 (a
  //    superset block with children). Pins the recursive `children[]`
  //    contract no prior fixture did.
  const fullPushSlug = "full-push-nested";
  const fullPushCommits = await capture(
    client,
    "get",
    `/users/${ALICE_USERNAME}/workouts/${fullPushSlug}/commits`,
    WorkoutCommitsListResponseSchema,
    "workouts",
    "full-push-nested.commits.list.json",
  );
  if (fullPushCommits.data[0]) {
    await capture(
      client,
      "get",
      `/users/${ALICE_USERNAME}/workouts/${fullPushSlug}/commits/${fullPushCommits.data[0].id}`,
      WorkoutCommitShowResponseSchema,
      "workouts",
      "full-push-nested.commit.show.json",
    );
  }

  // -- Programs --
  const firstProgramItem = libraryList.data.find((i) => i.type === "program");
  const firstProgram =
    firstProgramItem && firstProgramItem.type === "program"
      ? firstProgramItem.data
      : undefined;
  if (firstProgram) {
    await capture(client, "get", `/users/${ALICE_USERNAME}/programs/${firstProgram.slug}`, ProgramShowResponseSchema, "programs", "show.public.json");
    const progCommits = await capture(client, "get", `/users/${ALICE_USERNAME}/programs/${firstProgram.slug}/commits`, ProgramCommitsListResponseSchema, "programs", "commits.list.json");
    if (progCommits.data[0]) {
      await capture(client, "get", `/users/${ALICE_USERNAME}/programs/${firstProgram.slug}/commits/${progCommits.data[0].id}`, ProgramCommitShowResponseSchema, "programs", "commit.show.json");
    }
  }
  await capture(client, "get", `/users/${ALICE_USERNAME}/programs`, ProgramsListResponseSchema, "programs", "index.user-public.json");

  // -- Phase 3 (RT-02) comprehensive program: "Full Split Program" —
  //    7-day commit with 2 rest days + 5 workout days spanning both
  //    simple + nested workout commits. Pins multi-day cross-commit
  //    resolution no prior fixture exercised.
  const fullSplitSlug = "full-split-program";
  const fullSplitCommits = await capture(
    client,
    "get",
    `/users/${ALICE_USERNAME}/programs/${fullSplitSlug}/commits`,
    ProgramCommitsListResponseSchema,
    "programs",
    "full-split.commits.list.json",
  );
  if (fullSplitCommits.data[0]) {
    await capture(
      client,
      "get",
      `/users/${ALICE_USERNAME}/programs/${fullSplitSlug}/commits/${fullSplitCommits.data[0].id}`,
      ProgramCommitShowResponseSchema,
      "programs",
      "full-split.commit.show.json",
    );
  }

  // -- Active Programs --
  const ActiveProgramsListSchema = PaginatedResponseSchema(UserActiveProgramSchema);
  const apList = await capture(client, "get", "/active-programs", ActiveProgramsListSchema, "active-programs", "index.json");
  const firstAp = apList.data[0];
  if (firstAp) {
    await capture(client, "get", `/active-programs/${firstAp.id}`, UserActiveProgramShowResponseSchema, "active-programs", "show.json");
    await capture(client, "get", `/active-programs/${firstAp.id}/today?date=2026-04-10`, TodayWorkoutResponseSchema, "active-programs", "today.with-workout.json");
    await capture(client, "get", `/active-programs/${firstAp.id}/schedule?from=2026-04-01&to=2026-04-30`, ScheduleResponseSchema, "active-programs", "schedule.json");
  }

  // -- Workout Logs --
  const logsList = await capture(client, "get", "/workout-logs", WorkoutLogsListResponseSchema, "logs", "index.json");
  const firstLog = logsList.data[0];
  if (firstLog) {
    await capture(client, "get", `/workout-logs/${firstLog.id}`, WorkoutLogShowResponseSchema, "logs", "show.json");
  }
  await capture(client, "get", "/workout-logs/calendar?from=2026-04-01&to=2026-04-30", CalendarResponseSchema, "logs", "calendar.json");

  // -- Stats --
  if (firstExercise) {
    await capture(client, "get", `/users/${ALICE_USERNAME}/exercises/${firstExercise.slug}/stats?from=2026-01-01&to=2026-12-31`, ExerciseStatsResponseSchema, "stats", "exercise-stats.json");
  }
  await capture(client, "get", "/stats/exercises?from=2026-01-01&to=2026-12-31", ExerciseSummariesResponseSchema, "stats", "exercise-summaries.json");
  await capture(client, "get", "/stats/muscle-volume?from=2026-01-01&to=2026-12-31", MuscleVolumeResponseSchema, "stats", "muscle-volume.json");

  // -- Discover (bespoke envelope: {data, next_cursor, has_more,
  //    types_included, warnings}). Three variants:
  //    * default: no filter → populated mixed feed
  //    * search: a search token that matches some assets
  //    * empty: a search token guaranteed to match nothing
  const { DiscoverResponseSchema } = await import("../lib/types/discoverSchema");
  await capture(client, "get", "/discover?limit=20", DiscoverResponseSchema, "discover", "default.json");
  await capture(client, "get", "/discover?limit=20&search=bench", DiscoverResponseSchema, "discover", "search.json");
  await capture(client, "get", "/discover?limit=20&search=zzz_no_match_zzz", DiscoverResponseSchema, "discover", "empty.json");

  // -- Activity Feed --
  // Bespoke `{data, next_cursor, has_more}` envelope. Bob follows Alice
  // in the fixture seeder so Bob's feed contains Alice's public library
  // assets (populated variant). Alice follows nobody → empty variant.
  const { FeedResponseSchema } = await import("../lib/types/feedSchema");
  await capture(client, "get", "/feed?per_page=10", FeedResponseSchema, "feed", "empty.json");
  // Re-auth as Bob for the populated case.
  const bobCookies = { ...cookies };
  for (const key of Object.keys(cookies)) delete cookies[key];
  const bobCsrfRes = await axios.get(CSRF_URL, {
    headers: { Accept: "application/json", Origin: FRONTEND_ORIGIN, Referer: FRONTEND_ORIGIN + "/" },
  });
  const bobSetCookies = bobCsrfRes.headers["set-cookie"];
  if (bobSetCookies) {
    for (const raw of bobSetCookies) {
      const [pair] = raw.split(";");
      const [name, ...valueParts] = pair.split("=");
      cookies[name.trim()] = valueParts.join("=").trim();
    }
  }
  await client.post("/auth/login", { email: "fixture_bob@pushpull.test", password: "fixture-password-bob" });
  await capture(client, "get", "/feed?per_page=10", FeedResponseSchema, "feed", "populated.json");
  // Restore Alice's session for any downstream captures.
  for (const key of Object.keys(cookies)) delete cookies[key];
  Object.assign(cookies, bobCookies);

  // /discover, /starred intentionally excluded here — /discover has
  // its own bespoke envelope pinned in ApiEnvelopeContractTest (RT-14
  // Phase 2.3); /starred reads `.meta.total` directly and is not in
  // the shape-canary scope.

  // Summary
  console.log(`\n✓ ${capturedCount} fixtures captured to ${FIXTURES_DIR}\n`);
}

main().catch((err) => {
  console.error("\nFATAL:", err.message);
  if (axios.isAxiosError(err)) {
    console.error("  Status:", err.response?.status);
    console.error("  Data:", JSON.stringify(err.response?.data, null, 2));
  }
  process.exit(1);
});
