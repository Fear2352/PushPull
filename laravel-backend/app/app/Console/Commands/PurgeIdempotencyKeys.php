<?php

namespace App\Console\Commands;

use Illuminate\Console\Command;
use Illuminate\Support\Facades\DB;

class PurgeIdempotencyKeys extends Command
{
    protected $signature = 'idempotency:purge';

    protected $description = 'Delete idempotency keys older than 24 hours';

    public function handle(): int
    {
        $deleted = DB::table('idempotency_keys')
            ->where('created_at', '<', now()->subDay())
            ->delete();

        $this->info("Purged {$deleted} expired idempotency key(s).");

        return Command::SUCCESS;
    }
}
