<?php

namespace Tests\Feature\Slug;

use App\Models\Exercise;
use App\Models\ExerciseBundle;
use App\Models\Program;
use App\Models\RepoSlugHistory;
use App\Models\User;
use App\Models\VisibilityType;
use App\Models\Workout;
use Illuminate\Database\QueryException;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Validation\ValidationException;
use Tests\Concerns\CreatesAssets;
use Tests\TestCase;

/**
 * Integration tests for {@see \App\Models\Traits\HasSlug}.
 *
 * The trait hooks Eloquent model events (creating/updating/deleting/
 * restoring), so unit-test mocking is the wrong granularity — we use
 * RefreshDatabase + real Eloquent models against the test Postgres DB.
 *
 * The four repo models (Exercise, ExerciseBundle, Workout, Program)
 * all share the same trait implementation, so most tests run against
 * Exercise and we sample the other three models only to verify
 * repoSlugType() + basic slug generation. If any repo model diverges
 * in the future (e.g. a different slug source column), add targeted
 * tests here.
 */
class HasSlugTraitTest extends TestCase
{
    use RefreshDatabase, CreatesAssets;

    private User $alice;
    private User $bob;

    protected function setUp(): void
    {
        parent::setUp();
        $this->seedLookups();
        $this->alice = User::factory()->create(['username' => 'alice']);
        $this->bob = User::factory()->create(['username' => 'bob']);
    }

    // ── Creating: auto-generated slug ────────────────────────────────────

    public function test_creating_an_exercise_auto_generates_slug_from_name(): void
    {
        $exercise = $this->makeExercise($this->alice, name: 'Push Up');

        $this->assertSame('push-up', $exercise->slug);
        $this->assertSame('push-up', $exercise->fresh()->slug);
    }

    public function test_creating_exercise_auto_generates_slug_for_unicode_name(): void
    {
        $exercise = $this->makeExercise($this->alice, name: 'Café au Lait');
        $this->assertSame('cafe-au-lait', $exercise->slug);
    }

    public function test_creating_exercise_with_empty_slug_throws_runtime_exception(): void
    {
        // All-emoji name normalises to empty — the trait's safety-net
        // guard throws a RuntimeException because FormRequest
        // validation should have rejected this upstream.
        $this->expectException(\RuntimeException::class);
        $this->expectExceptionMessage('Invalid or reserved slug');

        $this->makeExercise($this->alice, name: '🔥💪');
    }

    public function test_creating_exercise_with_reserved_name_throws_runtime_exception(): void
    {
        // `New` slugifies to `new`, which is a reserved route keyword.
        // Safety-net guard catches it because FormRequest should have
        // rejected already.
        $this->expectException(\RuntimeException::class);
        $this->expectExceptionMessage('Invalid or reserved slug');

        $this->makeExercise($this->alice, name: 'New');
    }

    public function test_creating_exercise_respects_preset_slug(): void
    {
        // If a caller pre-assigns the slug (the normal FormRequest
        // path after R2), the creating hook does not overwrite it.
        $exercise = Exercise::create([
            'name' => 'Something Else',
            'slug' => 'custom-slug',
            'description' => 'Pre-assigned slug test.',
            'created_by' => $this->alice->id,
            'visibility_type_id' => $this->visibilityId('public'),
            'is_library' => true,
        ]);

        $this->assertSame('custom-slug', $exercise->fresh()->slug);
    }

    public function test_creating_exercise_with_same_slug_cross_user_allowed(): void
    {
        $alicePushUp = $this->makeExercise($this->alice, name: 'Push Up');
        $bobPushUp = $this->makeExercise($this->bob, name: 'Push Up');

        $this->assertSame('push-up', $alicePushUp->slug);
        $this->assertSame('push-up', $bobPushUp->slug);
        $this->assertNotSame($alicePushUp->id, $bobPushUp->id);
    }

    public function test_creating_second_exercise_with_same_slug_for_same_user_violates_unique_index(): void
    {
        // First insert succeeds.
        $this->makeExercise($this->alice, name: 'Push Up');

        // Second insert under the same user hits the partial unique
        // index. Because the trait runs AFTER FormRequest validation
        // in the normal path, the DB-level unique violation is the
        // last line of defence here.
        $this->expectException(QueryException::class);
        $this->makeExercise($this->alice, name: 'Push Up');
    }

    // ── Updating: name change regenerates slug + records history ────────

    public function test_updating_name_regenerates_slug_and_records_history(): void
    {
        $exercise = $this->makeExercise($this->alice, name: 'Push Up');

        $exercise->name = 'Bench Press';
        $exercise->save();

        $this->assertSame('bench-press', $exercise->fresh()->slug);

        // History table now has one row for the old slug.
        $history = RepoSlugHistory::where('repo_type', 'exercise')
            ->where('repo_id', $exercise->id)
            ->first();
        $this->assertNotNull($history, 'Expected a history row after rename');
        $this->assertSame('push-up', $history->old_slug);
        $this->assertSame($this->alice->id, (int) $history->created_by);
    }

    public function test_updating_other_fields_does_not_change_slug(): void
    {
        $exercise = $this->makeExercise($this->alice, name: 'Push Up');

        $exercise->description = 'Updated description';
        $exercise->is_library = false;
        $exercise->save();

        $this->assertSame('push-up', $exercise->fresh()->slug);
        $this->assertSame(
            0,
            RepoSlugHistory::where('repo_id', $exercise->id)->count(),
            'No history row should be written when only non-name fields change'
        );
    }

    public function test_updating_name_cosmetically_same_slug_does_not_write_history(): void
    {
        $exercise = $this->makeExercise($this->alice, name: 'Push Up');

        // Cosmetic change — same slug after normalisation.
        $exercise->name = '  Push Up  ';
        $exercise->save();

        $this->assertSame('push-up', $exercise->fresh()->slug);
        $this->assertSame(
            0,
            RepoSlugHistory::where('repo_id', $exercise->id)->count(),
            'No history row should be written when slug did not change'
        );
    }

    public function test_updating_name_to_reserved_throws_runtime_exception(): void
    {
        $exercise = $this->makeExercise($this->alice, name: 'Push Up');

        $this->expectException(\RuntimeException::class);
        $exercise->name = 'New';
        $exercise->save();
    }

    public function test_rename_chain_records_multiple_history_rows(): void
    {
        $exercise = $this->makeExercise($this->alice, name: 'Push Up');

        $exercise->update(['name' => 'Bench Press']);
        $exercise->update(['name' => 'Overhead Press']);

        $history = RepoSlugHistory::where('repo_id', $exercise->id)
            ->orderBy('created_at')
            ->get();

        $this->assertCount(2, $history);
        $this->assertSame('push-up', $history[0]->old_slug);
        $this->assertSame('bench-press', $history[1]->old_slug);
        $this->assertSame('overhead-press', $exercise->fresh()->slug);
    }

    // ── Deleting: soft-delete vs force-delete ────────────────────────────

    public function test_soft_deleting_exercise_preserves_history_rows(): void
    {
        $exercise = $this->makeExercise($this->alice, name: 'Push Up');
        $exercise->update(['name' => 'Bench Press']);

        $this->assertSame(1, RepoSlugHistory::where('repo_id', $exercise->id)->count());

        $exercise->delete(); // soft delete

        $this->assertSoftDeleted('exercises', ['id' => $exercise->id]);
        $this->assertSame(
            1,
            RepoSlugHistory::where('repo_id', $exercise->id)->count(),
            'Soft delete must preserve history rows so undelete/redirect paths still work'
        );
    }

    public function test_force_deleting_exercise_cascades_history_rows(): void
    {
        $exercise = $this->makeExercise($this->alice, name: 'Push Up');
        $exercise->update(['name' => 'Bench Press']);
        $exercise->update(['name' => 'Overhead Press']);

        $this->assertSame(2, RepoSlugHistory::where('repo_id', $exercise->id)->count());

        $exercise->forceDelete();

        $this->assertSame(
            0,
            RepoSlugHistory::where('repo_id', $exercise->id)->count(),
            'Force delete must cascade-clean history rows'
        );
    }

    // ── Restoring: collision detection ───────────────────────────────────

    public function test_restoring_soft_deleted_with_blocker_throws_validation_exception(): void
    {
        // Alice has "Push Up" (slug: push-up). She soft-deletes it.
        // While it's deleted, she creates a NEW exercise also named
        // "Push Up" — the partial unique index allows this because
        // the deleted row is excluded. Now the original slug is
        // blocked, so restoring must fail with a clean 422.
        $original = $this->makeExercise($this->alice, name: 'Push Up');
        $original->delete();

        // The second create lands cleanly because the partial index
        // excludes soft-deleted rows.
        $replacement = $this->makeExercise($this->alice, name: 'Push Up');
        $this->assertSame('push-up', $replacement->slug);

        // Restoring the original must throw ValidationException.
        $this->expectException(ValidationException::class);
        $original->restore();
    }

    public function test_restoring_soft_deleted_without_blocker_succeeds(): void
    {
        $exercise = $this->makeExercise($this->alice, name: 'Push Up');
        $exercise->delete();
        $this->assertSoftDeleted('exercises', ['id' => $exercise->id]);

        $exercise->restore();

        $this->assertNull($exercise->fresh()->deleted_at);
        $this->assertSame('push-up', $exercise->fresh()->slug);
    }

    // ── repoSlugType() + all four models ────────────────────────────────

    public function test_each_repo_model_returns_its_polymorphic_type(): void
    {
        $exercise = $this->makeExercise($this->alice, name: 'Push Up');
        $bundle = $this->makeBundle($this->alice, name: 'Push Day');
        $workout = $this->makeWorkout($this->alice, name: 'Monday Push');
        $program = $this->makeProgram($this->alice, name: 'PPL Six Day');

        $this->assertSame('exercise', $exercise->repoSlugType());
        $this->assertSame('bundle', $bundle->repoSlugType());
        $this->assertSame('workout', $workout->repoSlugType());
        $this->assertSame('program', $program->repoSlugType());
    }

    public function test_all_four_repo_models_auto_generate_slugs_on_create(): void
    {
        $exercise = $this->makeExercise($this->alice, name: 'Barbell Row');
        $bundle = $this->makeBundle($this->alice, name: 'Back Day Bundle');
        $workout = $this->makeWorkout($this->alice, name: 'Tuesday Pull');
        $program = $this->makeProgram($this->alice, name: 'Strong Five X Five');

        $this->assertSame('barbell-row', $exercise->slug);
        $this->assertSame('back-day-bundle', $bundle->slug);
        $this->assertSame('tuesday-pull', $workout->slug);
        $this->assertSame('strong-five-x-five', $program->slug);
    }

    public function test_partial_unique_index_applies_to_bundles_workouts_programs(): void
    {
        $this->makeBundle($this->alice, name: 'Push Day');
        $this->expectException(QueryException::class);
        $this->makeBundle($this->alice, name: 'Push Day');
    }

    public function test_rename_records_correct_polymorphic_type_for_workout(): void
    {
        $workout = $this->makeWorkout($this->alice, name: 'Monday Push');
        $workout->update(['name' => 'Tuesday Pull']);

        $history = RepoSlugHistory::where('repo_id', $workout->id)->first();
        $this->assertNotNull($history);
        $this->assertSame('workout', $history->repo_type);
        $this->assertSame('monday-push', $history->old_slug);
    }
}
