<?php

declare(strict_types=1);

namespace ScanBridge\Laravel\Events;

use ScanBridge\Document;

/** A server-side scan or import finished ($operation is "scan" or "import"). */
final class ScanCompleted
{
    public function __construct(public readonly string $operation, public readonly Document $document)
    {
    }
}
