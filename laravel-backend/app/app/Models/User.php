<?php

namespace App\Models;

use App\Notifications\ResetPasswordNotification;
use Illuminate\Contracts\Auth\CanResetPassword;
use Illuminate\Contracts\Auth\MustVerifyEmail;
use Illuminate\Database\Eloquent\Factories\HasFactory;
use Illuminate\Database\Eloquent\Relations\HasMany;
use Illuminate\Foundation\Auth\User as Authenticatable;
use Illuminate\Notifications\Notifiable;

class User extends Authenticatable implements CanResetPassword, MustVerifyEmail
{
    /** @use HasFactory<\Database\Factories\UserFactory> */
    use HasFactory, Notifiable;

    /**
     * Route the password-reset email through our custom notification so
     * the URL points at the Next.js frontend (`push-pull.dev`) rather
     * than Laravel's default `APP_URL` (`api.push-pull.dev` — which has
     * no React page at `/reset-password`).
     */
    public function sendPasswordResetNotification($token): void
    {
        $this->notify(new ResetPasswordNotification($token));
    }

    public function getEmailForPasswordReset(): string
    {
        return $this->email;
    }

    protected $fillable = [
        'username',
        'email',
        'password',
        'bio',
        'terms_accepted_at',
    ];

    protected $hidden = [
        'password',
    ];

    protected function casts(): array
    {
        return [
            'email_verified_at' => 'datetime',
            'terms_accepted_at' => 'datetime',
            'password' => 'hashed',
            // Two-Factor Auth Phase B (2026-04-25). Postgres returns
            // booleans natively; the cast is here for parity with
            // future SQLite/MySQL parity tests and so `bool` flows
            // through any future JSON serializers without surprise.
            'email_otp_enabled' => 'boolean',
            // Two-Factor Auth Phase C (2026-04-25). The TOTP secret is
            // encrypted at rest via Laravel's app-key-derived cipher.
            // The model attribute holds the plaintext (base32) secret;
            // the DB column holds the ciphertext. Eloquent transparently
            // encrypts on write and decrypts on read.
            'two_factor_secret' => 'encrypted',
            'two_factor_confirmed_at' => 'datetime',
        ];
    }

    public function followers(): HasMany
    {
        return $this->hasMany(Follow::class, 'following_id');
    }

    public function following(): HasMany
    {
        return $this->hasMany(Follow::class, 'follower_id');
    }

    // ── Repo relations used by scoped route-model binding ─────────
    //
    // The R2 repo-slug rework uses `{user:username}/{type:slug}` route
    // parameters with `->scopeBindings()`. Laravel's scope binding
    // resolver calls `$user->{relation}()` where `relation` is the
    // plural child parameter name — so for `{exercise:slug}` under
    // `{user:username}` it calls `$user->exercises()`. Expose these
    // relations so every scoped route can resolve its child repo.
    //
    // The relations filter by `created_by = user.id`, matching the
    // partial `UNIQUE(created_by, slug)` index so the slug lookup
    // uses the index directly.

    public function exercises(): HasMany
    {
        return $this->hasMany(Exercise::class, 'created_by');
    }

    /**
     * Route-scope binding relation for {bundle:slug} — named after
     * the route parameter (`bundle`) rather than the model
     * (`ExerciseBundle`) because Laravel derives the relation method
     * name from the route parameter. Paired with the URL segment
     * `exercise-bundles` in routes/api.php.
     */
    public function bundles(): HasMany
    {
        return $this->hasMany(ExerciseBundle::class, 'created_by');
    }

    public function workouts(): HasMany
    {
        return $this->hasMany(Workout::class, 'created_by');
    }

    public function programs(): HasMany
    {
        return $this->hasMany(Program::class, 'created_by');
    }
}
