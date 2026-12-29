<?php

namespace App\Notifications;

use Illuminate\Bus\Queueable;
use Illuminate\Notifications\Messages\MailMessage;
use Illuminate\Notifications\Notification;

/**
 * Account-deletion confirmation email.
 *
 * Carries the raw token (the DB stores the hash) embedded in the
 * frontend URL. The frontend's `/settings/account/confirm-delete` page
 * reads `token` + `email` from the query string and POSTs them to
 * `/api/user/me/delete-confirm` to fire the cascade.
 *
 * Built against `config('app.frontend_url')` rather than `APP_URL`
 * (`api.push-pull.dev`) — same rationale as `ResetPasswordNotification`.
 *
 * Default Laravel `MailMessage` Markdown layout — branded HTML
 * templates are deferred to the `two_factor_auth.md` rollout, which
 * brands all email types together.
 */
class AccountDeletionRequestNotification extends Notification
{
    use Queueable;

    public function __construct(public readonly string $token)
    {
    }

    /**
     * @return array<int, string>
     */
    public function via(mixed $notifiable): array
    {
        return ['mail'];
    }

    public function toMail(mixed $notifiable): MailMessage
    {
        $frontend = rtrim((string) config('app.frontend_url', 'https://push-pull.dev'), '/');
        $email = (string) $notifiable->getEmailForPasswordReset();
        $url = $frontend.'/settings/account/confirm-delete?token='.$this->token.'&email='.urlencode($email);

        return (new MailMessage)
            ->subject('Confirm account deletion — Push-Pull')
            ->greeting('Hello,')
            ->line('You requested permanent deletion of your Push-Pull account.')
            ->line('This link will permanently delete your account, all your assets (exercises, bundles, workouts, programs), and all your workout logs. **This cannot be undone.**')
            ->action('Confirm permanent deletion', $url)
            ->line('This link will expire in 30 minutes.')
            ->line('If you did not request deletion, you can safely ignore this email — your account stays intact. Consider changing your password as a precaution.')
            ->salutation('Regards, Push-Pull');
    }
}
