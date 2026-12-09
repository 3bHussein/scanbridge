<?php

/**
 * Scan from the command line (scanner attached to this computer).
 *
 *   php examples/core-php/scan.php                      list scanners
 *   php examples/core-php/scan.php "LiDE 300" out.pdf   scan one page to a PDF
 */

declare(strict_types=1);

require __DIR__ . '/../../vendor/autoload.php';

use ScanBridge\Event\ProgressEvent;
use ScanBridge\Exception\ScanBridgeException;
use ScanBridge\Scanner;

try {
    $scanner = Scanner::connect();
    echo 'NAPS2 ' . $scanner->version() . PHP_EOL;

    if ($argc < 3) {
        foreach ($scanner->devices('all') as $device) {
            echo "  [{$device->driver}] {$device->name}" . PHP_EOL;
        }
        exit(0);
    }

    [$_, $device, $output] = $argv;
    $first = null;
    foreach ($scanner->devices('all') as $d) {
        if (stripos($d->name, $device) !== false) {
            $first = $d;
            break;
        }
    }
    if ($first === null) {
        throw new ScanBridgeException("No scanner matching \"{$device}\".");
    }

    $document = $scanner
        ->onProgress(static fn (ProgressEvent $e) => print("  {$e->message}" . PHP_EOL))
        ->scan($first->options() + [
            'source' => 'glass',
            'dpi' => 300,
            'bitDepth' => 'color',
            'pageSize' => 'a4',
            'format' => pathinfo($output, PATHINFO_EXTENSION) ?: 'pdf',
            'deskew' => true,
        ]);

    foreach ($document->save($output) as $path) {
        echo "Saved {$path}" . PHP_EOL;
    }
} catch (ScanBridgeException $e) {
    fwrite(STDERR, "[{$e->errorCode()}] {$e->getMessage()}" . PHP_EOL);
    exit(1);
}
