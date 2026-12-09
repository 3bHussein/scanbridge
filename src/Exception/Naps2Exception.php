<?php

declare(strict_types=1);

namespace ScanBridge\Exception;

/**
 * NAPS2.Console reported a failure. The error code is one of the
 * "messages" codes in spec/naps2-options.json (e.g. DEVICE_NOT_FOUND).
 */
final class Naps2Exception extends ScanBridgeException
{
    public function __construct(string $message, string $code = 'NAPS2_ERROR', private readonly string $output = '')
    {
        parent::__construct($message);
        $this->errorCode = $code;
    }

    /** Sanitised console output (local paths removed). */
    public function output(): string
    {
        return $this->output;
    }
}
