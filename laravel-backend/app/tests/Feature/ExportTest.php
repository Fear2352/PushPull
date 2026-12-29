<?php

namespace Tests\Feature;

use App\Models\Exercise;
use App\Models\User;
use App\Models\WorkoutLog;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Tests\Concerns\CreatesAssets;
use Tests\TestCase;

/**
 * Tests for the export endpoints — neutral schema rework
 * (`delete_account.md` Phase C, 2026-04-25).
 *
 * Every per-asset endpoint now emits the `{export_version, exported_at,
 * asset_type, data}` envelope. The `data` payload is the asset's
 * `Export*Resource` shape: no `id`, no `creator`, no `hash`, no `slug`,
 * no timestamps. Per-asset endpoints emit `data.commits[]` (plural —
 * full history) instead of a single `data.commit`. Filenames use
 * `slug + date` instead of internal IDs.
 *
 * Auth model unchanged: per-asset endpoints are conditional auth
 * (Gate::allows('view', ...)); workout-logs export is verified-only.
 */
class ExportTest extends TestCase
{
    use RefreshDatabase, CreatesAssets;

    private const TODAY = null; // populated dynamically per test via now()->format('Y-m-d')

    private function today(): string
    {
        return now()->format('Y-m-d');
    }

    protected function setUp(): void
    {
        parent::setUp();
        $this->seedLookups();
        // Auth-wall unification (2026-04-28): per-asset export routes are now
        // auth:sanctum-gated. Default an authenticated viewer; tests asserting
        // creator-vs-non-creator semantics call actingAs() themselves.
        $this->actingAs(User::factory()->create());
    }

    // ── EXERCISE EXPORT ──────────────────────────────────────────────────

    public function test_public_exercise_export_returns_attachment(): void
    {
        $alice = User::factory()->create();
        $exercise = $this->makeExercise($alice, 'public', true, 'Bench Press');

        $response = $this->getJson($this->repoUrl($exercise, '/export'));

        $response->assertOk();
        $response->assertHeader(
            'Content-Disposition',
            'attachment; filename="exercise-'.$exercise->slug.'-'.$this->today().'.json"',
        );
        $response->assertJsonPath('export_version', '1');
        $response->assertJsonPath('asset_type', 'exercise');
        $response->assertJsonPath('data.name', 'Bench Press');
        $response->assertJsonPath('data.visibility', 'public');
        // Neutral shape — no creator block, no id, no slug, no hash.
        $response->assertJsonMissingPath('data.id');
        $response->assertJsonMissingPath('data.creator');
        $response->assertJsonMissingPath('data.slug');
    }

    public function test_private_exercise_export_accessible_to_creator(): void
    {
        $alice = User::factory()->create();
        $exercise = $this->makeExercise($alice, 'private');

        $this->actingAs($alice)->getJson($this->repoUrl($exercise, '/export'))->assertOk();
    }

    public function test_private_exercise_export_returns_404_to_non_creator(): void
    {
        $alice = User::factory()->create();
        $bob = User::factory()->create();
        $exercise = $this->makeExercise($alice, 'private');

        $this->getJson($this->repoUrl($exercise, '/export'))->assertStatus(404);
        $this->actingAs($bob)->getJson($this->repoUrl($exercise, '/export'))->assertStatus(404);
    }

    public function test_exercise_export_returns_404_for_unknown_id(): void
    {
        // The slug-redirect path means the new URL shape requires a username.
        // A request for a totally unknown user lands on the user-show 404.
        $this->getJson('/users/ghost/exercises/ghost-slug/export')->assertStatus(404);
    }

    // ── BUNDLE EXPORT ────────────────────────────────────────────────────

    public function test_public_bundle_export_returns_attachment_with_commits(): void
    {
        $alice = User::factory()->create();
        $bundle = $this->makeBundle($alice, 'public', true, 'Push Bundle');
        $this->makeBundleCommit($bundle);

        $response = $this->getJson($this->repoUrl($bundle, '/export'));

        $response->assertOk();
        $response->assertHeader(
            'Content-Disposition',
            'attachment; filename="exercise-bundle-'.$bundle->slug.'-'.$this->today().'.json"',
        );
        $response->assertJsonPath('asset_type', 'exercise_bundle');
        $response->assertJsonPath('data.name', 'Push Bundle');
        $response->assertJsonPath('data.visibility', 'public');
        $response->assertJsonStructure([
            'export_version',
            'exported_at',
            'asset_type',
            'data' => [
                'name',
                'description',
                'visibility',
                'commits' => [['commit_message', 'exercises']],
            ],
        ]);
        // Neutral shape — no commit hash, no commit id, no creator.
        $response->assertJsonMissingPath('data.commits.0.id');
        $response->assertJsonMissingPath('data.commits.0.hash');
        $response->assertJsonMissingPath('data.creator');
    }

    public function test_bundle_export_returns_404_when_no_commits_exist(): void
    {
        $alice = User::factory()->create();
        $bundle = $this->makeBundle($alice, 'public');

        $this->actingAs($alice)->getJson($this->repoUrl($bundle, '/export'))->assertStatus(404);
    }

    public function test_private_bundle_export_returns_404_to_non_owner(): void
    {
        $alice = User::factory()->create();
        $bob = User::factory()->create();
        $bundle = $this->makeBundle($alice, 'private');
        $this->makeBundleCommit($bundle);

        $this->actingAs($bob)->getJson($this->repoUrl($bundle, '/export'))->assertStatus(404);
    }

    // ── WORKOUT EXPORT ───────────────────────────────────────────────────

    public function test_public_workout_export_returns_attachment_with_commits(): void
    {
        $alice = User::factory()->create();
        $workout = $this->makeWorkout($alice, 'public', true, 'Push Day');
        $this->makeWorkoutCommit($workout);

        $response = $this->getJson($this->repoUrl($workout, '/export'));

        $response->assertOk();
        $response->assertHeader(
            'Content-Disposition',
            'attachment; filename="workout-'.$workout->slug.'-'.$this->today().'.json"',
        );
        $response->assertJsonPath('asset_type', 'workout');
        $response->assertJsonPath('data.name', 'Push Day');
        $response->assertJsonStructure([
            'data' => [
                'name',
                'description',
                'visibility',
                'commits' => [['commit_message', 'blocks']],
            ],
        ]);
    }

    public function test_private_workout_export_returns_404_to_non_owner(): void
    {
        $alice = User::factory()->create();
        $bob = User::factory()->create();
        $workout = $this->makeWorkout($alice, 'private');
        $this->makeWorkoutCommit($workout);

        $this->actingAs($bob)->getJson($this->repoUrl($workout, '/export'))->assertStatus(404);
    }

    // ── PROGRAM EXPORT ───────────────────────────────────────────────────

    public function test_public_program_export_returns_attachment_with_commits(): void
    {
        $alice = User::factory()->create();
        $program = $this->makeProgram($alice, 'public', true, 'PPL');
        $this->makeProgramCommit($program);

        $response = $this->getJson($this->repoUrl($program, '/export'));

        $response->assertOk();
        $response->assertHeader(
            'Content-Disposition',
            'attachment; filename="program-'.$program->slug.'-'.$this->today().'.json"',
        );
        $response->assertJsonPath('asset_type', 'program');
        $response->assertJsonPath('data.name', 'PPL');
        $response->assertJsonStructure([
            'data' => [
                'name',
                'description',
                'visibility',
                'commits' => [['commit_message', 'days']],
            ],
        ]);
    }

    public function test_private_program_export_returns_404_to_non_owner(): void
    {
        $alice = User::factory()->create();
        $bob = User::factory()->create();
        $program = $this->makeProgram($alice, 'private');
        $this->makeProgramCommit($program);

        $this->actingAs($bob)->getJson($this->repoUrl($program, '/export'))->assertStatus(404);
    }

    // ── WORKOUT LOG EXPORT ───────────────────────────────────────────────

    public function test_workout_log_export_happy_path(): void
    {
        $alice = User::factory()->create();
        $workout = $this->makeWorkout($alice, 'public');
        $commit = $this->makeWorkoutCommit($workout);

        WorkoutLog::create([
            'user_id' => $alice->id,
            'workout_commit_id' => $commit->id,
            'performed_at' => '2026-04-05 10:00:00',
            'notes' => 'In range',
        ]);
        WorkoutLog::create([
            'user_id' => $alice->id,
            'workout_commit_id' => $commit->id,
            'performed_at' => '2026-04-07 10:00:00',
            'notes' => 'In range end',
        ]);
        WorkoutLog::create([
            'user_id' => $alice->id,
            'workout_commit_id' => $commit->id,
            'performed_at' => '2026-04-08 10:00:00',
            'notes' => 'Out of range',
        ]);

        $response = $this->actingAs($alice)
            ->getJson('/workout-logs/export?from=2026-04-05&to=2026-04-07');

        $response->assertOk();
        $response->assertHeader(
            'Content-Disposition',
            'attachment; filename="workout-logs-2026-04-05-to-2026-04-07.json"',
        );
        $response->assertJsonPath('asset_type', 'workout_logs');
        $response->assertJsonCount(2, 'data');
        // Each log carries its workout snapshot inlined.
        $response->assertJsonStructure([
            'data' => [['performed_at', 'workout_snapshot', 'exercise_actuals']],
        ]);
    }

    public function test_workout_log_export_only_returns_current_users_logs(): void
    {
        $alice = User::factory()->create();
        $bob = User::factory()->create();
        $workout = $this->makeWorkout($alice, 'public');
        $commit = $this->makeWorkoutCommit($workout);

        WorkoutLog::create([
            'user_id' => $alice->id,
            'workout_commit_id' => $commit->id,
            'performed_at' => '2026-04-06 10:00:00',
            'notes' => 'Alice log',
        ]);
        WorkoutLog::create([
            'user_id' => $bob->id,
            'workout_commit_id' => $commit->id,
            'performed_at' => '2026-04-06 10:00:00',
            'notes' => 'Bob log',
        ]);

        $response = $this->actingAs($alice)
            ->getJson('/workout-logs/export?from=2026-04-05&to=2026-04-07');

        $response->assertOk();
        $response->assertJsonCount(1, 'data');
    }

    public function test_workout_log_export_validates_required_date_range(): void
    {
        $alice = User::factory()->create();

        $response = $this->actingAs($alice)->getJson('/workout-logs/export');

        $response->assertStatus(422);
        $response->assertJsonValidationErrors(['from', 'to']);
    }

    public function test_workout_log_export_rejects_to_before_from(): void
    {
        $alice = User::factory()->create();

        $response = $this->actingAs($alice)
            ->getJson('/workout-logs/export?from=2026-04-07&to=2026-04-05');

        $response->assertStatus(422);
        $response->assertJsonValidationErrors(['to']);
    }

    public function test_workout_log_export_rejects_invalid_date_format(): void
    {
        $alice = User::factory()->create();

        $response = $this->actingAs($alice)
            ->getJson('/workout-logs/export?from=04-05-2026&to=04-07-2026');

        $response->assertStatus(422);
        $response->assertJsonValidationErrors(['from', 'to']);
    }

    public function test_workout_log_export_unauthenticated_returns_401(): void
    {
        // Override the setUp's default authenticated viewer.
        \Auth::logout();
        $this->getJson('/workout-logs/export?from=2026-04-05&to=2026-04-07')->assertStatus(401);
    }

    public function test_workout_log_export_unverified_returns_403(): void
    {
        $alice = User::factory()->unverified()->create();

        $this->actingAs($alice)
            ->getJson('/workout-logs/export?from=2026-04-05&to=2026-04-07')
            ->assertStatus(403);
    }
}
