<?php

declare(strict_types=1);

namespace ScanBridge\Exception;

final class UploadException extends ScanBridgeException
{
    public function __construct(string $message, string $code = 'UPLOAD_REJECTED', private readonly int $httpStatus = 400)
    {
        parent::__construct($message);
        $this->errorCode = $code;
    }

    public function httpStatus(): int
    {
        return $this->httpStatus;
    }
}
