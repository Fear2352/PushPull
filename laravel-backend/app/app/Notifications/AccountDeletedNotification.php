<?php

namespace App\Notifications;

use Illuminate\Bus\Queueable;
use Illuminate\Notifications\Messages\MailMessage;
use Illuminate\Notifications\Notification;

/**
 * Final receipt email — "your account has been deleted".
 *
 * Sent inside the cascade transaction in
 * `DeleteAccountController::confirm`, immediately before the user row
 * is removed (the row's `email` column is wiped at that point). The
 * placement matters: send after every cascade step has succeeded so a
 * mid-cascade rollback does not leave the user with a misleading
 * receipt for an account that still exists.
 *
 * Default Laravel `MailMessage` Markdown layout. Branded templates land
 * in the `two_factor_auth.md` rollout.
 */
class AccountDeletedNotification extends Notification
{
    use Queueable;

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
            ->subject('Your Push-Pull account has been deleted')
            ->greeting('Hello,')
            ->line('Your Push-Pull account and all associated data have been permanently deleted.')
            ->line('If you ever want to come back, you are welcome to register a new account at any time.')
            ->line('Thank you for using Push-Pull.')
            ->salutation('Regards, Push-Pull');
    }
}
