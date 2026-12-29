<?php

namespace Tests\Feature;

use Illuminate\Support\Facades\Route;
use Tests\TestCase;

/**
 * Canary test: asserts the total registered route count matches the
 * documented figure. Bumps to this number must be deliberate — each
 * change should come with a doc update and/or a test asserting the
 * new route behaves correctly.
 *
 * Baseline history:
 *   121 → 125 after Reaudit 1 Phase 3.1 (L-BE7) added four
 *   `PUT /users/{user}/{type}/{slug}/metadata` routes (owner-only
 *   metadata update, split from the description-level PUT).
 *   125 → 126 after Feature 04 (muscle hierarchy) added
 *   `GET /muscle-groups` as the new lookup endpoint.
 *   126 → 128 after UI Polish Phase 3.1 (F1 forgot-password) added
 *   `POST /auth/forgot-password` and `POST /auth/reset-password`.
 *   128 → 125 after Library + Filter Rework Phase A (2026-04-24)
 *   retired the 4 stale per-type own-index routes (`GET /exercises`,
 *   `/exercise-bundles`, `/workouts`, `/programs`) and added the
 *   single unified `GET /library` route (net -3).
 *   125 → 122 after Library + Filter Rework Phase G.4/G.5.2
 *   (2026-04-24) retired the 4 per-type user-scoped list routes
 *   (`GET /users/{user}/exercises`, `/exercise-bundles`, `/workouts`,
 *   `/programs`) and added the single creator-scoped
 *   `GET /users/{user}/library` route (net -3).
 *   122 → 110 after the 2026-04-25 rip retired the 12 access-grant
 *   routes (3 GET index + 3×{POST, PUT, DELETE} per asset type —
 *   bundle, workout, program).
 *   110 → 112 after `delete_account.md` Phase A (2026-04-25) added
 *   `POST /user/me/delete-request` and `POST /user/me/delete-confirm`
 *   for self-service account deletion.
 *   112 → 113 after `delete_account.md` Phase C (2026-04-25) added
 *   `GET /user/me/export` for the profile-bundle export endpoint.
 *   113 → 117 after `two_factor_auth.md` Phase B (2026-04-25) added
 *   four email-OTP routes: `POST /auth/login/otp-verify`,
 *   `POST /auth/login/otp-resend`, `POST /user/me/email-otp/enable`,
 *   `POST /user/me/email-otp/disable`. Baseline bumped retroactively
 *   in Phase D (2026-04-26) — the Phase B audit missed the bump.
 *   117 → 122 after `two_factor_auth.md` Phase C (2026-04-26) added
 *   five TOTP routes: `POST /auth/login/2fa-verify`,
 *   `POST /user/me/2fa/setup-start`, `POST /user/me/2fa/setup-confirm`,
 *   `POST /user/me/2fa/disable`, `POST /user/me/2fa/regenerate-recovery-codes`.
 *   Baseline bumped retroactively in Phase D (2026-04-26) — the
 *   Phase C audit missed the bump.
 */
class RouteCountTest extends TestCase
{
    public function test_registered_route_count_matches_documentation(): void
    {
        $this->assertSame(
            122,
            Route::getRoutes()->count(),
            'Registered route count drifted from the documented baseline. '
                . 'Update documentation/backend/api_architecture.md and this test together.'
        );
    }
}
