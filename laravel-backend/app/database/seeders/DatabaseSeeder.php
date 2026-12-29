<?php

namespace Database\Seeders;

use Illuminate\Database\Console\Seeds\WithoutModelEvents;
use Illuminate\Database\Seeder;

class DatabaseSeeder extends Seeder
{
    use WithoutModelEvents;

    /**
     * Seed the application's database for local development.
     *
     * Order matters: lookups (visibility types, muscles, categories,
     * block types) must exist before any user-owned content can be
     * inserted. UserSeeder runs second so the dev users are present
     * for manual QA of the social/profile features. Test code does
     * NOT call this seeder — feature tests use `User::factory()` with
     * explicit state via `RefreshDatabase`.
     */
    public function run(): void
    {
        $this->call(LookupSeeder::class);
        $this->call(UserSeeder::class);
    }
}
