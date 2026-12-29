<?php

namespace App\Console\Commands;

use App\Models\RepoSlugHistory;
use Illuminate\Console\Command;
use Illuminate\Support\Facades\Log;

class PurgeSlugHistory extends Command
{
    protected $signature = 'slug-history:purge {--dry-run : Count rows that would be purged without deleting}';

    protected $description = 'Delete superseded repo_slug_history rows older than the configured retention window';

    /**
     * Polymorphic repo_type → owning table map. Matches
     * SlugRedirectService::URL_SEGMENT keys and HasSlug::repoSlugType()
     * values. Keeping a separate query per type lets the correlated
     * subquery point at the correct repo table without a UNION.
     */
    private const REPO_TABLES = [
        'exercise' => 'exercises',
        'bundle'   => 'exercise_bundles',
        'workout'  => 'workouts',
        'program'  => 'programs',
    ];

    public function handle(): int
    {
        $retention = (int) config('pushpull.slug_history_retention_months', 6);
        $cutoff = now()->subMonths($retention);
        $dryRun = (bool) $this->option('dry-run');

        $purgedTotal = 0;

        foreach (self::REPO_TABLES as $type => $table) {
            $query = RepoSlugHistory::query()
                ->where('repo_type', $type)
                ->where('created_at', '<', $cutoff)
                ->whereNotExists(function ($q) use ($table) {
                    $q->from($table)
                        ->whereColumn($table . '.id', 'repo_slug_history.repo_id')
                        ->whereColumn($table . '.slug', 'repo_slug_history.old_slug');
                });

            $purgedTotal += $dryRun ? $query->count() : $query->delete();
        }

        Log::info('slug-history:purge', [
            'purged_count' => $purgedTotal,
            'retention_months' => $retention,
            'dry_run' => $dryRun,
        ]);

        $this->info(
            ($dryRun ? 'Would purge ' : 'Purged ')
            . "{$purgedTotal} superseded slug history row(s)"
            . " older than {$retention} month(s)."
        );

        return Command::SUCCESS;
    }
}
