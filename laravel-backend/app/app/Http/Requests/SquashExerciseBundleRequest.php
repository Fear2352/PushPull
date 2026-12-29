<?php

namespace App\Http\Requests;

use Illuminate\Foundation\Http\FormRequest;

/**
 * Squash a linear range of exercise bundle commits.
 *
 * Ownership note (Phase H.3.7): squash only rewrites the caller's own
 * bundle history — cross-owner content is impossible here because
 * the range lives on a bundle the caller already owns. The H.3
 * auto-fork pre-flight is therefore out-of-scope for this endpoint.
 */
class SquashExerciseBundleRequest extends FormRequest
{
    public function authorize(): bool
    {
        return true;
    }

    public function rules(): array
    {
        return [
            'from_commit_id' => ['required', 'integer'],
            'to_commit_id' => ['required', 'integer'],
        ];
    }
}
