<?php

declare(strict_types=1);

namespace ScanBridge\Exception;

final class Naps2NotFoundException extends ScanBridgeException
{
    protected string $errorCode = 'NAPS2_NOT_FOUND';
}
