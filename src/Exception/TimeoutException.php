<?php

declare(strict_types=1);

namespace ScanBridge\Exception;

final class TimeoutException extends ScanBridgeException
{
    protected string $errorCode = 'TIMEOUT';
}
