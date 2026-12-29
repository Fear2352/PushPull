<?php

namespace Tests\Unit\Services\Merge;

use App\Services\Merge\MergeBaseService;
use App\Services\Merge\ProgramMergeService;
use App\Services\Commit\ProgramCommitService;
use PHPUnit\Framework\TestCase;
use ReflectionClass;

/**
 * Pure-unit coverage for the `renumberDayIndices` helper that fixes
 * MT-155 (program merge produced two rows with the same `day_index`).
 *
 * The helper is private — exercised here via Reflection to keep the
 * test fast (no DB) and tightly scoped to the renumber policy:
 *
 *  - collisions resolve by shifting later rows to the next available
 *    day_index (renumber, not deduplicate)
 *  - ordering inside a collision group is deterministic
 *    (UUID lex order — re-runs match)
 *  - cascades pass over indices already used by other rows so we never
 *    create a new collision
 *
 * Feature-level (HTTP) coverage lives in
 * tests/Feature/Vcs/ProgramMergeRenumberTest.php.
 */
class ProgramMergeServiceTest extends TestCase
{
    private function service(): ProgramMergeService
    {
        // The helper under test does not touch the deps — pass null
        // wrappers so the constructor type system is happy.
        return new ProgramMergeService(
            new MergeBaseService(),
            $this->createMock(ProgramCommitService::class),
        );
    }

    /**
     * Invoke the private renumberDayIndices(array): array helper.
     */
    private function renumber(array $days): array
    {
        $svc = $this->service();
        $ref = new ReflectionClass($svc);
        $method = $ref->getMethod('renumberDayIndices');
        $method->setAccessible(true);
        return $method->invoke($svc, $days);
    }

    /**
     * Build a minimal day row with a known day_index + UUID. The other
     * shape fields are irrelevant to the renumber but kept here so the
     * row matches what `rebuildTree` actually produces.
     */
    private function row(string $uuid, int $dayIndex): array
    {
        return [
            'uuid' => $uuid,
            'day_index' => $dayIndex,
            'is_rest_day' => false,
            'items' => [],
        ];
    }

    /**
     * Pluck `day_index` values keyed by uuid for ergonomic assertions.
     *
     * @return array<string, int>
     */
    private function indexMap(array $rows): array
    {
        $out = [];
        foreach ($rows as $row) {
            $out[$row['uuid']] = $row['day_index'];
        }
        return $out;
    }

    public function test_no_collision_passes_through_unchanged(): void
    {
        // 3-day program with no overlap → no renumber, output identical.
        $rows = [
            $this->row('aaa', 0),
            $this->row('bbb', 1),
            $this->row('ccc', 2),
        ];

        $out = $this->renumber($rows);

        $this->assertSame($rows, $out);
    }

    public function test_two_branches_differing_on_day_4_renumber_to_4_and_5(): void
    {
        // Models the MT-155 fixture: 4-day program A + 4-day program B
        // share days 1-3 (UUIDs match), differ on day 4 (different
        // UUIDs). After three-way merge the flat rebuilt tree has TWO
        // rows at day_index = 3 (0-indexed, "day 4" in 1-indexed user
        // copy). One must keep 3, the other must shift to 4.
        $rows = [
            $this->row('aaa', 0), // shared day 1
            $this->row('bbb', 1), // shared day 2
            $this->row('ccc', 2), // shared day 3
            $this->row('ddd-target', 3), // target's day 4
            $this->row('eee-source', 3), // source's day 4 (collides)
        ];

        $out = $this->renumber($rows);
        $idx = $this->indexMap($out);

        // Five distinct day_index values, none repeated.
        $this->assertCount(5, $out);
        $this->assertSame([0, 1, 2, 3, 4], collect($out)->pluck('day_index')->sort()->values()->all());

        // Shared days unaffected.
        $this->assertSame(0, $idx['aaa']);
        $this->assertSame(1, $idx['bbb']);
        $this->assertSame(2, $idx['ccc']);

        // Of the collided pair, exactly one keeps 3 and one becomes 4.
        $collidedIndices = [$idx['ddd-target'], $idx['eee-source']];
        sort($collidedIndices);
        $this->assertSame([3, 4], $collidedIndices);
    }

    public function test_no_renumber_when_overlapping_uuids_resolve_naturally(): void
    {
        // Models the "3-day A + 5-day B with overlap on days 1-3" case.
        // Days 1-3 share UUIDs (deduped by three-way merge upstream).
        // B contributes additional days 4-5 with unique UUIDs and
        // unique day_index values → no collision, no renumber.
        $rows = [
            $this->row('aaa', 0),
            $this->row('bbb', 1),
            $this->row('ccc', 2),
            $this->row('ddd', 3), // only in B
            $this->row('eee', 4), // only in B
        ];

        $out = $this->renumber($rows);

        $this->assertSame($rows, $out);
    }

    public function test_renumber_is_deterministic_under_repeated_application(): void
    {
        // Re-running the helper on its own output must be a fixed point —
        // collisions are gone after the first pass, so the second pass
        // must be a no-op. Catches subtle non-determinism (eg. relying
        // on PHP's hash-randomised array order).
        $rows = [
            $this->row('zzz', 3),
            $this->row('yyy', 3),
            $this->row('xxx', 3),
            $this->row('www', 4),
        ];

        $first = $this->renumber($rows);
        $second = $this->renumber($first);
        $third = $this->renumber($second);

        $this->assertSame($first, $second);
        $this->assertSame($second, $third);

        // All four day_index values are now unique.
        $indices = collect($first)->pluck('day_index')->all();
        $this->assertSame(count($indices), count(array_unique($indices)));
    }

    public function test_cascade_skips_pre_existing_indices(): void
    {
        // Collision at index 2; index 3 is already taken by another
        // (unrelated) row. The shifted row must skip 3 and land at 4.
        $rows = [
            $this->row('aaa', 0),
            $this->row('bbb', 2),       // first collider
            $this->row('ccc', 2),       // second collider — must not land on 3
            $this->row('ddd', 3),       // pre-existing index 3
        ];

        $out = $this->renumber($rows);
        $idx = $this->indexMap($out);

        $this->assertSame(0, $idx['aaa']);
        $this->assertSame(3, $idx['ddd']);
        // The two colliders end up at {2, 4} in some order.
        $colliders = [$idx['bbb'], $idx['ccc']];
        sort($colliders);
        $this->assertSame([2, 4], $colliders);
    }

    public function test_three_way_collision_cascades_correctly(): void
    {
        // Three rows at the same day_index → one keeps it, two cascade.
        $rows = [
            $this->row('aaa', 1),
            $this->row('bbb', 1),
            $this->row('ccc', 1),
        ];

        $out = $this->renumber($rows);
        $indices = collect($out)->pluck('day_index')->sort()->values()->all();

        $this->assertSame([1, 2, 3], $indices);
        $this->assertSame(count($indices), count(array_unique($indices)));
    }

    public function test_uuid_lex_order_breaks_ties_deterministically(): void
    {
        // Both inputs differ only by row ORDER, not UUIDs/day_indices.
        // Determinism: regardless of input row order, the lex-smallest
        // UUID keeps the original day_index, the lex-larger UUID shifts.
        $forwards = [
            $this->row('alpha', 5),
            $this->row('bravo', 5),
        ];
        $reversed = [
            $this->row('bravo', 5),
            $this->row('alpha', 5),
        ];

        $a = $this->indexMap($this->renumber($forwards));
        $b = $this->indexMap($this->renumber($reversed));

        // assertEquals (not assertSame) — the renumber preserves the
        // INPUT row order, so forwards and reversed produce identical
        // mappings but in different array key orders.
        $this->assertEquals($a, $b);
        $this->assertSame(5, $a['alpha']); // lex-smaller keeps it
        $this->assertSame(6, $a['bravo']); // lex-larger shifts
    }
}
