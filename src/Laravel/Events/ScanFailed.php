<?php

declare(strict_types=1);

namespace ScanBridge\Laravel\Events;

final class ScanFailed
{
    public function __construct(public readonly string $operation, public readonly \Throwable $exception)
    {
    }
}
