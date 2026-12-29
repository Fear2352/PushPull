<?php

namespace App\Services\Discover;

use Illuminate\Database\Eloquent\Builder;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Support\Facades\DB;

/**
 * Cursor-stable paginator for the unified `/discover` UNION feed.
 *
 * # Why four parallel queries instead of a real SQL UNION
 *
 * Each leg (`Exercise`, `ExerciseBundle`, `Workout`, `Program`) has
 * its own eager-loaded relationships (creator, visibility type, stars
 * count, forks count, is_starred subselect). Projecting them all
 * through a SQL `UNION` means either (a) projecting to a lowest-
 * common-denominator row shape and re-hydrating per-type afterwards
 * or (b) losing Eloquent hydration entirely. The four-parallel-query
 * approach keeps every leg hydrated as a proper `Model` instance and
 * merges them in PHP — trade 1 query for 4, but keep the Resource
 * layer unchanged. At `per_page = 100` the load is 4 × 101-row scans,
 * comfortably within the indexed-column budget.
 *
 * # Cursor stability contract
 *
 * Ordering is a composite tuple:
 *
 *   - `newest`        → (created_at DESC, type_rank ASC, id DESC)
 *   - `most_starred`  → (stars_count DESC, created_at DESC, type_rank ASC, id DESC)
 *   - `most_forked`   → (forks_count DESC, created_at DESC, type_rank ASC, id DESC)
 *   - `relevance`     → (ts_rank DESC, created_at DESC, type_rank ASC, id DESC)
 *
 * A cursor encodes the tuple values of the last row on the previous
 * page. The next page fetches every row strictly "after" the cursor
 * in that composite order. Because `type_rank` is fixed per leg, the
 * per-leg WHERE degenerates into a 2- or 3-element tuple comparison.
 *
 * - **Concurrent inserts**: a new row created mid-pagination sits
 *   above the cursor (newer than the cursor's `created_at`) and
 *   appears only on the next refresh of page 1 — never on later
 *   pages. No duplicates, no skips.
 * - **Concurrent deletes**: a deleted row in a later page simply
 *   doesn't appear. No drift because the cursor is an inequality,
 *   not an offset.
 */
class DiscoverPaginator
{
    /**
     * Type-rank mapping used for tie-breaking when multiple rows share
     * the same primary sort value. Also encodes the canonical type
     * order exercise → bundle → workout → program which appears in
     * every user-visible context (filter panel, URL params, response
     * `types_included` echo).
     */
    public const TYPE_RANK = [
        'exercise' => 1,
        'bundle' => 2,
        'workout' => 3,
        'program' => 4,
    ];

    /**
     * Execute the paginated discover query.
     *
     * @param  array<string, int|string>|null  $cursor  Decoded cursor payload or null.
     */
    public function paginate(
        DiscoverLegBuilder $legs,
        DiscoverFilters $filters,
        ?array $cursor,
        int $perPage,
    ): DiscoverPage {
        // Overfetch one past per_page on each leg so we can safely detect
        // whether there's a next page after merging.
        $perLeg = $perPage + 1;

        $merged = [];

        foreach ($filters->types as $type) {
            $query = $legs->legFor($type);

            $this->applyCursorConstraint($query, $type, $cursor, $filters->sort, $filters->search);
            $this->applySort($query, $filters->sort);

            $query->limit($perLeg);

            foreach ($query->get() as $row) {
                $merged[] = $this->wrapRow($type, $row, $filters->sort);
            }
        }

        // Sort all rows globally by the composite comparator for the
        // active sort mode. A single sort pass is stable and O(n log n).
        usort($merged, $this->comparator($filters->sort));

        $hasMore = count($merged) > $perPage;
        $slice = array_slice($merged, 0, $perPage);

        $nextCursor = null;
        if ($hasMore && !empty($slice)) {
            $last = $slice[count($slice) - 1];
            $nextCursor = DiscoverCursor::encode(
                $this->cursorPayload($last, $filters->sort)
            );
        }

        // Hand back just {type, row} pairs — drop the sort metadata.
        $rows = array_map(
            static fn (array $entry): array => ['type' => $entry['type'], 'row' => $entry['row']],
            $slice
        );

        return new DiscoverPage($rows, $nextCursor, $hasMore);
    }

    /**
     * Apply the per-leg WHERE that honours the cursor composite. No-op
     * when there's no cursor (first page).
     *
     * Leg rank is a fixed integer for the leg's type. When the cursor
     * row is on a DIFFERENT leg, the tie-breaker collapses to "skip
     * the same ts" or "accept the same ts" based on rank ordering.
     * When the cursor row is on the SAME leg, the id tie-breaker
     * kicks in.
     */
    private function applyCursorConstraint(Builder $query, string $legType, ?array $cursor, string $sort, ?string $search): void
    {
        if ($cursor === null) {
            return;
        }

        $legRank = self::TYPE_RANK[$legType];
        $cursorRank = self::TYPE_RANK[$cursor['type']];
        $cursorTs = $cursor['ts'];
        $cursorId = (int) $cursor['id'];

        $model = $query->getModel();
        $createdAtCol = $model->qualifyColumn('created_at');
        $idCol = $model->qualifyColumn('id');

        if ($sort === 'newest') {
            $this->applyTimestampTieBreaker($query, $createdAtCol, $idCol, $legRank, $cursorRank, $cursorTs, $cursorId);

            return;
        }

        if ($sort === 'relevance') {
            $cursorRankValue = (float) ($cursor['sort_value'] ?? 0.0);
            $rankExpr = $this->tsRankExpression($model);

            // WHERE ts_rank < R OR (ts_rank = R AND <timestamp tie-breaker>)
            $query->where(function (Builder $q) use ($rankExpr, $cursorRankValue, $search, $createdAtCol, $idCol, $legRank, $cursorRank, $cursorTs, $cursorId) {
                $q->whereRaw("{$rankExpr} < ?", [$search, $cursorRankValue])
                    ->orWhere(function (Builder $q) use ($rankExpr, $cursorRankValue, $search, $createdAtCol, $idCol, $legRank, $cursorRank, $cursorTs, $cursorId) {
                        $q->whereRaw("{$rankExpr} = ?", [$search, $cursorRankValue]);
                        $this->applyTimestampTieBreaker($q, $createdAtCol, $idCol, $legRank, $cursorRank, $cursorTs, $cursorId);
                    });
            });

            return;
        }

        // most_starred / most_forked: outer key is a derived count column.
        $cursorSortValue = (int) ($cursor['sort_value'] ?? 0);
        $countSub = $sort === 'most_starred'
            ? $this->starsCountSubquery($model)
            : $this->forksCountSubquery($model);

        // WHERE (count < S) OR (count = S AND <timestamp tie-breaker>)
        $query->where(function (Builder $q) use ($countSub, $cursorSortValue, $createdAtCol, $idCol, $legRank, $cursorRank, $cursorTs, $cursorId) {
            $q->whereRaw("({$countSub}) < ?", [$cursorSortValue])
                ->orWhere(function (Builder $q) use ($countSub, $cursorSortValue, $createdAtCol, $idCol, $legRank, $cursorRank, $cursorTs, $cursorId) {
                    $q->whereRaw("({$countSub}) = ?", [$cursorSortValue]);
                    $this->applyTimestampTieBreaker($q, $createdAtCol, $idCol, $legRank, $cursorRank, $cursorTs, $cursorId);
                });
        });
    }

    /**
     * Apply the `(created_at DESC, type_rank ASC, id DESC)` tail of the
     * composite ordering as a WHERE clause. Shared between the `newest`
     * top-level sort and the secondary tail of `most_starred` /
     * `most_forked`.
     */
    private function applyTimestampTieBreaker(
        Builder $query,
        string $createdAtCol,
        string $idCol,
        int $legRank,
        int $cursorRank,
        string $cursorTs,
        int $cursorId,
    ): void {
        $query->where(function (Builder $q) use ($createdAtCol, $idCol, $legRank, $cursorRank, $cursorTs, $cursorId) {
            $q->where($createdAtCol, '<', $cursorTs);

            if ($legRank === $cursorRank) {
                // Same type as cursor: include equal-ts rows whose id is strictly less.
                $q->orWhere(function (Builder $q) use ($createdAtCol, $idCol, $cursorTs, $cursorId) {
                    $q->where($createdAtCol, '=', $cursorTs)
                        ->where($idCol, '<', $cursorId);
                });
            } elseif ($legRank > $cursorRank) {
                // This leg is ranked AFTER the cursor's type (ASC order):
                // include every row at the same ts. The ASC tie-break puts
                // higher-rank rows behind lower-rank rows.
                $q->orWhere($createdAtCol, '=', $cursorTs);
            }
            // legRank < cursorRank: equal-ts rows on this leg are all
            // BEFORE the cursor in ASC type-rank order — exclude them.
        });
    }

    /**
     * Apply the full ORDER BY for the active sort mode. Type-rank is
     * fixed per leg so we don't need to emit it in SQL; the PHP merge
     * comparator handles the cross-leg tie-break.
     */
    private function applySort(Builder $query, string $sort): void
    {
        $model = $query->getModel();
        $createdAtCol = $model->qualifyColumn('created_at');
        $idCol = $model->qualifyColumn('id');

        if ($sort === 'most_starred') {
            $query->orderBy('stars_count', 'desc');
        } elseif ($sort === 'most_forked') {
            $query->orderBy('forks_count', 'desc');
        } elseif ($sort === 'relevance') {
            // `_rank` is projected by DiscoverLegBuilder::applyRelevanceRank.
            $query->orderBy('_rank', 'desc');
        }

        $query
            ->orderBy($createdAtCol, 'desc')
            ->orderBy($idCol, 'desc');
    }

    /**
     * Wrap a hydrated row with the sort metadata the merge step needs.
     *
     * `sort_value` is int for stars/forks, float for relevance (ts_rank
     * is a float4), and unused for newest.
     *
     * @return array{type: string, rank: int, row: Model, ts: string, id: int, sort_value: int|float}
     */
    private function wrapRow(string $type, Model $row, string $sort): array
    {
        $sortValue = 0;
        if ($sort === 'most_starred') {
            $sortValue = (int) ($row->stars_count ?? 0);
        } elseif ($sort === 'most_forked') {
            $sortValue = (int) ($row->forks_count ?? 0);
        } elseif ($sort === 'relevance') {
            $sortValue = (float) ($row->_rank ?? 0.0);
        }

        return [
            'type' => $type,
            'rank' => self::TYPE_RANK[$type],
            'row' => $row,
            'ts' => $row->created_at->format('Y-m-d H:i:s'),
            'id' => (int) $row->id,
            'sort_value' => $sortValue,
        ];
    }

    /**
     * Return the comparator that implements the composite order for
     * the active sort mode. Compares two wrapped-row arrays.
     *
     * @return callable(array, array): int
     */
    private function comparator(string $sort): callable
    {
        if ($sort === 'newest') {
            return static function (array $a, array $b): int {
                $cmp = strcmp($b['ts'], $a['ts']); // DESC
                if ($cmp !== 0) {
                    return $cmp;
                }
                $cmp = $a['rank'] <=> $b['rank']; // ASC
                if ($cmp !== 0) {
                    return $cmp;
                }

                return $b['id'] <=> $a['id']; // DESC
            };
        }

        // most_starred / most_forked / relevance: primary sort_value DESC,
        // secondary as above. PHP's spaceship works for both int and float.
        return static function (array $a, array $b): int {
            $cmp = $b['sort_value'] <=> $a['sort_value']; // DESC
            if ($cmp !== 0) {
                return $cmp;
            }
            $cmp = strcmp($b['ts'], $a['ts']); // DESC
            if ($cmp !== 0) {
                return $cmp;
            }
            $cmp = $a['rank'] <=> $b['rank']; // ASC
            if ($cmp !== 0) {
                return $cmp;
            }

            return $b['id'] <=> $a['id']; // DESC
        };
    }

    /**
     * Build the outgoing cursor payload from a wrapped-row entry. The
     * payload shape depends on the sort mode — stars/forks cursors
     * carry `sort_value`, newest cursors do not.
     *
     * @param  array{type: string, row: Model, ts: string, id: int, sort_value: int}  $entry
     * @return array<string, int|string>
     */
    private function cursorPayload(array $entry, string $sort): array
    {
        $payload = [
            'ts' => $entry['ts'],
            'type' => $entry['type'],
            'id' => $entry['id'],
        ];

        if ($sort !== 'newest') {
            $payload['sort_value'] = $entry['sort_value'];
        }

        return $payload;
    }

    /**
     * Build the scalar subquery SQL for `stars_count` on the given
     * model. Used in cursor WHERE clauses for `most_starred` sort
     * because Laravel's `withCount()` alias is only addressable in
     * the SELECT list, not in WHERE.
     */
    private function starsCountSubquery(Model $model): string
    {
        $morphAlias = $model->getMorphClass();
        $table = $model->getTable();
        $primaryKey = $model->getKeyName();

        $grammar = DB::connection()->getQueryGrammar();
        $wrappedTable = $grammar->wrapTable($table);
        $wrappedKey = $grammar->wrap("{$table}.{$primaryKey}");
        $wrappedStars = $grammar->wrapTable('stars');
        $wrappedStarrableType = $grammar->wrap('stars.starrable_type');
        $wrappedStarrableId = $grammar->wrap('stars.starrable_id');
        $wrappedMorphAlias = $grammar->quoteString($morphAlias);

        return "select count(*) from {$wrappedStars} where {$wrappedStarrableType} = {$wrappedMorphAlias} and {$wrappedStarrableId} = {$wrappedKey}";
    }

    /**
     * Build the raw `ts_rank(...)` expression used for relevance-sort
     * cursor WHERE clauses. The expression takes one bound parameter
     * (the search text) and returns the float4 rank for the current row.
     */
    private function tsRankExpression(Model $model): string
    {
        $table = $model->getTable();

        return "ts_rank({$table}.search_vector, plainto_tsquery('english', ?))";
    }

    /**
     * Build the scalar subquery SQL for `forks_count` on the given
     * model. The forks relation is a self-referential hasMany on
     * `forked_origin_id`, so the subquery aliases the table to avoid
     * ambiguous column references, and excludes soft-deleted forks to
     * match Laravel's `withCount('forks')` behaviour on soft-deletable
     * models.
     */
    private function forksCountSubquery(Model $model): string
    {
        $table = $model->getTable();
        $primaryKey = $model->getKeyName();

        $grammar = DB::connection()->getQueryGrammar();
        $wrappedTable = $grammar->wrapTable($table);
        $subAlias = $grammar->wrap('pp_forks_sub');
        $wrappedOrigin = $grammar->wrap('pp_forks_sub.forked_origin_id');
        $wrappedDeletedAt = $grammar->wrap('pp_forks_sub.deleted_at');
        $wrappedOuterKey = $grammar->wrap("{$table}.{$primaryKey}");

        return "select count(*) from {$wrappedTable} as {$subAlias} where {$wrappedOrigin} = {$wrappedOuterKey} and {$wrappedDeletedAt} is null";
    }
}
