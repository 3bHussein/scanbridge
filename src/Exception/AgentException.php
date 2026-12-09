<?php

declare(strict_types=1);

namespace ScanBridge\Exception;

/** The local scanning agent returned an error response. */
class AgentException extends ScanBridgeException
{
    public function __construct(string $message, string $code = 'AGENT_ERROR', private readonly int $status = 0)
    {
        parent::__construct($message);
        $this->errorCode = $code;
    }

    public function status(): int
    {
        return $this->status;
    }
}
