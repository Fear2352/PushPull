<?php

namespace App\Notifications;

use Illuminate\Bus\Queueable;
use Illuminate\Notifications\Messages\MailMessage;
use Illuminate\Notifications\Notification;

/**
 * Password-reset email.
 *
 * Carries the raw token (the DB stores the hash) embedded in the frontend
 * URL. The frontend reads `token` + `email` from the query string and
 * POSTs them to `/auth/reset-password` to complete the reset.
 *
 * Extends Laravel's generic Notification rather than the stock
 * `Illuminate\Auth\Notifications\ResetPassword` because that class
 * builds a URL under `APP_URL` (our API host, `api.push-pull.dev`) and
 * there is no React page at that origin. We build against `config('app.frontend_url')`
 * instead.
 */
class ResetPasswordNotification extends Notification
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
        $url = $frontend.'/reset-password?token='.$this->token.'&email='.urlencode($email);

        return (new MailMessage)
            ->subject('Reset your Push-Pull password')
            ->greeting('Hello,')
            ->line('You are receiving this email because we received a password reset request for your account.')
            ->action('Reset Password', $url)
            ->line('This password reset link will expire in 60 minutes.')
            ->line('If you did not request a password reset, no further action is required.')
            ->salutation('Regards, Push-Pull');
    }
}
