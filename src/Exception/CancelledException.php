<?php

declare(strict_types=1);

namespace ScanBridge\Exception;

final class CancelledException extends ScanBridgeException
{
    protected string $errorCode = 'CANCELLED';
}
