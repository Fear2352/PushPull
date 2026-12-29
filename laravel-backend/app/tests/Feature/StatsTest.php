<?php

namespace Tests\Feature;

use App\Models\Category;
use App\Models\ExerciseMuscle;
use App\Models\Muscle;
use App\Models\User;
use App\Models\WorkoutExerciseLog;
use App\Models\WorkoutLog;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Tests\Concerns\CreatesAssets;
use Tests\TestCase;

/**
 * Tests for the stats endpoints:
 * - GET /users/{user:username}/exercises/{exercise:slug}/stats — ExerciseStatsService
 * - GET /stats/exercises                                       — exercise summaries
 * - GET /stats/muscle-volume                                   — MuscleVolumeService
 *
 * The exercise stats endpoint is per-user per-exercise and returns four
 * buckets: volume_over_time (daily sum), estimated_1rm_progression (best
 * Epley per day), personal_records (heaviest, most reps, highest volume
 * set, best 1RM all-time), and recent_sets (last 10 ordered by
 * performed_at desc, order_index asc, set_index asc).
 *
 * The muscle volume endpoint requires ?from= and ?to= date range, joins
 * logs → exercise_muscle → muscles + category, and applies engagement
 * weighting (primary 1.0, secondary 0.5, stabilizer 0.25). Each muscle
 * row has both weighted_volume and raw_volume.
 */
class StatsTest extends TestCase
{
    use RefreshDatabase, CreatesAssets;

    protected function setUp(): void
    {
        parent::setUp();
        $this->seedLookups();
    }

    /**
     * Shortcut for seeding a logged set against an exercise.
     * The stats services always join via workout_logs for the user filter
     * so we need a parent workout_log row.
     */
    private function seedLog(
        User $user,
        int $exerciseId,
        int $reps,
        float $weight,
        string $performedAt,
        int $setIndex = 1,
        int $orderIndex = 0,
    ): void {
        $log = WorkoutLog::create([
            'user_id' => $user->id,
            'workout_commit_id' => null,
            'performed_at' => $performedAt,
        ]);
        WorkoutExerciseLog::create([
            'workout_log_id' => $log->id,
            'exercise_id' => $exerciseId,
            'order_index' => $orderIndex,
            'set_index' => $setIndex,
            'reps' => $reps,
            'weight' => $weight,
        ]);
    }

    // ── EXERCISE STATS ───────────────────────────────────────────────────

    public function test_exercise_stats_returns_four_buckets(): void
    {
        $alice = User::factory()->create();
        $exercise = $this->makeExercise($alice, 'public', true, 'Bench Press');

        $response = $this->actingAs($alice)->getJson($this->repoUrl($exercise, "/stats"));

        $response->assertOk();
        $response->assertJsonStructure([
            'data' => [
                'volume_over_time',
                'estimated_1rm_progression',
                'personal_records' => ['heaviest_weight', 'most_reps', 'highest_volume_set', 'best_estimated_1rm'],
                'recent_sets',
            ],
        ]);
    }

    public function test_exercise_stats_empty_when_no_logs(): void
    {
        // Personal records should be all null keys when no logs exist
        // (matches the service's isEmpty branch).
        $alice = User::factory()->create();
        $exercise = $this->makeExercise($alice, 'public');

        $response = $this->actingAs($alice)->getJson($this->repoUrl($exercise, "/stats"));

        $response->assertOk();
        $response->assertJsonPath('data.volume_over_time', []);
        $response->assertJsonPath('data.estimated_1rm_progression', []);
        $response->assertJsonPath('data.personal_records.heaviest_weight', null);
        $response->assertJsonPath('data.personal_records.most_reps', null);
        $response->assertJsonPath('data.recent_sets', []);
    }

    public function test_exercise_stats_personal_records_from_logged_sets(): void
    {
        $alice = User::factory()->create();
        $exercise = $this->makeExercise($alice, 'public', true, 'Bench Press');

        // Three sets across two days with different shapes so each PR
        // bucket picks a different row.
        $this->seedLog($alice, $exercise->id, reps: 5, weight: 100.0, performedAt: '2026-04-01 10:00:00');
        $this->seedLog($alice, $exercise->id, reps: 12, weight: 60.0, performedAt: '2026-04-03 10:00:00');
        $this->seedLog($alice, $exercise->id, reps: 8, weight: 90.0, performedAt: '2026-04-05 10:00:00');

        $response = $this->actingAs($alice)->getJson($this->repoUrl($exercise, "/stats"));

        $response->assertOk();
        // Heaviest weight = 100.
        $response->assertJsonPath('data.personal_records.heaviest_weight.weight', 100);
        $response->assertJsonPath('data.personal_records.heaviest_weight.reps', 5);
        // Most reps = 12.
        $response->assertJsonPath('data.personal_records.most_reps.reps', 12);
        // Highest volume set = 12 * 60 = 720 vs 5*100=500 vs 8*90=720.
        // Both the 8x90 and 12x60 sets have volume 720 — sortByDesc picks
        // the one that appears later in the collection (stable enough for
        // a structural assertion). Just check the volume number.
        $response->assertJsonPath('data.personal_records.highest_volume_set.volume', 720);
        // Best Epley: max(100*(1+5/30), 60*(1+12/30), 90*(1+8/30))
        //           = max(116.67, 84.00, 114.00) → 116.67
        $response->assertJsonPath('data.personal_records.best_estimated_1rm.weight', 100);
        $response->assertJsonPath('data.personal_records.best_estimated_1rm.estimated_1rm', 116.67);
    }

    public function test_exercise_stats_only_includes_current_users_logs(): void
    {
        // Security regression — joining on workout_logs.user_id must scope.
        $alice = User::factory()->create();
        $bob = User::factory()->create();
        $exercise = $this->makeExercise($alice, 'public');

        $this->seedLog($alice, $exercise->id, reps: 5, weight: 100.0, performedAt: '2026-04-01 10:00:00');
        $this->seedLog($bob, $exercise->id, reps: 10, weight: 999.0, performedAt: '2026-04-02 10:00:00');

        $response = $this->actingAs($alice)->getJson($this->repoUrl($exercise, "/stats"));

        $response->assertOk();
        // Alice should not see Bob's 999 record.
        $response->assertJsonPath('data.personal_records.heaviest_weight.weight', 100);
        $this->assertCount(1, $response->json('data.volume_over_time'));
    }

    public function test_exercise_stats_respects_date_range_filter(): void
    {
        $alice = User::factory()->create();
        $exercise = $this->makeExercise($alice, 'public');

        // Outside range — should be excluded from volume_over_time and
        // estimated_1rm_progression (but NOT from personal_records, which
        // is explicitly all-time).
        $this->seedLog($alice, $exercise->id, reps: 5, weight: 100.0, performedAt: '2026-03-15 10:00:00');
        // Inside range.
        $this->seedLog($alice, $exercise->id, reps: 8, weight: 80.0, performedAt: '2026-04-01 10:00:00');

        $response = $this->actingAs($alice)
            ->getJson($this->repoUrl($exercise, "/stats?from=2026-04-01&to=2026-04-30"));

        $response->assertOk();
        $this->assertCount(1, $response->json('data.volume_over_time'));
        $this->assertCount(1, $response->json('data.estimated_1rm_progression'));
        // Personal records is all-time → still sees the 100 weight.
        $response->assertJsonPath('data.personal_records.heaviest_weight.weight', 100);
    }

    public function test_exercise_stats_recent_sets_limited_to_10(): void
    {
        $alice = User::factory()->create();
        $exercise = $this->makeExercise($alice, 'public');

        // Seed 15 sets.
        for ($i = 1; $i <= 15; $i++) {
            $this->seedLog(
                $alice,
                $exercise->id,
                reps: 5,
                weight: (float) $i,
                performedAt: sprintf('2026-04-%02d 10:00:00', $i),
            );
        }

        $response = $this->actingAs($alice)->getJson($this->repoUrl($exercise, "/stats"));

        $response->assertOk();
        $this->assertCount(10, $response->json('data.recent_sets'));
        // Newest first — first row should be day 15.
        $this->assertSame('2026-04-15', $response->json('data.recent_sets.0.date'));
    }

    public function test_exercise_stats_unauthenticated_returns_401(): void
    {
        $alice = User::factory()->create();
        $exercise = $this->makeExercise($alice, 'public');

        $this->getJson($this->repoUrl($exercise, "/stats"))->assertStatus(401);
    }

    public function test_exercise_stats_unverified_returns_403(): void
    {
        $alice = User::factory()->unverified()->create();
        $exercise = $this->makeExercise($alice, 'public');

        $this->actingAs($alice)->getJson($this->repoUrl($exercise, "/stats"))->assertStatus(403);
    }

    // ── MUSCLE VOLUME ────────────────────────────────────────────────────

    public function test_muscle_volume_weights_by_engagement(): void
    {
        // Engagement weights: primary 1.0, secondary 0.5, stabilizer 0.25.
        // A single 10 reps × 100 kg set contributes 1000 raw_volume to
        // every muscle in the exercise assignment, and weighted by its
        // category for weighted_volume.
        $alice = User::factory()->create();
        $exercise = $this->makeExercise($alice, 'public');
        $chest = $this->muscleForGroup('Chest');
        $triceps = $this->muscleForGroup('Triceps');
        $primary = Category::where('name', 'primary')->firstOrFail();
        $secondary = Category::where('name', 'secondary')->firstOrFail();

        ExerciseMuscle::create([
            'exercise_id' => $exercise->id,
            'muscle_id' => $chest->id,
            'category_id' => $primary->id,
        ]);
        ExerciseMuscle::create([
            'exercise_id' => $exercise->id,
            'muscle_id' => $triceps->id,
            'category_id' => $secondary->id,
        ]);

        $this->seedLog($alice, $exercise->id, reps: 10, weight: 100.0, performedAt: '2026-04-05 10:00:00');

        $response = $this->actingAs($alice)
            ->getJson('/stats/muscle-volume?from=2026-04-01&to=2026-04-30');

        $response->assertOk();
        $rows = collect($response->json('data.muscle_volumes'))->keyBy('muscle_group_name');
        $this->assertEqualsWithDelta(1000.0, $rows['Chest']['raw_volume'], 0.01);
        $this->assertEqualsWithDelta(1000.0, $rows['Chest']['weighted_volume'], 0.01); // primary 1.0
        $this->assertEqualsWithDelta(1000.0, $rows['Triceps']['raw_volume'], 0.01);
        $this->assertEqualsWithDelta(500.0, $rows['Triceps']['weighted_volume'], 0.01); // secondary 0.5

        // Per-group aggregates mirror the per-muscle totals when each group
        // has exactly one logged atomic muscle.
        $groups = collect($response->json('data.group_volumes'))->keyBy('muscle_group_name');
        $this->assertEqualsWithDelta(1000.0, $groups['Chest']['weighted_volume'], 0.01);
        $this->assertEqualsWithDelta(500.0, $groups['Triceps']['weighted_volume'], 0.01);
    }

    public function test_muscle_volume_filters_by_date_range(): void
    {
        $alice = User::factory()->create();
        $exercise = $this->makeExercise($alice, 'public');
        $chest = $this->muscleForGroup('Chest');
        $primary = Category::where('name', 'primary')->firstOrFail();
        ExerciseMuscle::create([
            'exercise_id' => $exercise->id,
            'muscle_id' => $chest->id,
            'category_id' => $primary->id,
        ]);

        // One in range, one out.
        $this->seedLog($alice, $exercise->id, reps: 10, weight: 100.0, performedAt: '2026-04-05 10:00:00');
        $this->seedLog($alice, $exercise->id, reps: 10, weight: 50.0, performedAt: '2026-03-15 10:00:00');

        $response = $this->actingAs($alice)
            ->getJson('/stats/muscle-volume?from=2026-04-01&to=2026-04-30');

        $response->assertOk();
        // Only the April log should contribute.
        $response->assertJsonPath('data.muscle_volumes.0.raw_volume', 1000);
        $response->assertJsonPath('data.group_volumes.0.raw_volume', 1000);
    }

    public function test_muscle_volume_empty_when_no_logs_in_range(): void
    {
        $alice = User::factory()->create();

        $response = $this->actingAs($alice)
            ->getJson('/stats/muscle-volume?from=2026-04-01&to=2026-04-30');

        $response->assertOk();
        $response->assertJsonPath('data.muscle_volumes', []);
        $response->assertJsonPath('data.group_volumes', []);
    }

    public function test_muscle_volume_validates_required_date_range(): void
    {
        $alice = User::factory()->create();

        $response = $this->actingAs($alice)->getJson('/stats/muscle-volume');

        $response->assertStatus(422);
        $response->assertJsonValidationErrors(['from', 'to']);
    }

    public function test_muscle_volume_rejects_to_before_from(): void
    {
        $alice = User::factory()->create();

        $response = $this->actingAs($alice)
            ->getJson('/stats/muscle-volume?from=2026-04-30&to=2026-04-01');

        $response->assertStatus(422);
        $response->assertJsonValidationErrors(['to']);
    }

    public function test_muscle_volume_unauthenticated_returns_401(): void
    {
        $this->getJson('/stats/muscle-volume?from=2026-04-01&to=2026-04-30')->assertStatus(401);
    }

    public function test_muscle_volume_unverified_returns_403(): void
    {
        $alice = User::factory()->unverified()->create();

        $this->actingAs($alice)
            ->getJson('/stats/muscle-volume?from=2026-04-01&to=2026-04-30')
            ->assertStatus(403);
    }

    // ── EXERCISE SUMMARIES (stats page exercise performance list) ────────

    public function test_exercise_summaries_empty_when_no_logs(): void
    {
        $alice = User::factory()->create();

        $response = $this->actingAs($alice)->getJson('/stats/exercises');

        $response->assertOk();
        $response->assertJsonPath('data', []);
    }

    public function test_exercise_summaries_returns_per_exercise_row(): void
    {
        $alice = User::factory()->create();
        $bench = $this->makeExercise($alice, 'public', true, 'Bench Press');
        $chest = $this->muscleForGroup('Chest');
        $primary = Category::where('name', 'primary')->firstOrFail();
        ExerciseMuscle::create([
            'exercise_id' => $bench->id,
            'muscle_id' => $chest->id,
            'category_id' => $primary->id,
        ]);

        // Three sets: 100x5 (heaviest), 80x10, 100x3.
        // Best set: 100x5 (heaviest weight, most reps at that weight).
        // Estimated 1RM (Epley): max(100*(1+5/30), 80*(1+10/30), 100*(1+3/30))
        //   = max(116.67, 106.67, 110) → 116.67 (from 100x5)
        // True 1RM: null (no 1-rep sets).
        $this->seedLog($alice, $bench->id, reps: 5, weight: 100.0, performedAt: '2026-04-01 10:00:00');
        $this->seedLog($alice, $bench->id, reps: 10, weight: 80.0, performedAt: '2026-04-02 10:00:00');
        $this->seedLog($alice, $bench->id, reps: 3, weight: 100.0, performedAt: '2026-04-03 10:00:00');

        $response = $this->actingAs($alice)->getJson('/stats/exercises');

        $response->assertOk();
        $response->assertJsonCount(1, 'data');
        $response->assertJsonPath('data.0.exercise.id', $bench->id);
        $response->assertJsonPath('data.0.exercise.name', 'Bench Press');
        $response->assertJsonPath('data.0.exercise.slug', 'bench-press');
        $response->assertJsonPath('data.0.exercise.creator.username', $alice->username);
        $response->assertJsonPath('data.0.exercise.deleted_at', null);
        $response->assertJsonPath('data.0.exercise.muscles.0.muscle_name', 'Upper chest');
        $response->assertJsonPath('data.0.exercise.muscles.0.category_name', 'primary');
        // 100*5 + 80*10 + 100*3 = 500 + 800 + 300 = 1600
        $response->assertJsonPath('data.0.total_volume', 1600);
        $response->assertJsonPath('data.0.total_sets', 3);
        $response->assertJsonPath('data.0.last_logged_at', '2026-04-03');
        $response->assertJsonPath('data.0.best_set.weight', 100);
        $response->assertJsonPath('data.0.best_set.reps', 5);
        $response->assertJsonPath('data.0.true_1rm', null);
        $response->assertJsonPath('data.0.estimated_1rm.weight', 100);
        $response->assertJsonPath('data.0.estimated_1rm.reps', 5);
        $response->assertJsonPath('data.0.estimated_1rm.estimated_1rm', 116.67);
    }

    public function test_exercise_summaries_true_1rm_populated_when_one_rep_set_exists(): void
    {
        $alice = User::factory()->create();
        $bench = $this->makeExercise($alice, 'public', true, 'Bench Press');

        $this->seedLog($alice, $bench->id, reps: 1, weight: 120.0, performedAt: '2026-04-01 10:00:00');
        $this->seedLog($alice, $bench->id, reps: 1, weight: 110.0, performedAt: '2026-04-02 10:00:00');
        $this->seedLog($alice, $bench->id, reps: 5, weight: 100.0, performedAt: '2026-04-03 10:00:00');

        $response = $this->actingAs($alice)->getJson('/stats/exercises');

        $response->assertOk();
        $response->assertJsonPath('data.0.true_1rm.weight', 120);
        $response->assertJsonPath('data.0.true_1rm.reps', 1);
        $response->assertJsonPath('data.0.true_1rm.date', '2026-04-01');
    }

    public function test_exercise_summaries_sorted_by_total_volume_desc(): void
    {
        $alice = User::factory()->create();
        $bench = $this->makeExercise($alice, 'public', true, 'Bench Press');
        $squat = $this->makeExercise($alice, 'public', true, 'Squat');

        // Bench total = 100*5 = 500.
        $this->seedLog($alice, $bench->id, reps: 5, weight: 100.0, performedAt: '2026-04-01 10:00:00');
        // Squat total = 150*10 = 1500 → should be first.
        $this->seedLog($alice, $squat->id, reps: 10, weight: 150.0, performedAt: '2026-04-02 10:00:00');

        $response = $this->actingAs($alice)->getJson('/stats/exercises');

        $response->assertOk();
        $response->assertJsonCount(2, 'data');
        $response->assertJsonPath('data.0.exercise.name', 'Squat');
        $response->assertJsonPath('data.0.total_volume', 1500);
        $response->assertJsonPath('data.1.exercise.name', 'Bench Press');
        $response->assertJsonPath('data.1.total_volume', 500);
    }

    public function test_exercise_summaries_respects_date_range(): void
    {
        $alice = User::factory()->create();
        $bench = $this->makeExercise($alice, 'public', true, 'Bench Press');

        // Outside range — excluded.
        $this->seedLog($alice, $bench->id, reps: 5, weight: 999.0, performedAt: '2026-03-15 10:00:00');
        // Inside range.
        $this->seedLog($alice, $bench->id, reps: 5, weight: 100.0, performedAt: '2026-04-10 10:00:00');

        $response = $this->actingAs($alice)
            ->getJson('/stats/exercises?from=2026-04-01&to=2026-04-30');

        $response->assertOk();
        $response->assertJsonCount(1, 'data');
        $response->assertJsonPath('data.0.total_volume', 500);
        $response->assertJsonPath('data.0.best_set.weight', 100);
    }

    public function test_exercise_summaries_only_includes_current_users_logs(): void
    {
        // Security regression — user scoping via workout_logs.user_id.
        $alice = User::factory()->create();
        $bob = User::factory()->create();
        $bench = $this->makeExercise($alice, 'public', true, 'Bench Press');

        $this->seedLog($alice, $bench->id, reps: 5, weight: 100.0, performedAt: '2026-04-01 10:00:00');
        $this->seedLog($bob, $bench->id, reps: 5, weight: 999.0, performedAt: '2026-04-02 10:00:00');

        $response = $this->actingAs($alice)->getJson('/stats/exercises');

        $response->assertOk();
        $response->assertJsonCount(1, 'data');
        $response->assertJsonPath('data.0.total_volume', 500); // Alice's 100*5, not Bob's 999*5.
    }

    public function test_exercise_summaries_includes_soft_deleted_exercises(): void
    {
        $alice = User::factory()->create();
        $bench = $this->makeExercise($alice, 'public', true, 'Bench Press');

        $this->seedLog($alice, $bench->id, reps: 5, weight: 100.0, performedAt: '2026-04-01 10:00:00');

        $bench->delete(); // Soft delete.

        $response = $this->actingAs($alice)->getJson('/stats/exercises');

        $response->assertOk();
        $response->assertJsonCount(1, 'data');
        $response->assertJsonPath('data.0.exercise.name', 'Bench Press');
        $response->assertJsonPath('data.0.exercise.slug', 'bench-press');
        $response->assertJsonPath('data.0.exercise.creator.username', $alice->username);
        $this->assertNotNull($response->json('data.0.exercise.deleted_at'));
    }

    public function test_exercise_summaries_excludes_zero_rep_sets(): void
    {
        $alice = User::factory()->create();
        $bench = $this->makeExercise($alice, 'public', true, 'Bench Press');

        // reps = 0 should be filtered out entirely. If it's the only row,
        // the exercise should not appear.
        $this->seedLog($alice, $bench->id, reps: 0, weight: 100.0, performedAt: '2026-04-01 10:00:00');

        $response = $this->actingAs($alice)->getJson('/stats/exercises');

        $response->assertOk();
        $response->assertJsonPath('data', []);
    }

    public function test_exercise_summaries_rejects_to_before_from(): void
    {
        $alice = User::factory()->create();

        $response = $this->actingAs($alice)
            ->getJson('/stats/exercises?from=2026-04-30&to=2026-04-01');

        $response->assertStatus(422);
        $response->assertJsonValidationErrors(['to']);
    }

    public function test_exercise_summaries_rejects_bad_date_format(): void
    {
        $alice = User::factory()->create();

        $response = $this->actingAs($alice)
            ->getJson('/stats/exercises?from=april-1&to=april-30');

        $response->assertStatus(422);
        $response->assertJsonValidationErrors(['from', 'to']);
    }

    public function test_exercise_summaries_unauthenticated_returns_401(): void
    {
        $this->getJson('/stats/exercises')->assertStatus(401);
    }

    public function test_exercise_summaries_unverified_returns_403(): void
    {
        $alice = User::factory()->unverified()->create();

        $this->actingAs($alice)->getJson('/stats/exercises')->assertStatus(403);
    }

    public function test_exercise_summaries_uses_bounded_query_count_under_load(): void
    {
        // Reaudit 1 L-BE5: aggregation must happen in SQL. One thousand
        // logs across several exercises must NOT be loaded row-by-row
        // into PHP — the endpoint should run with a small, bounded
        // number of queries.
        $alice = User::factory()->create();

        $exercises = [];
        for ($i = 0; $i < 5; $i++) {
            $exercises[] = $this->makeExercise($alice, 'public', true, "Ex{$i}");
        }

        // 200 logs per exercise → 1000 total.
        for ($e = 0; $e < 5; $e++) {
            for ($i = 0; $i < 200; $i++) {
                $this->seedLog(
                    $alice,
                    $exercises[$e]->id,
                    reps: ($i % 10) + 1,
                    weight: 50 + ($i % 20),
                    performedAt: '2026-04-' . str_pad((string) ((($i % 28) + 1)), 2, '0', STR_PAD_LEFT) . ' 10:00:00',
                );
            }
        }

        $selectQueries = 0;
        DB::listen(function ($query) use (&$selectQueries) {
            if (stripos(ltrim($query->sql), 'select') === 0) {
                $selectQueries++;
            }
        });

        $response = $this->actingAs($alice)->getJson('/stats/exercises');
        $response->assertOk();
        $response->assertJsonCount(5, 'data');

        // Ballpark: 1 aggregate + 1 exercises lookup + a few relation
        // loads. Pre-fix this was O(logs) for the in-PHP grouping step.
        $this->assertLessThanOrEqual(
            8,
            $selectQueries,
            "Expected at most 8 SELECT queries, got {$selectQueries}."
        );
    }

    // ── S1 — Stats slug rework: new tests ────────────────────────────────

    public function test_exercise_stats_old_slug_redirects_to_new_slug(): void
    {
        $alice = User::factory()->create();
        $exercise = $this->makeExercise($alice, 'public', true, 'Bench Press');
        $oldSlug = $exercise->slug;

        // Confirm the old URL works.
        $this->actingAs($alice)->getJson($this->repoUrl($exercise, '/stats'))->assertOk();

        // Rename — triggers slug regeneration + history recording.
        $exercise->update(['name' => 'Incline Bench Press']);
        $exercise->refresh();

        $this->assertNotSame($oldSlug, $exercise->slug);

        // Hit the OLD slug URL with query params — should 301 redirect.
        $response = $this->actingAs($alice)
            ->getJson("/users/{$alice->username}/exercises/{$oldSlug}/stats?from=2026-04-01&to=2026-04-30");

        $response->assertStatus(301);
        $location = $response->headers->get('Location') ?? '';
        $this->assertStringContainsString(
            "/users/{$alice->username}/exercises/{$exercise->slug}/stats",
            $location
        );
        $this->assertStringContainsString('from=2026-04-01', $location);
        $this->assertStringContainsString('to=2026-04-30', $location);
    }

    public function test_exercise_summaries_includes_creator_username_and_slug(): void
    {
        $alice = User::factory()->create();
        $bob = User::factory()->create();

        // Alice owns a public exercise, Bob logs against it.
        $aliceExercise = $this->makeExercise($alice, 'public', true, 'Bench Press');
        $this->seedLog($bob, $aliceExercise->id, reps: 5, weight: 100.0, performedAt: '2026-04-01 10:00:00');

        // Bob also has his own exercise.
        $bobExercise = $this->makeExercise($bob, 'public', true, 'Squat');
        $this->seedLog($bob, $bobExercise->id, reps: 10, weight: 150.0, performedAt: '2026-04-02 10:00:00');

        $response = $this->actingAs($bob)->getJson('/stats/exercises');

        $response->assertOk();
        $response->assertJsonCount(2, 'data');

        $rows = collect($response->json('data'))->keyBy('exercise.name');

        // Alice's exercise: creator.username = alice.
        $this->assertSame($alice->username, $rows['Bench Press']['exercise']['creator']['username']);
        $this->assertSame('bench-press', $rows['Bench Press']['exercise']['slug']);

        // Bob's exercise: creator.username = bob.
        $this->assertSame($bob->username, $rows['Squat']['exercise']['creator']['username']);
        $this->assertSame('squat', $rows['Squat']['exercise']['slug']);
    }

    public function test_exercise_stats_returns_404_for_another_users_private_exercise(): void
    {
        $alice = User::factory()->create();
        $bob = User::factory()->create();

        $privateExercise = $this->makeExercise($alice, 'private', true, 'Secret Press');

        // Bob tries to access Alice's private exercise stats — should get 404.
        $response = $this->actingAs($bob)
            ->getJson("/users/{$alice->username}/exercises/{$privateExercise->slug}/stats");

        $response->assertStatus(404);
    }
}
