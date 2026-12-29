<?php

namespace Tests\Unit\Slug;

use App\Services\Slug\Slugger;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\TestCase;

/**
 * Unit tests for {@see Slugger}.
 *
 * Pure PHP — no database, no Laravel container. The Slugger is a
 * stateless wrapper around `Str::slug` + a reserved-word list + a
 * format regex, so every test instantiates the service directly and
 * asserts return values.
 *
 * Str::slug depends on the `ext-intl` extension for proper unicode
 * transliteration; the dev and test containers have it installed.
 * Tests that assert specific unicode transliteration outputs (e.g.
 * `café` → `cafe`) rely on that extension being present — if the
 * test suite ever runs on an environment without ext-intl those
 * specific assertions will need to be marked as requires-intl.
 */
class SluggerTest extends TestCase
{
    private Slugger $slugger;

    protected function setUp(): void
    {
        parent::setUp();
        $this->slugger = new Slugger();
    }

    // ── slug() normalisation ─────────────────────────────────────────────

    public function test_slugs_ascii_name_with_whitespace(): void
    {
        $this->assertSame('push-up', $this->slugger->slug('Push Up'));
    }

    public function test_lowercases_uppercase_input(): void
    {
        $this->assertSame('bench-press', $this->slugger->slug('BENCH PRESS'));
    }

    public function test_strips_punctuation(): void
    {
        $this->assertSame('whats-up', $this->slugger->slug("What's up?"));
    }

    public function test_collapses_multiple_whitespace(): void
    {
        $this->assertSame('push-up', $this->slugger->slug("Push    Up"));
    }

    public function test_strips_leading_and_trailing_whitespace(): void
    {
        $this->assertSame('push-up', $this->slugger->slug('  Push Up  '));
    }

    public function test_collapses_repeated_dashes_in_input(): void
    {
        // Input with multiple consecutive dashes collapses to one.
        $this->assertSame('a-b', $this->slugger->slug('A---B'));
    }

    public function test_trims_leading_and_trailing_dashes(): void
    {
        $this->assertSame('push-up', $this->slugger->slug('---Push Up---'));
    }

    public function test_transliterates_unicode_accents(): void
    {
        // Requires ext-intl. café → cafe.
        $this->assertSame('cafe-au-lait', $this->slugger->slug('Café au Lait'));
    }

    public function test_returns_empty_string_for_all_emoji_name(): void
    {
        // Pure emojis produce an empty slug after normalisation. The
        // caller (FormRequest layer) is responsible for rejecting this
        // with a 422.
        $this->assertSame('', $this->slugger->slug('🔥💪'));
    }

    public function test_returns_empty_string_for_whitespace_only_name(): void
    {
        $this->assertSame('', $this->slugger->slug('   '));
    }

    public function test_returns_empty_string_for_punctuation_only_name(): void
    {
        // NOTE: Laravel's Str::slug has a default dictionary that maps
        // some symbols to words (e.g. `@` → `at`, `&` → `and`). So a
        // truly-empty-producing input must avoid those characters.
        $this->assertSame('', $this->slugger->slug('?!#$%'));
    }

    public function test_at_symbol_is_transliterated_to_at(): void
    {
        // Document Laravel's default Str::slug behaviour: `@` maps to
        // `at`. This is load-bearing for callers — a username-like
        // input of "dev@example" would slugify to "devatexample", not
        // just "dev". If Laravel ever changes this we need to know.
        $this->assertSame('dev-at-example', $this->slugger->slug('dev@example'));
    }

    public function test_handles_numeric_name(): void
    {
        $this->assertSame('5x5', $this->slugger->slug('5x5'));
    }

    public function test_preserves_hyphenated_input(): void
    {
        $this->assertSame('push-pull-legs', $this->slugger->slug('Push-Pull-Legs'));
    }

    // ── slug() length truncation ─────────────────────────────────────────

    public function test_truncates_long_name_to_max_length(): void
    {
        $name = str_repeat('a', 200);
        $slug = $this->slugger->slug($name);
        $this->assertSame(Slugger::MAX_LENGTH, strlen($slug));
        $this->assertSame(str_repeat('a', 80), $slug);
    }

    public function test_does_not_truncate_name_at_exact_max_length(): void
    {
        $name = str_repeat('a', 80);
        $slug = $this->slugger->slug($name);
        $this->assertSame(80, strlen($slug));
    }

    public function test_does_not_truncate_short_name(): void
    {
        $this->assertSame('hello', $this->slugger->slug('hello'));
    }

    // ── isReserved() ─────────────────────────────────────────────────────

    #[DataProvider('reservedSlugs')]
    public function test_recognises_every_reserved_slug(string $slug): void
    {
        $this->assertTrue($this->slugger->isReserved($slug), "'{$slug}' should be reserved");
    }

    public static function reservedSlugs(): array
    {
        return array_map(fn ($slug) => [$slug], Slugger::RESERVED_SLUGS);
    }

    public function test_non_reserved_slugs_return_false(): void
    {
        $this->assertFalse($this->slugger->isReserved('push-up'));
        $this->assertFalse($this->slugger->isReserved('bench-press'));
        $this->assertFalse($this->slugger->isReserved('my-new-exercise'));
    }

    public function test_reserved_check_is_case_sensitive(): void
    {
        // Slugs are always lowercase from slug(), so the reserved list
        // is only checked against lowercase values.
        $this->assertFalse($this->slugger->isReserved('NEW'));
        $this->assertFalse($this->slugger->isReserved('New'));
    }

    public function test_reserved_check_does_not_match_substring(): void
    {
        // `news` contains `new` but is not reserved.
        $this->assertFalse($this->slugger->isReserved('news'));
        $this->assertFalse($this->slugger->isReserved('edited'));
    }

    public function test_empty_string_is_not_reserved(): void
    {
        $this->assertFalse($this->slugger->isReserved(''));
    }

    // ── isValid() ────────────────────────────────────────────────────────

    public function test_valid_single_character_slug(): void
    {
        $this->assertTrue($this->slugger->isValid('a'));
        $this->assertTrue($this->slugger->isValid('5'));
    }

    public function test_valid_multi_character_slug(): void
    {
        $this->assertTrue($this->slugger->isValid('push-up'));
        $this->assertTrue($this->slugger->isValid('5x5-strong-lifts'));
    }

    public function test_valid_all_digits_slug(): void
    {
        $this->assertTrue($this->slugger->isValid('12345'));
    }

    public function test_valid_at_max_length(): void
    {
        $this->assertTrue($this->slugger->isValid(str_repeat('a', Slugger::MAX_LENGTH)));
    }

    public function test_invalid_empty_slug(): void
    {
        $this->assertFalse($this->slugger->isValid(''));
    }

    public function test_invalid_slug_over_max_length(): void
    {
        $this->assertFalse($this->slugger->isValid(str_repeat('a', Slugger::MAX_LENGTH + 1)));
    }

    public function test_invalid_slug_with_leading_dash(): void
    {
        $this->assertFalse($this->slugger->isValid('-push-up'));
    }

    public function test_invalid_slug_with_trailing_dash(): void
    {
        $this->assertFalse($this->slugger->isValid('push-up-'));
    }

    public function test_invalid_slug_with_consecutive_dashes(): void
    {
        $this->assertFalse($this->slugger->isValid('push--up'));
    }

    public function test_invalid_slug_with_uppercase(): void
    {
        $this->assertFalse($this->slugger->isValid('Push-Up'));
    }

    public function test_invalid_slug_with_whitespace(): void
    {
        $this->assertFalse($this->slugger->isValid('push up'));
    }

    public function test_invalid_slug_with_underscore(): void
    {
        $this->assertFalse($this->slugger->isValid('push_up'));
    }

    public function test_invalid_slug_with_unicode(): void
    {
        $this->assertFalse($this->slugger->isValid('café'));
    }

    public function test_invalid_slug_with_slash(): void
    {
        $this->assertFalse($this->slugger->isValid('push/up'));
    }

    public function test_invalid_slug_with_dot(): void
    {
        $this->assertFalse($this->slugger->isValid('push.up'));
    }

    // ── round-trip slug() → isValid() ────────────────────────────────────

    public function test_slug_output_is_always_valid_or_empty(): void
    {
        // Property: for any input, either slug() returns "" (the
        // caller's empty-input signal) or isValid() accepts the
        // result. This is the load-bearing contract between slug()
        // and the HasSlug trait's safety-net guard.
        $inputs = [
            'Push Up',
            'BENCH PRESS',
            "What's up?",
            'Push-Pull-Legs',
            '5x5 Strong Lifts',
            str_repeat('a', 200),
            'Café au Lait',
            '---Hello---',
        ];
        foreach ($inputs as $name) {
            $slug = $this->slugger->slug($name);
            if ($slug === '') {
                // Allowed — the empty-input contract.
                continue;
            }
            $this->assertTrue(
                $this->slugger->isValid($slug),
                "slug() produced an invalid slug '{$slug}' from input '{$name}'"
            );
        }
    }
}
