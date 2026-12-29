<?php

namespace Database\Seeders;

use App\Models\Follow;
use App\Models\User;
use Illuminate\Database\Seeder;
use Illuminate\Support\Facades\Hash;

/**
 * Dev user seeder.
 *
 * Creates a small set of fully-formed users so the social/profile features
 * built in frontend Phase 8 have data to render against locally:
 *
 *   - alice  → verified, has bio, follows bob and carol
 *   - bob    → verified, has bio, follows alice
 *   - carol  → verified, NO bio (exercises the "no bio yet" UI path)
 *   - dave   → UNVERIFIED (exercises the verification gate / 403 paths)
 *
 * All four share the password `password` so they're trivial to log into
 * during local manual QA. They are NOT used by feature tests — those use
 * `User::factory()` with explicit state. The seeder only runs against the
 * dev database (`php artisan migrate:fresh --seed` or `db:seed`).
 *
 * If you add more dev users, prefer giving them obvious test names so it's
 * clear at a glance which users are scaffolding vs production accounts.
 */
class UserSeeder extends Seeder
{
    public function run(): void
    {
        $alice = User::create([
            'username' => 'alice',
            'email' => 'alice@example.com',
            'password' => Hash::make('password'),
            'email_verified_at' => now(),
            'bio' => 'Powerlifter, into hypertrophy programming. Coffee, dogs, and 3-day full-body splits.',
        ]);

        $bob = User::create([
            'username' => 'bob',
            'email' => 'bob@example.com',
            'password' => Hash::make('password'),
            'email_verified_at' => now(),
            'bio' => 'Strength coach. Believes everyone needs more zone-2 cardio than they think.',
        ]);

        $carol = User::create([
            'username' => 'carol',
            'email' => 'carol@example.com',
            'password' => Hash::make('password'),
            'email_verified_at' => now(),
            'bio' => null,
        ]);

        // Unverified — useful for manually testing the verification gate
        // and the 403 responses on guarded routes.
        User::create([
            'username' => 'dave',
            'email' => 'dave@example.com',
            'password' => Hash::make('password'),
            'email_verified_at' => null,
            'bio' => null,
        ]);

        // Follow graph: alice ↔ bob (mutual), alice → carol (one-way).
        // Use direct inserts (not the controller) so the seeder is idempotent
        // when re-run on a fresh DB and doesn't trip the firstOrCreate path.
        Follow::create(['follower_id' => $alice->id, 'following_id' => $bob->id]);
        Follow::create(['follower_id' => $alice->id, 'following_id' => $carol->id]);
        Follow::create(['follower_id' => $bob->id, 'following_id' => $alice->id]);
    }
}
