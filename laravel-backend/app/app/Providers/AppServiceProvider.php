<?php

namespace App\Providers;

use App\Models\Exercise;
use App\Models\ExerciseBundle;
use App\Models\Program;
use App\Models\UserActiveProgram;
use App\Models\Workout;
use App\Policies\ActiveProgramPolicy;
use Illuminate\Auth\Notifications\VerifyEmail;
use Illuminate\Cache\RateLimiting\Limit;
use Illuminate\Database\Eloquent\Relations\Relation;
use Illuminate\Http\Request;
use Illuminate\Notifications\Messages\MailMessage;
use Illuminate\Support\Facades\Gate;
use Illuminate\Support\Facades\RateLimiter;
use Illuminate\Support\ServiceProvider;

class AppServiceProvider extends ServiceProvider
{
    /**
     * Register any application services.
     */
    public function register(): void
    {
        //
    }

    /**
     * Bootstrap any application services.
     */
    public function boot(): void
    {
        Gate::policy(UserActiveProgram::class, ActiveProgramPolicy::class);

        Relation::enforceMorphMap([
            'exercise' => Exercise::class,
            'exercise_bundle' => ExerciseBundle::class,
            'workout' => Workout::class,
            'program' => Program::class,
        ]);

        $this->registerRateLimiters();
        $this->brandEmailVerification();
    }

    /**
     * Override the stock VerifyEmail notification copy so the salutation
     * matches the rest of the brand ("Push-Pull" instead of `config('app.name')`,
     * which is currently the unhyphenated "PushPull"). Two-Factor Auth Phase D.
     */
    private function brandEmailVerification(): void
    {
        VerifyEmail::toMailUsing(function (mixed $notifiable, string $url): MailMessage {
            return (new MailMessage)
                ->subject('Verify your Push-Pull email')
                ->greeting('Hello,')
                ->line('Please confirm your email address to finish setting up your Push-Pull account.')
                ->action('Verify email address', $url)
                ->line('If you did not create a Push-Pull account, no further action is required.')
                ->salutation('Regards, Push-Pull');
        });
    }

    /**
     * Named rate limiters for the built-in `throttle:name` middleware.
     *
     * The live code paths use the custom ProgressiveThrottle middleware
     * (`progressive:auto` on the api group, `progressive:auth` on the auth
     * routes). Progressive reads its limits from {@see RateLimitTier::LIMITS}
     * and provides the X-RateLimit-Tier header the frontend rate-limit store
     * parses. The registrations below are dead code as of Phase 2.1 of
     * `documentation/reaudits/reaudit_features_01_09_implementation_plan.md`,
     * but are kept as a safety net so a stray `throttle:<name>` on a new
     * route still resolves to a sensible per-minute cap (matching the tier-0
     * column of RateLimitTier::LIMITS) rather than 500ing on an undefined
     * limiter name.
     *
     * See documentation/infrastructure/security_architecture.md → Rate limiting.
     */
    private function registerRateLimiters(): void
    {
        RateLimiter::for('api_read', static fn (Request $r) => Limit::perMinute(120)
            ->by($r->user()?->id ?: $r->ip()));

        RateLimiter::for('api_write', static fn (Request $r) => Limit::perMinute(40)
            ->by($r->user()?->id ?: $r->ip()));

        RateLimiter::for('auth', static fn (Request $r) => Limit::perMinute(5)->by($r->ip()));

        RateLimiter::for('autocomplete', static fn (Request $r) => Limit::perMinute(300)
            ->by($r->user()?->id ?: $r->ip()));
    }
}
