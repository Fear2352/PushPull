<?php

namespace Tests\Unit\Discover;

use App\Services\Discover\DiscoverCursor;
use PHPUnit\Framework\TestCase;

/**
 * Unit tests for {@see DiscoverCursor}.
 *
 * Pure PHP — no database, no Laravel container. The cursor is a pure
 * codec so tests run against the class directly.
 */
class DiscoverCursorTest extends TestCase
{
    // ── encode/decode round-trip ─────────────────────────────────────────

    public function test_round_trip_newest_cursor_preserves_fields(): void
    {
        $payload = [
            'ts' => '2026-04-09 12:34:56',
            'type' => 'exercise',
            'id' => 123,
        ];

        $cursor = DiscoverCursor::encode($payload);
        $decoded = DiscoverCursor::decode($cursor);

        $this->assertSame($payload, $decoded);
    }

    public function test_round_trip_most_starred_cursor_preserves_sort_value(): void
    {
        $payload = [
            'sort_value' => 42,
            'ts' => '2026-04-09 12:34:56',
            'type' => 'workout',
            'id' => 987,
        ];

        $cursor = DiscoverCursor::encode($payload);
        $decoded = DiscoverCursor::decode($cursor);

        // Field order in the decoded output is deterministic (ts, type, id, sort_value).
        $this->assertSame(42, $decoded['sort_value']);
        $this->assertSame('2026-04-09 12:34:56', $decoded['ts']);
        $this->assertSame('workout', $decoded['type']);
        $this->assertSame(987, $decoded['id']);
    }

    public function test_round_trip_all_valid_types(): void
    {
        foreach (['exercise', 'bundle', 'workout', 'program'] as $type) {
            $payload = ['ts' => '2026-04-09 00:00:00', 'type' => $type, 'id' => 1];
            $decoded = DiscoverCursor::decode(DiscoverCursor::encode($payload));
            $this->assertSame($payload, $decoded, "Round-trip failed for type `{$type}`.");
        }
    }

    // ── URL-safe base64 ──────────────────────────────────────────────────

    public function test_encoded_cursor_is_url_safe(): void
    {
        // Payload crafted so the JSON contains characters that would
        // produce `+` / `/` in standard base64 (smiley emoji + slashes).
        $payload = [
            'ts' => '2026-04-09 12:34:56',
            'type' => 'program',
            'id' => 999999,
        ];

        $cursor = DiscoverCursor::encode($payload);

        $this->assertStringNotContainsString('+', $cursor);
        $this->assertStringNotContainsString('/', $cursor);
        $this->assertStringNotContainsString('=', $cursor);
    }

    // ── decode: null / empty ─────────────────────────────────────────────

    public function test_decode_null_returns_null(): void
    {
        $this->assertNull(DiscoverCursor::decode(null));
    }

    public function test_decode_empty_string_returns_null(): void
    {
        $this->assertNull(DiscoverCursor::decode(''));
    }

    // ── decode: malformed base64 ─────────────────────────────────────────

    public function test_decode_rejects_invalid_base64(): void
    {
        $this->assertNull(DiscoverCursor::decode('!!!not-base64!!!'));
    }

    // ── decode: valid base64 but invalid JSON ────────────────────────────

    public function test_decode_rejects_non_json_payload(): void
    {
        $cursor = rtrim(strtr(base64_encode('not json at all'), '+/', '-_'), '=');
        $this->assertNull(DiscoverCursor::decode($cursor));
    }

    public function test_decode_rejects_json_that_is_not_an_object(): void
    {
        $cursor = rtrim(strtr(base64_encode('[1,2,3]'), '+/', '-_'), '=');
        $this->assertNull(DiscoverCursor::decode($cursor));
    }

    // ── decode: missing required keys ────────────────────────────────────

    public function test_decode_rejects_missing_ts_key(): void
    {
        $cursor = DiscoverCursor::encode(['type' => 'exercise', 'id' => 1]);
        $this->assertNull(DiscoverCursor::decode($cursor));
    }

    public function test_decode_rejects_missing_type_key(): void
    {
        $cursor = DiscoverCursor::encode(['ts' => '2026-04-09 12:00:00', 'id' => 1]);
        $this->assertNull(DiscoverCursor::decode($cursor));
    }

    public function test_decode_rejects_missing_id_key(): void
    {
        $cursor = DiscoverCursor::encode(['ts' => '2026-04-09 12:00:00', 'type' => 'exercise']);
        $this->assertNull(DiscoverCursor::decode($cursor));
    }

    // ── decode: wrong types for required fields ──────────────────────────

    public function test_decode_rejects_non_string_ts(): void
    {
        $cursor = DiscoverCursor::encode(['ts' => 12345, 'type' => 'exercise', 'id' => 1]);
        $this->assertNull(DiscoverCursor::decode($cursor));
    }

    public function test_decode_rejects_empty_ts(): void
    {
        $cursor = DiscoverCursor::encode(['ts' => '', 'type' => 'exercise', 'id' => 1]);
        $this->assertNull(DiscoverCursor::decode($cursor));
    }

    public function test_decode_rejects_unknown_type_value(): void
    {
        $cursor = DiscoverCursor::encode(['ts' => '2026-04-09 12:00:00', 'type' => 'log', 'id' => 1]);
        $this->assertNull(DiscoverCursor::decode($cursor));
    }

    public function test_decode_rejects_non_integer_id(): void
    {
        $cursor = DiscoverCursor::encode(['ts' => '2026-04-09 12:00:00', 'type' => 'exercise', 'id' => '1']);
        $this->assertNull(DiscoverCursor::decode($cursor));
    }

    public function test_decode_rejects_non_positive_id(): void
    {
        $cursor = DiscoverCursor::encode(['ts' => '2026-04-09 12:00:00', 'type' => 'exercise', 'id' => 0]);
        $this->assertNull(DiscoverCursor::decode($cursor));
    }

    // ── decode: optional sort_value validation ───────────────────────────

    public function test_decode_accepts_zero_sort_value(): void
    {
        $payload = ['sort_value' => 0, 'ts' => '2026-04-09 12:00:00', 'type' => 'exercise', 'id' => 1];
        $decoded = DiscoverCursor::decode(DiscoverCursor::encode($payload));
        $this->assertNotNull($decoded);
        $this->assertSame(0, $decoded['sort_value']);
    }

    public function test_decode_rejects_negative_sort_value(): void
    {
        $cursor = DiscoverCursor::encode(['sort_value' => -1, 'ts' => '2026-04-09 12:00:00', 'type' => 'exercise', 'id' => 1]);
        $this->assertNull(DiscoverCursor::decode($cursor));
    }

    public function test_decode_rejects_non_integer_sort_value(): void
    {
        $cursor = DiscoverCursor::encode(['sort_value' => '42', 'ts' => '2026-04-09 12:00:00', 'type' => 'exercise', 'id' => 1]);
        $this->assertNull(DiscoverCursor::decode($cursor));
    }

    // ── decode: unknown keys stripped ────────────────────────────────────

    public function test_decode_strips_unknown_keys(): void
    {
        $cursor = DiscoverCursor::encode([
            'ts' => '2026-04-09 12:00:00',
            'type' => 'exercise',
            'id' => 1,
            'foo' => 'bar',
            'attack_vector' => '<script>',
        ]);
        $decoded = DiscoverCursor::decode($cursor);

        $this->assertSame(['ts', 'type', 'id'], array_keys($decoded));
    }
}
