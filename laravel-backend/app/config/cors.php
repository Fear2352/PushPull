<?php

return [

    /*
    |--------------------------------------------------------------------------
    | Cross-Origin Resource Sharing (CORS) Configuration
    |--------------------------------------------------------------------------
    |
    | The PushPull API is a closed API — only callable from push-pull.dev
    | browsers via CORS. This is the primary CORS enforcement layer.
    | Nginx provides defense-in-depth by blocking unknown origins before
    | requests reach PHP.
    |
    */

    'paths' => ['*'],

    'allowed_methods' => ['GET', 'POST', 'PUT', 'DELETE', 'OPTIONS'],

    'allowed_origins' => (function () {
        $raw = (string) env('CORS_ALLOWED_ORIGINS', 'https://push-pull.dev');
        if (trim($raw) === '') {
            $raw = 'https://push-pull.dev';
        }

        return array_values(array_filter(array_map('trim', explode(',', $raw))));
    })(),

    'allowed_origins_patterns' => [],

    'allowed_headers' => ['Content-Type', 'X-Requested-With', 'Authorization', 'Accept', 'X-XSRF-TOKEN', 'Idempotency-Key'],

    'exposed_headers' => [],

    'max_age' => 0,

    'supports_credentials' => true,

];
