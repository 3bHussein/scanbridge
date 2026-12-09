<?php

/**
 * Server-side scanning through a ScanBridge agent (e.g. PHP runs as a service
 * account that cannot reach the scanner, or a kiosk on the LAN).
 *
 *   scanbridge-agent token create --name my-server     # prints the token once
 *   SCANBRIDGE_AGENT_TOKEN=sbt_... php examples/core-php/agent-client.php
 */

declare(strict_types=1);

require __DIR__ . '/../../vendor/autoload.php';

use ScanBridge\Scanner;

$scanner = Scanner::connect([
    'transport' => 'agent',
    'agent' => [
        'url' => getenv('SCANBRIDGE_AGENT_URL') ?: 'http://127.0.0.1:17821',
        'token' => getenv('SCANBRIDGE_AGENT_TOKEN') ?: null,
    ],
]);

$devices = $scanner->devices();
if ($devices === []) {
    exit("No scanners found.\n");
}
echo "Scanning from {$devices[0]}...\n";

$document = $scanner->scan($devices[0]->options() + ['dpi' => 200, 'format' => 'pdf']);
print_r($document->save(__DIR__ . '/output/agent-scan-$(nnnn).pdf'));
