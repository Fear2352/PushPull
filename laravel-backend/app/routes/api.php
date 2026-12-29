<?php

use App\Http\Controllers\ActiveProgramController;
use App\Http\Controllers\Auth\ChangePasswordController;
use App\Http\Controllers\Auth\DeleteAccountController;
use App\Http\Controllers\Auth\EmailOtpController;
use App\Http\Controllers\Auth\ForgotPasswordController;
use App\Http\Controllers\Auth\Login2faVerifyController;
use App\Http\Controllers\Auth\LoginController;
use App\Http\Controllers\Auth\LoginOtpResendController;
use App\Http\Controllers\Auth\LoginOtpVerifyController;
use App\Http\Controllers\Auth\LogoutController;
use App\Http\Controllers\Auth\LogoutOtherDevicesController;
use App\Http\Controllers\Auth\RegisterController;
use App\Http\Controllers\Auth\ResetPasswordController;
use App\Http\Controllers\Auth\TwoFactorController;
use App\Http\Controllers\Auth\UpdateProfileController;
use App\Http\Controllers\Auth\VerificationController;
use App\Http\Controllers\ExerciseBundleCommitController;
use App\Http\Controllers\ExerciseBundleController;
use App\Http\Controllers\ExerciseController;
use App\Http\Controllers\ExerciseMuscleController;
use App\Http\Controllers\FeedController;
use App\Http\Controllers\FollowController;
use App\Http\Controllers\LookupController;
use App\Http\Controllers\ProgramCommitController;
use App\Http\Controllers\ProgramController;
use App\Http\Controllers\DiscoverController;
use App\Http\Controllers\ExportController;
use App\Http\Controllers\StarController;
use App\Http\Controllers\StatsController;
use App\Http\Controllers\UserController;
use App\Http\Controllers\UserLibraryController;
use App\Http\Controllers\UserProfileLibraryController;
use App\Http\Controllers\WorkoutCommitController;
use App\Http\Controllers\WorkoutController;
use App\Http\Controllers\WorkoutExerciseLogController;
use App\Http\Controllers\WorkoutLogController;
use App\Http\Resources\UserResource;
use App\Services\Slug\SlugRedirectService;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Route;

/*
|--------------------------------------------------------------------------
| Repo slug routing helper — repo_slug_history 301 redirect closure.
|--------------------------------------------------------------------------
|
| Every repo-scoped route (exercise/bundle/workout/program detail +
| action) uses `{user:username}/{type:slug}` with `->scopeBindings()`
| so the child repo is scoped to the parent user. When the slug lookup
| fails, Laravel invokes the route's `->missing()` handler — we delegate
| to `SlugRedirectService` which checks the `repo_slug_history` table
| and either 301-redirects to the repo's current slug (preserving the
| sub-path + query string) or aborts with 404.
|
| The closure factory builds one `missing` handler per repo type. Call
| sites read: `->missing($slugRedirect('exercise'))`.
*/
$slugRedirect = static function (string $repoType): \Closure {
    return static function (Request $request) use ($repoType) {
        return app(SlugRedirectService::class)->redirect($request, $repoType);
    };
};

// Auth — public (no login required). `progressive:auth` caps these at 5/min
// per IP (via RateLimitTier::LIMITS['auth']) as an in-app companion to the
// nginx `auth` zone. Unlike the stock `throttle:auth` middleware, this emits
// the custom X-RateLimit-Tier header that the frontend rate-limit store reads
// to light up the banner/modal — so login-induced 429s propagate to the
// global tier UI alongside api_read/api_write 429s. See Phase 2.1 of
// `documentation/reaudits/reaudit_features_01_09_implementation_plan.md`.
Route::post('/auth/register', RegisterController::class)->middleware('progressive:auth');
Route::post('/auth/login', LoginController::class)->middleware('progressive:auth');
// Login OTP verification — second leg of the email-OTP flow. The
// frontend reaches this only after `/auth/login` returned
// `{ next: 'email_otp_required' }`. Same `progressive:auth` tier as
// login + register; same anti-enumeration 422 surface as the password
// gate. Two-Factor Auth Phase B (2026-04-25).
Route::post('/auth/login/otp-verify', LoginOtpVerifyController::class)->middleware('progressive:auth');
// Login OTP resend — public, throttle 1/min on top of progressive:auth.
// Always returns 204 regardless of the email's existence (anti-
// enumeration); internally re-issues only when the user exists +
// email_otp_enabled + email_verified_at.
Route::post('/auth/login/otp-resend', LoginOtpResendController::class)
    ->middleware(['progressive:auth', 'throttle:1,1']);

// Login TOTP verification — final leg of the TOTP login flow. The
// frontend reaches this only after `/auth/login` returned
// `{ next: 'totp_required' }`. Same `progressive:auth` tier as the
// other login endpoints; same anti-enumeration 422 surface. Accepts
// either a 6-digit TOTP code or a 10-character recovery code on the
// same `code` field. Two-Factor Auth Phase C (2026-04-25).
Route::post('/auth/login/2fa-verify', Login2faVerifyController::class)
    ->middleware('progressive:auth');

// Auth — password reset (public, no login required). Shares the
// `progressive:auth` tier with login/register so credential-stuffing +
// token-guessing attacks can't run unbounded. Anti-enumeration on both
// endpoints: /forgot-password returns 204 regardless of email existence,
// /reset-password collapses unknown-email / bad-token / expired-token
// into the same 422 field surface.
Route::post('/auth/forgot-password', ForgotPasswordController::class)->middleware('progressive:auth');
Route::post('/auth/reset-password', ResetPasswordController::class)->middleware('progressive:auth');

// Auth — email verification (signed URL, no login required).
Route::post('/auth/email/verify/{id}/{hash}', [VerificationController::class, 'verify'])
    ->middleware('signed')
    ->name('verification.verify');

// ──────────────────────────────────────────────────────────────────────────────
// Authenticated, NOT verified-gated. Anything a logged-in user can do or read
// regardless of email-verification state lives here:
//   • own session helpers (whoami / logout / resend verify)
//   • account deletion + data export (so an unverified user who changed their
//     mind can still leave cleanly)
//   • read-only browsing of the platform — lookups, user index/profile, the
//     unified library feed for any profile, follower lists, every repo-detail
//     GET (incl. commits + diff + per-asset export), and the discover hub.
// All write paths and most engagement actions sit one block lower under
// auth:sanctum + verified.
//
// Auth-wall unification (2026-04-28): the read-only browsing routes used to
// live as plain top-level Route::get(...) calls outside any group, which let
// anonymous traffic call them directly. The frontend already gates the entire
// (app) route group behind <RequireAuth>, so no anonymous user could reach
// these endpoints through the UI — but a direct curl could. Folding them in
// here closes that gap and gives the API a single, coherent auth surface.
// ──────────────────────────────────────────────────────────────────────────────
Route::middleware('auth:sanctum')->group(function () use ($slugRedirect) {
    Route::get('/auth/user', fn (Request $request) => new UserResource($request->user()));
    Route::post('/auth/logout', LogoutController::class);
    Route::post('/auth/email/resend', [VerificationController::class, 'resend'])
        ->middleware('throttle:3,60');

    // Account deletion — auth-required (NOT verified-required: an unverified
    // user who registered then changed their mind must be able to remove
    // their data without first jumping through the verify hoop). Two-step:
    // request issues a 30-min email token; confirm fires the cascade.
    // Anti-enumeration is implicit — both endpoints require an authenticated
    // session.
    Route::post('/user/me/delete-request', [DeleteAccountController::class, 'request']);
    Route::post('/user/me/delete-confirm', [DeleteAccountController::class, 'confirm']);

    // Profile bundle export (`delete_account.md` Phase C). Composes every
    // owned exercise / bundle / workout / program / log into a single
    // neutral-schema JSON file. Mounted alongside delete-* under
    // auth:sanctum (NOT verified) so an unverified user who wants to
    // download their data before deleting their account doesn't have to
    // verify email first — symmetric with the deletion flow.
    Route::get('/user/me/export', [ExportController::class, 'userBundle']);

    // Lookup endpoints — read-only enums for visibility / muscle / category /
    // block-type pickers. Authenticated but not verified — the marketing +
    // (auth) surfaces don't call them, the (app) surface does.
    Route::get('/muscles', [LookupController::class, 'muscles']);
    Route::get('/muscle-groups', [LookupController::class, 'muscleGroups']);
    Route::get('/categories', [LookupController::class, 'categories']);
    Route::get('/block-types', [LookupController::class, 'blockTypes']);
    Route::get('/visibility-types', [LookupController::class, 'visibilityTypes']);

    // Users — directory + profile.
    Route::get('/users', [UserController::class, 'index']);
    Route::get('/users/{username}', [UserController::class, 'show']);

    // User profile library — creator-scoped unified library feed.
    // Viewer-vs-profile access control (force visibility=public +
    // is_library=true for non-owners) lives in
    // UserProfileLibraryService::parseFilters(). Replaced the four
    // per-type /users/{username}/{exercises,exercise-bundles,workouts,
    // programs} list routes in Phase G.4 (2026-04-24).
    Route::get('/users/{username}/library', [UserProfileLibraryController::class, 'index']);

    // Following — follower / following lists.
    Route::get('/users/{username}/followers', [FollowController::class, 'followers']);
    Route::get('/users/{username}/following', [FollowController::class, 'following']);

    // ──────────────────────────────────────────────────────
    // Repo detail + history routes. Every repo detail route uses
    // {user:username}/{type:slug} scoped binding + the slug-redirect
    // missing handler. Visibility (public / unlisted / private) is
    // enforced by the per-type policies' view() method on top of the
    // auth gate.
    // ──────────────────────────────────────────────────────

    // Exercises — read.
    Route::get('/users/{user:username}/exercises/{exercise:slug}', [ExerciseController::class, 'show'])
        ->scopeBindings()
        ->missing($slugRedirect('exercise'));
    Route::get('/users/{user:username}/exercises/{exercise:slug}/muscles', [ExerciseMuscleController::class, 'index'])
        ->scopeBindings()
        ->missing($slugRedirect('exercise'));

    // Exercise Bundles — read.
    Route::get('/users/{user:username}/exercise-bundles/{bundle:slug}', [ExerciseBundleController::class, 'show'])
        ->scopeBindings()
        ->missing($slugRedirect('bundle'));
    Route::get('/users/{user:username}/exercise-bundles/{bundle:slug}/exercises', [ExerciseBundleController::class, 'exercises'])
        ->scopeBindings()
        ->missing($slugRedirect('bundle'));
    Route::get('/users/{user:username}/exercise-bundles/{bundle:slug}/commits', [ExerciseBundleCommitController::class, 'index'])
        ->scopeBindings()
        ->missing($slugRedirect('bundle'));
    Route::get('/users/{user:username}/exercise-bundles/{bundle:slug}/commits/{commit}', [ExerciseBundleCommitController::class, 'show'])
        ->scopeBindings()
        ->missing($slugRedirect('bundle'));
    Route::get('/users/{user:username}/exercise-bundles/{bundle:slug}/commits/{commit}/diff/{target}', [ExerciseBundleCommitController::class, 'diff'])
        ->scopeBindings()
        ->missing($slugRedirect('bundle'));

    // Workouts — read.
    Route::get('/users/{user:username}/workouts/{workout:slug}', [WorkoutController::class, 'show'])
        ->scopeBindings()
        ->missing($slugRedirect('workout'));
    Route::get('/users/{user:username}/workouts/{workout:slug}/commits', [WorkoutCommitController::class, 'index'])
        ->scopeBindings()
        ->missing($slugRedirect('workout'));
    Route::get('/users/{user:username}/workouts/{workout:slug}/commits/{commit}', [WorkoutCommitController::class, 'show'])
        ->scopeBindings()
        ->missing($slugRedirect('workout'));
    Route::get('/users/{user:username}/workouts/{workout:slug}/commits/{commit}/diff/{target}', [WorkoutCommitController::class, 'diff'])
        ->scopeBindings()
        ->missing($slugRedirect('workout'));

    // Programs — read.
    Route::get('/users/{user:username}/programs/{program:slug}', [ProgramController::class, 'show'])
        ->scopeBindings()
        ->missing($slugRedirect('program'));
    Route::get('/users/{user:username}/programs/{program:slug}/commits', [ProgramCommitController::class, 'index'])
        ->scopeBindings()
        ->missing($slugRedirect('program'));
    Route::get('/users/{user:username}/programs/{program:slug}/commits/{commit}', [ProgramCommitController::class, 'show'])
        ->scopeBindings()
        ->missing($slugRedirect('program'));
    Route::get('/users/{user:username}/programs/{program:slug}/commits/{commit}/diff/{target}', [ProgramCommitController::class, 'diff'])
        ->scopeBindings()
        ->missing($slugRedirect('program'));

    // Discovery Hub — unified cursor-paginated mixed feed across exercises,
    // bundles, workouts, and programs. See App\Services\Discover\DiscoverService
    // for filter + cursor mechanics.
    Route::get('/discover', [DiscoverController::class, 'index']);

    // Per-asset exports — JSON snapshot of a single repo. Visibility-gated
    // by the per-type policies' view() method.
    Route::get('/users/{user:username}/exercises/{exercise:slug}/export', [ExportController::class, 'exercise'])
        ->scopeBindings()
        ->missing($slugRedirect('exercise'));
    Route::get('/users/{user:username}/exercise-bundles/{bundle:slug}/export', [ExportController::class, 'exerciseBundle'])
        ->scopeBindings()
        ->missing($slugRedirect('bundle'));
    Route::get('/users/{user:username}/workouts/{workout:slug}/export', [ExportController::class, 'workout'])
        ->scopeBindings()
        ->missing($slugRedirect('workout'));
    Route::get('/users/{user:username}/programs/{program:slug}/export', [ExportController::class, 'program'])
        ->scopeBindings()
        ->missing($slugRedirect('program'));
});

// ──────────────────────────────────────────────────────────────────────────────
// All routes below require both authentication AND a verified email.
// Unverified users receive 403 and must verify before accessing any functionality.
// ──────────────────────────────────────────────────────────────────────────────
Route::middleware(['auth:sanctum', 'verified'])->group(function () use ($slugRedirect) {

    // Auth — logout other devices (requires password confirmation).
    Route::post('/auth/logout-others', LogoutOtherDevicesController::class);

    // Auth — update editable profile fields (currently `bio` only).
    Route::put('/auth/user', UpdateProfileController::class);

    // Auth — change password (requires current password).
    Route::put('/auth/password', ChangePasswordController::class);

    // Auth — email-OTP toggle (Two-Factor Auth Phase B, 2026-04-25).
    // Enable + disable are auth+verified-gated; disable also burns any
    // outstanding token so a flipped channel cannot be silently
    // re-redeemed. Returns UserResource so the frontend rolls the new
    // flag into its auth state without a second round trip.
    Route::post('/user/me/email-otp/enable', [EmailOtpController::class, 'enable']);
    Route::post('/user/me/email-otp/disable', [EmailOtpController::class, 'disable']);

    // Auth — TOTP 2FA self-management (Two-Factor Auth Phase C,
    // 2026-04-25). All four endpoints are auth+verified-gated.
    // setup-start and setup-confirm have no extra password gate (the
    // user is already in an authed session and the operation is the
    // first half of *enabling* a stronger gate). disable +
    // regenerate-recovery-codes both require password re-confirmation
    // via Disable2faRequest's `current_password:web` rule because they
    // are destructive against an attacker holding a hijacked session.
    Route::post('/user/me/2fa/setup-start', [TwoFactorController::class, 'setupStart']);
    Route::post('/user/me/2fa/setup-confirm', [TwoFactorController::class, 'setupConfirm']);
    Route::post('/user/me/2fa/disable', [TwoFactorController::class, 'disable']);
    Route::post('/user/me/2fa/regenerate-recovery-codes', [TwoFactorController::class, 'regenerateRecoveryCodes']);

    // Following — follow/unfollow.
    Route::post('/users/{username}/follow', [FollowController::class, 'store']);
    Route::delete('/users/{username}/follow', [FollowController::class, 'destroy']);

    // Feed — cursor-paginated, public assets from followed users.
    Route::get('/feed', FeedController::class);

    // ──────────────────────────────────────────────────────────
    // Unified library — merges exercises + bundles + workouts +
    // programs into a single offset-paginated feed scoped to the
    // authenticated user's `created_by`. Replaces the four
    // stale per-type index routes retired in the 2026-04-24
    // library + filter rework.
    // ──────────────────────────────────────────────────────────
    Route::get('/library', [UserLibraryController::class, 'index']);

    // ──────────────────────────────────────────────────────────
    // Exercises — create / update / delete / fork / muscles / star.
    // ──────────────────────────────────────────────────────────
    Route::post('/users/{user:username}/exercises', [ExerciseController::class, 'store'])
        ->middleware('idempotent');
    Route::put('/users/{user:username}/exercises/{exercise:slug}', [ExerciseController::class, 'update'])
        ->scopeBindings()
        ->missing($slugRedirect('exercise'));
    Route::put('/users/{user:username}/exercises/{exercise:slug}/metadata', [ExerciseController::class, 'updateMetadata'])
        ->scopeBindings()
        ->missing($slugRedirect('exercise'));
    Route::delete('/users/{user:username}/exercises/{exercise:slug}', [ExerciseController::class, 'destroy'])
        ->scopeBindings()
        ->missing($slugRedirect('exercise'));
    Route::post('/users/{user:username}/exercises/{exercise:slug}/fork', [ExerciseController::class, 'fork'])
        ->scopeBindings()
        ->middleware('idempotent')
        ->missing($slugRedirect('exercise'));
    Route::put('/users/{user:username}/exercises/{exercise:slug}/muscles', [ExerciseMuscleController::class, 'update'])
        ->scopeBindings()
        ->missing($slugRedirect('exercise'));
    Route::post('/users/{user:username}/exercises/{exercise:slug}/star', [ExerciseController::class, 'star'])
        ->scopeBindings()
        ->missing($slugRedirect('exercise'));
    Route::delete('/users/{user:username}/exercises/{exercise:slug}/star', [ExerciseController::class, 'unstar'])
        ->scopeBindings()
        ->missing($slugRedirect('exercise'));

    // ──────────────────────────────────────────────────────────
    // Exercise Bundles — create / update / delete / fork / star.
    // ──────────────────────────────────────────────────────────
    Route::post('/users/{user:username}/exercise-bundles', [ExerciseBundleController::class, 'store'])
        ->middleware('idempotent');
    Route::put('/users/{user:username}/exercise-bundles/{bundle:slug}', [ExerciseBundleController::class, 'update'])
        ->scopeBindings()
        ->missing($slugRedirect('bundle'));
    Route::put('/users/{user:username}/exercise-bundles/{bundle:slug}/metadata', [ExerciseBundleController::class, 'updateMetadata'])
        ->scopeBindings()
        ->missing($slugRedirect('bundle'));
    Route::delete('/users/{user:username}/exercise-bundles/{bundle:slug}', [ExerciseBundleController::class, 'destroy'])
        ->scopeBindings()
        ->missing($slugRedirect('bundle'));
    Route::post('/users/{user:username}/exercise-bundles/{bundle:slug}/fork', [ExerciseBundleController::class, 'fork'])
        ->scopeBindings()
        ->middleware('idempotent')
        ->missing($slugRedirect('bundle'));
    Route::post('/users/{user:username}/exercise-bundles/{bundle:slug}/star', [ExerciseBundleController::class, 'star'])
        ->scopeBindings()
        ->missing($slugRedirect('bundle'));
    Route::delete('/users/{user:username}/exercise-bundles/{bundle:slug}/star', [ExerciseBundleController::class, 'unstar'])
        ->scopeBindings()
        ->missing($slugRedirect('bundle'));

    // Exercise Bundle Commits — create.
    Route::post('/users/{user:username}/exercise-bundles/{bundle:slug}/commits', [ExerciseBundleCommitController::class, 'store'])
        ->scopeBindings()
        ->middleware('idempotent')
        ->missing($slugRedirect('bundle'));

    // Exercise Bundle Merge & Squash.
    Route::post('/users/{user:username}/exercise-bundles/{bundle:slug}/merge', [ExerciseBundleCommitController::class, 'merge'])
        ->scopeBindings()
        ->middleware('idempotent')
        ->missing($slugRedirect('bundle'));
    Route::post('/users/{user:username}/exercise-bundles/{bundle:slug}/merge/resolve', [ExerciseBundleCommitController::class, 'mergeResolve'])
        ->scopeBindings()
        ->middleware('idempotent')
        ->missing($slugRedirect('bundle'));
    Route::post('/users/{user:username}/exercise-bundles/{bundle:slug}/squash', [ExerciseBundleCommitController::class, 'squash'])
        ->scopeBindings()
        ->missing($slugRedirect('bundle'));

    // ──────────────────────────────────────────────────────────
    // Workouts — create / update / delete / fork / star.
    // ──────────────────────────────────────────────────────────
    Route::post('/users/{user:username}/workouts', [WorkoutController::class, 'store'])
        ->middleware('idempotent');
    Route::put('/users/{user:username}/workouts/{workout:slug}', [WorkoutController::class, 'update'])
        ->scopeBindings()
        ->missing($slugRedirect('workout'));
    Route::put('/users/{user:username}/workouts/{workout:slug}/metadata', [WorkoutController::class, 'updateMetadata'])
        ->scopeBindings()
        ->missing($slugRedirect('workout'));
    Route::delete('/users/{user:username}/workouts/{workout:slug}', [WorkoutController::class, 'destroy'])
        ->scopeBindings()
        ->missing($slugRedirect('workout'));
    Route::post('/users/{user:username}/workouts/{workout:slug}/fork', [WorkoutController::class, 'fork'])
        ->scopeBindings()
        ->middleware('idempotent')
        ->missing($slugRedirect('workout'));
    Route::post('/users/{user:username}/workouts/{workout:slug}/star', [WorkoutController::class, 'star'])
        ->scopeBindings()
        ->missing($slugRedirect('workout'));
    Route::delete('/users/{user:username}/workouts/{workout:slug}/star', [WorkoutController::class, 'unstar'])
        ->scopeBindings()
        ->missing($slugRedirect('workout'));

    // Workout Commits — create.
    Route::post('/users/{user:username}/workouts/{workout:slug}/commits', [WorkoutCommitController::class, 'store'])
        ->scopeBindings()
        ->middleware('idempotent')
        ->missing($slugRedirect('workout'));

    // Workout Merge & Squash.
    Route::post('/users/{user:username}/workouts/{workout:slug}/merge', [WorkoutCommitController::class, 'merge'])
        ->scopeBindings()
        ->middleware('idempotent')
        ->missing($slugRedirect('workout'));
    Route::post('/users/{user:username}/workouts/{workout:slug}/merge/resolve', [WorkoutCommitController::class, 'mergeResolve'])
        ->scopeBindings()
        ->middleware('idempotent')
        ->missing($slugRedirect('workout'));
    Route::post('/users/{user:username}/workouts/{workout:slug}/squash', [WorkoutCommitController::class, 'squash'])
        ->scopeBindings()
        ->missing($slugRedirect('workout'));

    // ──────────────────────────────────────────────────────────
    // Programs — create / update / delete / fork / star.
    // ──────────────────────────────────────────────────────────
    Route::post('/users/{user:username}/programs', [ProgramController::class, 'store'])
        ->middleware('idempotent');
    Route::put('/users/{user:username}/programs/{program:slug}', [ProgramController::class, 'update'])
        ->scopeBindings()
        ->missing($slugRedirect('program'));
    Route::put('/users/{user:username}/programs/{program:slug}/metadata', [ProgramController::class, 'updateMetadata'])
        ->scopeBindings()
        ->missing($slugRedirect('program'));
    Route::delete('/users/{user:username}/programs/{program:slug}', [ProgramController::class, 'destroy'])
        ->scopeBindings()
        ->missing($slugRedirect('program'));
    Route::post('/users/{user:username}/programs/{program:slug}/fork', [ProgramController::class, 'fork'])
        ->scopeBindings()
        ->middleware('idempotent')
        ->missing($slugRedirect('program'));
    Route::post('/users/{user:username}/programs/{program:slug}/star', [ProgramController::class, 'star'])
        ->scopeBindings()
        ->missing($slugRedirect('program'));
    Route::delete('/users/{user:username}/programs/{program:slug}/star', [ProgramController::class, 'unstar'])
        ->scopeBindings()
        ->missing($slugRedirect('program'));

    // Program Commits — create.
    Route::post('/users/{user:username}/programs/{program:slug}/commits', [ProgramCommitController::class, 'store'])
        ->scopeBindings()
        ->middleware('idempotent')
        ->missing($slugRedirect('program'));

    // Program Merge & Squash.
    Route::post('/users/{user:username}/programs/{program:slug}/merge', [ProgramCommitController::class, 'merge'])
        ->scopeBindings()
        ->middleware('idempotent')
        ->missing($slugRedirect('program'));
    Route::post('/users/{user:username}/programs/{program:slug}/merge/resolve', [ProgramCommitController::class, 'mergeResolve'])
        ->scopeBindings()
        ->middleware('idempotent')
        ->missing($slugRedirect('program'));
    Route::post('/users/{user:username}/programs/{program:slug}/squash', [ProgramCommitController::class, 'squash'])
        ->scopeBindings()
        ->missing($slugRedirect('program'));

    // Active Programs.
    Route::get('/active-programs/schedule', [ActiveProgramController::class, 'aggregateSchedule']);
    Route::get('/active-programs', [ActiveProgramController::class, 'index']);
    Route::post('/active-programs', [ActiveProgramController::class, 'store'])->middleware('idempotent');
    Route::get('/active-programs/{activeProgram}', [ActiveProgramController::class, 'show']);
    Route::put('/active-programs/{activeProgram}', [ActiveProgramController::class, 'update']);
    Route::delete('/active-programs/{activeProgram}', [ActiveProgramController::class, 'destroy']);
    Route::get('/active-programs/{activeProgram}/today', [ActiveProgramController::class, 'today']);
    Route::get('/active-programs/{activeProgram}/schedule', [ActiveProgramController::class, 'schedule']);

    // Workout Logs.
    // The {logIndex} param is the per-user `user_log_index`, NOT the global
    // `workout_logs.id` (Phase B, log_user_index.md). The controller resolves
    // it against `auth()->id()` via firstOrFail so the global id never appears
    // in URLs / browser history / referrer headers. Internal FK targets +
    // primary keys still use the global id; only the URL contract changes.
    Route::get('/workout-logs/calendar', [WorkoutLogController::class, 'calendar']);
    Route::get('/workout-logs/export', [ExportController::class, 'workoutLogs']);
    Route::get('/workout-logs', [WorkoutLogController::class, 'index']);
    Route::post('/workout-logs', [WorkoutLogController::class, 'store'])->middleware('idempotent');
    Route::get('/workout-logs/{logIndex}', [WorkoutLogController::class, 'show'])->whereNumber('logIndex');
    Route::put('/workout-logs/{logIndex}', [WorkoutLogController::class, 'update'])->whereNumber('logIndex');
    Route::delete('/workout-logs/{logIndex}', [WorkoutLogController::class, 'destroy'])->whereNumber('logIndex');

    // Workout Exercise Logs.
    Route::post('/workout-logs/{logIndex}/exercises', [WorkoutExerciseLogController::class, 'store'])->whereNumber('logIndex')->middleware('idempotent');
    Route::put('/workout-logs/{logIndex}/exercises/{exerciseLog}', [WorkoutExerciseLogController::class, 'update'])->whereNumber('logIndex');
    Route::delete('/workout-logs/{logIndex}/exercises/{exerciseLog}', [WorkoutExerciseLogController::class, 'destroy'])->whereNumber('logIndex');

    // Stats.
    Route::get('/users/{user:username}/exercises/{exercise:slug}/stats', [StatsController::class, 'exerciseStats'])
        ->scopeBindings()
        ->missing($slugRedirect('exercise'));
    Route::get('/stats/exercises', [StatsController::class, 'exerciseSummaries']);
    Route::get('/stats/muscle-volume', [StatsController::class, 'muscleVolume']);

    // Starred list.
    Route::get('/user/starred', [StarController::class, 'index']);
});
