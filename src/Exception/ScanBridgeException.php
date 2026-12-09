<?php

declare(strict_types=1);

namespace ScanBridge\Exception;

/**
 * Base exception for every error raised by ScanBridge.
 * Messages never contain local filesystem paths or credentials.
 */
class ScanBridgeException extends \RuntimeException
{
    protected string $errorCode = 'SCANBRIDGE_ERROR';

    public function errorCode(): string
    {
        return $this->errorCode;
    }
}
