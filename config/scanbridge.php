<?php

declare(strict_types=1);

return [

    /*
    | How PHP reaches NAPS2:
    |   "auto"  - NAPS2 on this server if installed, else the agent (when an agent URL is set)
    |   "local" - run NAPS2.Console on this server
    |   "agent" - call a ScanBridge agent over HTTP
    | Browser scanning does not depend on this: the browser talks to the agent on the
    | user's own computer and uploads the result to the route below.
    */
    'transport' => env('SCANBRIDGE_TRANSPORT', 'auto'),

    // NAPS2 console path or command; null = auto-detect per OS.
    'naps2' => env('SCANBRIDGE_NAPS2'),

    'timeout' => (int) env('SCANBRIDGE_TIMEOUT', 600),

    'temp_dir' => env('SCANBRIDGE_TEMP_DIR'),

    'agent' => [
        'url' => env('SCANBRIDGE_AGENT_URL', 'http://127.0.0.1:17821'),
        // Created with: scanbridge-agent token create --name my-laravel-app
        'token' => env('SCANBRIDGE_AGENT_TOKEN'),
    ],

    /*
    | Upload endpoint used by the <scanbridge-scanner> widget.
    */
    'upload' => [
        'enabled' => true,
        'path' => 'scanbridge/upload',
        'name' => 'scanbridge.upload',
        // Add 'auth' (recommended) or your own middleware. 'web' provides sessions + CSRF.
        'middleware' => ['web'],
        'disk' => env('SCANBRIDGE_DISK', 'local'),
        'directory' => 'scans',
        'max_kilobytes' => 51200,
        'allowed' => ['pdf', 'jpg', 'png', 'tiff'],
        'field' => 'document',
    ],

    // Where `php artisan vendor:publish --tag=scanbridge-assets` copies the browser SDK.
    'assets_url' => '/vendor/scanbridge',
];
