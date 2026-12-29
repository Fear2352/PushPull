<?php

namespace Tests\Feature;

use Illuminate\Foundation\Testing\RefreshDatabase;
use Tests\Concerns\CreatesAssets;
use Tests\TestCase;

/**
 * Tests for the lookup endpoints:
 *   - GET /muscles
 *   - GET /muscle-groups
 *   - GET /categories
 *   - GET /block-types
 *   - GET /visibility-types
 *
 * Auth-wall unification (2026-04-28): all five are now `auth:sanctum`-gated
 * (the marketing + auth pages don't need them; the in-app pickers do).
 * They return collection resources and depend on the `LookupSeeder` having
 * been run.
 */
class LookupsTest extends TestCase
{
    use RefreshDatabase, CreatesAssets;

    protected function setUp(): void
    {
        parent::setUp();
        $this->seedLookups();
        // Auth-wall unification (2026-04-28): every lookup endpoint requires auth.
        $this->actingAs(\App\Models\User::factory()->create());
    }

    public function test_muscles_returns_seeded_muscles(): void
    {
        $response = $this->getJson('/muscles');

        $response->assertOk();
        // Every atomic muscle exposes its group snippet so FE callers can
        // render "[Group]" chips without a second lookup round-trip.
        $response->assertJsonStructure([
            'data' => ['*' => [
                'id', 'name', 'latin_name', 'display_name', 'muscle_group_id',
                'muscle_group' => ['id', 'name', 'display_name', 'svg_region_id'],
            ]],
        ]);
        // Post-muscle-hierarchy rework (Feature 04) the seeder lands in the
        // 100-150 atomic muscle band. Keep the lower bound generous so
        // small taxonomy tweaks don't churn the test.
        $this->assertGreaterThanOrEqual(100, count($response->json('data')));
        $names = collect($response->json('data'))->pluck('name')->all();
        $this->assertContains('Middle chest', $names);
        $this->assertContains('Rectus femoris', $names);
    }

    public function test_muscle_groups_returns_seeded_groups(): void
    {
        $response = $this->getJson('/muscle-groups');

        $response->assertOk();
        $response->assertJsonStructure([
            'data' => ['*' => ['id', 'name', 'latin_name', 'display_name', 'svg_region_id', 'sort_order']],
        ]);
        $names = collect($response->json('data'))->pluck('name')->all();
        foreach (['Chest', 'Upper Back', 'Lats', 'Shoulders', 'Quads', 'Hamstrings', 'Glutes', 'Calves', 'Neck'] as $expected) {
            $this->assertContains($expected, $names);
        }
        // display_name format is "English (latin)".
        foreach ($response->json('data') as $row) {
            $this->assertSame(
                "{$row['name']} ({$row['latin_name']})",
                $row['display_name']
            );
        }
    }

    public function test_muscles_can_be_filtered_by_group(): void
    {
        $response = $this->getJson('/muscles?group=Chest');

        $response->assertOk();
        $rows = $response->json('data');
        $this->assertNotEmpty($rows);
        foreach ($rows as $row) {
            $this->assertSame('Chest', $row['muscle_group']['name']);
        }
    }

    public function test_categories_returns_three_seeded_categories(): void
    {
        $response = $this->getJson('/categories');

        $response->assertOk();
        $response->assertJsonCount(3, 'data');
        $names = collect($response->json('data'))->pluck('name')->all();
        $this->assertContains('primary', $names);
        $this->assertContains('secondary', $names);
        $this->assertContains('stabilizer', $names);
    }

    public function test_block_types_returns_expanded_vocabulary_with_single_default(): void
    {
        $response = $this->getJson('/block-types');

        $response->assertOk();
        $response->assertJsonStructure([
            'data' => ['*' => ['id', 'name', 'is_default']],
        ]);
        $data = $response->json('data');
        $names = collect($data)->pluck('name')->all();

        // Preserved legacy rows (IDs 1-4).
        $this->assertContains('straight_set', $names);
        $this->assertContains('Superset', $names);
        $this->assertContains('Circuit', $names);
        $this->assertContains('AMRAP', $names);

        // Expanded vocabulary — spot-check representative entries.
        $this->assertContains('Block', $names);
        $this->assertContains('Tri-set', $names);
        $this->assertContains('Drop set', $names);
        $this->assertContains('Mechanical drop set', $names);
        $this->assertContains('EMOM', $names);
        $this->assertContains('Tabata', $names);
        $this->assertContains('Warmup', $names);
        $this->assertContains('Cooldown', $names);

        // Exactly one default, and it is "Block".
        $defaults = collect($data)->where('is_default', true)->values();
        $this->assertCount(1, $defaults, 'Exactly one block type must be marked is_default.');
        $this->assertSame('Block', $defaults[0]['name']);
    }

    public function test_block_types_partial_unique_index_rejects_second_default(): void
    {
        // "straight_set" (id=1) must not be allowed to become a second default.
        $this->expectException(\Illuminate\Database\QueryException::class);
        \DB::table('block_types')->where('id', 1)->update(['is_default' => true]);
    }

    public function test_visibility_types_returns_three_seeded_types(): void
    {
        $response = $this->getJson('/visibility-types');

        $response->assertOk();
        $response->assertJsonCount(3, 'data');
        $names = collect($response->json('data'))->pluck('name')->all();
        $this->assertContains('public', $names);
        $this->assertContains('private', $names);
        $this->assertContains('unlisted', $names);
    }

    public function test_all_lookup_endpoints_require_authentication(): void
    {
        // Auth-wall unification (2026-04-28): all lookup endpoints are
        // auth:sanctum-gated. Override the setUp's default viewer.
        \Auth::logout();
        $this->getJson('/muscles')->assertStatus(401);
        $this->getJson('/muscle-groups')->assertStatus(401);
        $this->getJson('/categories')->assertStatus(401);
        $this->getJson('/block-types')->assertStatus(401);
        $this->getJson('/visibility-types')->assertStatus(401);
    }
}
