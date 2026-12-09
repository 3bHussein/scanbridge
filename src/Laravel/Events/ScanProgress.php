<?php

declare(strict_types=1);

namespace ScanBridge\Laravel\Events;

use ScanBridge\Event\ProgressEvent;

final class ScanProgress
{
    public function __construct(public readonly ProgressEvent $progress)
    {
    }
}
