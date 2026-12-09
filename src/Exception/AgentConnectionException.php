<?php

declare(strict_types=1);

namespace ScanBridge\Exception;

final class AgentConnectionException extends AgentException
{
    public function __construct(string $message)
    {
        parent::__construct($message, 'AGENT_UNREACHABLE');
    }
}
