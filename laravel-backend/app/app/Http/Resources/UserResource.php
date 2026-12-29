<?php

namespace App\Http\Resources;

use Illuminate\Http\Request;
use Illuminate\Http\Resources\Json\JsonResource;

class UserResource extends JsonResource
{
    public function toArray(Request $request): array
    {
        return [
            'id' => $this->id,
            'username' => $this->username,
            'email' => $this->email,
            'email_verified_at' => $this->email_verified_at,
            'bio' => $this->bio,
            'created_at' => $this->created_at,
            // Two-Factor Auth Phase B (2026-04-25). Only ever rendered
            // for the authenticated self (this resource is never reached
            // via public profile routes — those use UserProfileResource),
            // so exposing the bit doesn't leak whether an arbitrary user
            // has 2FA enabled. The settings/security UI reads it to set
            // the toggle's initial state without an extra round trip.
            'email_otp_enabled' => (bool) $this->email_otp_enabled,
            // Two-Factor Auth Phase C (2026-04-25). `true` only when the
            // user has finished TOTP setup — `setup-start` alone does
            // not flip this. The Settings 2FA panel uses it to decide
            // between "Set up authenticator" vs. "Disable / Regenerate
            // recovery codes" rendering. The raw timestamp is collapsed
            // to a boolean so we don't leak setup time, and the secret
            // is never exposed.
            'two_factor_confirmed' => $this->two_factor_confirmed_at !== null,
        ];
    }
}
