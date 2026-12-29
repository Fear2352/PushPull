<?php

namespace Tests\Feature;

use Tests\TestCase;

/**
 * Smoke test confirming the framework boots and the health endpoint
 * responds. Replaces the original test (which called `GET /` — a route
 * that does not exist because `bootstrap/app.php` configures
 * `apiPrefix: ''` and never registers a root web route).
 *
 * The `/up` endpoint is configured in `bootstrap/app.php` via
 * `health: '/up'` and is the canonical Laravel health check.
 */
class ExampleTest extends TestCase
{
    public function test_health_endpoint_responds(): void
    {
        $response = $this->get('/up');

        $response->assertStatus(200);
    }
}
