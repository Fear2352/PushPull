<?php

namespace Tests\Feature\Console;

use App\Models\Exercise;
use App\Models\ExerciseBundle;
use App\Models\Program;
use App\Models\RepoSlugHistory;
use App\Models\User;
use App\Models\Workout;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\DB;
use Tests\Concerns\CreatesAssets;
use Tests\TestCase;

/**
 * Tests for `php artisan slug-history:purge`.
 *
 * The command deletes rows from `repo_slug_history` that are BOTH older
 * than the configured retention window AND fully superseded (the
 * recorded `old_slug` no longer matches the owning repo's current
 * `slug`). Active history rows — those whose `old_slug` still points at
 * the repo's current slug after a rename-revert — are preserved
 * regardless of age so the 301-redirect path keeps working.
 *
 * History rows are created via the `HasSlug` trait in production, but
 * the tests want deterministic `created_at` values to exercise the
 * retention window, so we insert them via `DB::table()` with an
 * explicit `created_at`. The trait-driven path is covered by
 * `HasSlugTraitTest`.
 */
class PurgeSlugHistoryTest extends TestCase
{
    use RefreshDatabase, CreatesAssets;

    private User $alice;

    protected function setUp(): void
    {
        parent::setUp();
        $this->seedLookups();
        $this->alice = User::factory()->create(['username' => 'alice']);
    }

    /**
     * Insert a history row with an explicit timestamp so we can control
     * whether it falls inside or outside the retention window.
     */
    private function seedHistory(
        string $repoType,
        int $repoId,
        string $oldSlug,
        Carbon $createdAt,
    ): void {
        DB::table('repo_slug_history')->insert([
            'repo_type' => $repoType,
            'repo_id' => $repoId,
            'created_by' => $this->alice->id,
            'old_slug' => $oldSlug,
            'created_at' => $createdAt,
        ]);
    }

    public function test_purges_superseded_rows_older_than_retention(): void
    {
        $exercise = $this->makeExercise($this->alice, name: 'Bench Press');
        $bundle = $this->makeBundle($this->alice, name: 'Push Day');
        $workout = $this->makeWorkout($this->alice, name: 'Leg Day');
        $program = $this->makeProgram($this->alice, name: 'PPL');

        $oldCutoff = now()->subMonths(7);
        $recent = now()->subMonths(1);

        // Superseded + old across all four repo types — should be purged.
        $this->seedHistory('exercise', $exercise->id, 'old-exercise-slug', $oldCutoff);
        $this->seedHistory('bundle', $bundle->id, 'old-bundle-slug', $oldCutoff);
        $this->seedHistory('workout', $workout->id, 'old-workout-slug', $oldCutoff);
        $this->seedHistory('program', $program->id, 'old-program-slug', $oldCutoff);

        // Superseded but recent — preserved (fails retention check).
        $this->seedHistory('exercise', $exercise->id, 'recent-exercise-slug', $recent);

        // Active old — old_slug matches the repo's CURRENT slug. The
        // rename-revert case: never purge regardless of age.
        $this->seedHistory('exercise', $exercise->id, $exercise->slug, $oldCutoff);

        $this->assertSame(6, RepoSlugHistory::count());

        $this->artisan('slug-history:purge')->assertExitCode(0);

        $remaining = RepoSlugHistory::pluck('old_slug')->sort()->values()->all();
        $this->assertSame([$exercise->slug, 'recent-exercise-slug'], $remaining);
    }

    public function test_dry_run_does_not_delete_but_reports_count(): void
    {
        $exercise = $this->makeExercise($this->alice, name: 'Bench Press');
        $this->seedHistory('exercise', $exercise->id, 'stale-a', now()->subMonths(8));
        $this->seedHistory('exercise', $exercise->id, 'stale-b', now()->subMonths(9));
        $this->seedHistory('exercise', $exercise->id, 'fresh', now()->subMonths(1));

        $this->artisan('slug-history:purge', ['--dry-run' => true])
            ->expectsOutputToContain('Would purge 2 superseded slug history row(s)')
            ->assertExitCode(0);

        // Nothing actually deleted.
        $this->assertSame(3, RepoSlugHistory::count());
    }

    public function test_retention_boundary_uses_strict_less_than(): void
    {
        // Freeze time so the cutoff computation is deterministic.
        Carbon::setTestNow('2026-04-14 12:00:00');

        $exercise = $this->makeExercise($this->alice, name: 'Bench Press');

        $cutoff = now()->subMonths(6); // matches default retention

        // Row created AT the cutoff is NOT deleted (strict `<`).
        $this->seedHistory('exercise', $exercise->id, 'boundary', $cutoff);
        // Row created one second BEFORE the cutoff IS deleted.
        $this->seedHistory('exercise', $exercise->id, 'just-before', $cutoff->copy()->subSecond());

        $this->artisan('slug-history:purge')->assertExitCode(0);

        $this->assertSame(
            ['boundary'],
            RepoSlugHistory::pluck('old_slug')->values()->all(),
        );
    }

    public function test_respects_configurable_retention_months(): void
    {
        config(['pushpull.slug_history_retention_months' => 12]);

        $exercise = $this->makeExercise($this->alice, name: 'Bench Press');

        // 8 months old — under the default 6-month retention would be
        // purged, but with 12-month retention it survives.
        $this->seedHistory('exercise', $exercise->id, 'eight-months', now()->subMonths(8));
        // 13 months old — exceeds the 12-month retention, gets purged.
        $this->seedHistory('exercise', $exercise->id, 'thirteen-months', now()->subMonths(13));

        $this->artisan('slug-history:purge')->assertExitCode(0);

        $this->assertSame(
            ['eight-months'],
            RepoSlugHistory::pluck('old_slug')->values()->all(),
        );
    }

    public function test_active_rows_of_soft_deleted_repo_are_preserved(): void
    {
        // Undelete path relies on history for soft-deleted repos. The
        // subquery does NOT apply the SoftDeletes scope (raw query
        // builder), so a row whose slug still matches the soft-deleted
        // repo's slug is treated as active and preserved.
        $exercise = $this->makeExercise($this->alice, name: 'Bench Press');

        $this->seedHistory('exercise', $exercise->id, $exercise->slug, now()->subMonths(9));
        $this->seedHistory('exercise', $exercise->id, 'stale-predecessor', now()->subMonths(9));

        $exercise->delete(); // soft delete
        $this->assertSoftDeleted('exercises', ['id' => $exercise->id]);

        $this->artisan('slug-history:purge')->assertExitCode(0);

        $this->assertSame(
            [$exercise->slug],
            RepoSlugHistory::pluck('old_slug')->values()->all(),
        );
    }
}
