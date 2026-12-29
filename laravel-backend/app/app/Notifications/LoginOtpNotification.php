<?php

namespace App\Notifications;

use Illuminate\Bus\Queueable;
use Illuminate\Notifications\Messages\MailMessage;
use Illuminate\Notifications\Notification;

/**
 * Login OTP email — carries the raw 6-digit code.
 *
 * The DB stores `Hash::make($code)`; this notification is the only
 * surface that ever sees the raw value. Sent at most once every
 * `progressive:auth` rate-limit window (5/min per IP — see
 * `RateLimitTier::LIMITS['auth']`) and superseded by the next issue
 * (the primary key on `email_otp_tokens.email` makes re-issuance an
 * upsert).
 *
 * Two-Factor Auth Phase B (2026-04-25).
 */
class LoginOtpNotification extends Notification
{
    use Queueable;

    public function __construct(public readonly string $code)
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
        return (new MailMessage)
            ->subject('Your Push-Pull login code')
            ->greeting('Hello,')
            ->line('Your login code is:')
            ->line('**'.$this->code.'**')
            ->line('This code will expire in 10 minutes.')
            ->line('If you did not attempt to log in, ignore this email and consider changing your password.')
            ->salutation('Regards, Push-Pull');
    }
}
