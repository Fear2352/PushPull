<?php

namespace App\Services\Discover;

/**
 * Pure encode/decode helper for the `/discover` opaque cursor.
 *
 * The cursor is base64url-encoded JSON carrying the composite ordering
 * fields of the last row on the previous page. It has two shapes:
 *
 * - Newest sort  → `{ ts: string, type: string, id: int }`
 * - Stars/forks  → `{ sort_value: int, ts: string, type: string, id: int }`
 * - Relevance    → `{ sort_value: float, ts: string, type: string, id: int }`
 *
 * `ts` is formatted `Y-m-d H:i:s` (second precision matches Laravel's
 * default `timestamps()` columns — verified against the live Postgres
 * schema during implementation). `type` is one of the
 * {@see self::VALID_TYPES} enum values. `id` is the row's integer PK.
 * `sort_value` is the derived `stars_count` or `forks_count` integer.
 *
 * Decoding is fail-safe: malformed base64, non-JSON payloads, or
 * payloads with a wrong shape all return `null`, and the paginator
 * treats null as "start from the first page". Bad cursors never throw.
 */
final class DiscoverCursor
{
    public const VALID_TYPES = ['exercise', 'bundle', 'workout', 'program'];

    /**
     * Encode a cursor payload as a base64url string.
     *
     * The caller is responsible for building a valid payload (one of
     * the two shapes documented above). No defensive validation here
     * because the paginator is the only producer.
     *
     * @param  array<string, int|string>  $payload
     */
    public static function encode(array $payload): string
    {
        $json = json_encode($payload, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE);

        return rtrim(strtr(base64_encode($json), '+/', '-_'), '=');
    }

    /**
     * Decode a base64url cursor string into a validated payload.
     *
     * Returns `null` for any of: a null/empty input, base64 that fails
     * to decode, JSON that fails to parse, or a payload whose shape
     * does not match either of the two supported forms.
     *
     * @return array<string, int|string>|null
     */
    public static function decode(?string $cursor): ?array
    {
        if ($cursor === null || $cursor === '') {
            return null;
        }

        // Pad the base64url input back to standard base64 length before decoding.
        $padded = strtr($cursor, '-_', '+/');
        $padded .= str_repeat('=', (4 - strlen($padded) % 4) % 4);

        $json = base64_decode($padded, true);
        if ($json === false) {
            return null;
        }

        $data = json_decode($json, true);
        if (!is_array($data)) {
            return null;
        }

        // Required keys for every cursor shape.
        if (!isset($data['ts'], $data['type'], $data['id'])) {
            return null;
        }

        if (!is_string($data['ts']) || $data['ts'] === '') {
            return null;
        }
        if (!is_string($data['type']) || !in_array($data['type'], self::VALID_TYPES, true)) {
            return null;
        }
        if (!is_int($data['id']) || $data['id'] <= 0) {
            return null;
        }

        // Optional sort_value (present for stars/forks/relevance cursors).
        // Stars/forks are integers; ts_rank is a float — accept either.
        if (array_key_exists('sort_value', $data)) {
            if (!is_int($data['sort_value']) && !is_float($data['sort_value'])) {
                return null;
            }
            if ($data['sort_value'] < 0) {
                return null;
            }
        }

        // Drop any unknown keys — the shape is closed.
        $out = [
            'ts' => $data['ts'],
            'type' => $data['type'],
            'id' => $data['id'],
        ];
        if (array_key_exists('sort_value', $data)) {
            $out['sort_value'] = $data['sort_value'];
        }

        return $out;
    }
}
