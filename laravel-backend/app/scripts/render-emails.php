<?php

/**
 * Phase D email rendering harness — renders each transactional email type
 * through the branded mail layout and writes the HTML to
 * documentation/audits/email-rendering/<date>/.
 *
 * Run: docker exec pushpull-laravel-backend-1 php scripts/render-emails.php
 *
 * Throwaway: delete after Phase D close-out (or keep as a manual visual-check tool).
 */

use App\Models\User;
use App\Notifications\AccountDeletedNotification;
use App\Notifications\AccountDeletionRequestNotification;
use App\Notifications\LoginOtpNotification;
use App\Notifications\ResetPasswordNotification;
use Illuminate\Auth\Notifications\VerifyEmail;

require __DIR__.'/../vendor/autoload.php';

/** @var \Illuminate\Foundation\Application $app */
$app = require_once __DIR__.'/../bootstrap/app.php';
$app->make(Illuminate\Contracts\Console\Kernel::class)->bootstrap();

$outDir = '/var/www/app/storage/app/email-render';
if (! is_dir($outDir)) {
    mkdir($outDir, 0755, true);
}

$user = new User();
$user->id = 1;
$user->name = 'Sam Lifter';
$user->email = 'sam@example.com';

$render = function (string $name, $notification) use ($outDir, $user): void {
    $message = $notification->toMail($user);
    $rendered = $message->render();
    file_put_contents($outDir.'/'.$name.'.html', $rendered);
    echo "wrote $name.html (".strlen($rendered)." bytes)\n";
};

$render('reset-password', new ResetPasswordNotification('fake-reset-token-abc123'));
$render('login-otp', new LoginOtpNotification('123456'));
$render('account-deletion-request', new AccountDeletionRequestNotification('fake-delete-token-xyz789'));
$render('account-deleted', new AccountDeletedNotification());
$render('verify-email', new VerifyEmail());

echo "done — files in $outDir\n";
