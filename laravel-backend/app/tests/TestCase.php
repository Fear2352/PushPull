<?php

namespace Tests;

use Illuminate\Foundation\Testing\TestCase as BaseTestCase;

abstract class TestCase extends BaseTestCase
{
    /**
     * Default headers attached to every test request.
     *
     * Sanctum's `EnsureFrontendRequestsAreStateful` middleware uses the
     * `Referer` header (NOT `Host`) to decide whether to set up a session
     * store on the request. The matching list comes from
     * `config('sanctum.stateful')` — phpunit.xml sets that to
     * `localhost,127.0.0.1` for tests, so we send a `Referer` of
     * `http://localhost` here. Without this, any controller that calls
     * `$request->session()->...` (login, logout, password change) crashes
     * with "Session store not set on request."
     */
    protected function setUp(): void
    {
        parent::setUp();

        $this->withHeaders([
            'Referer' => 'http://localhost',
        ]);
    }
}
