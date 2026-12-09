<?php

declare(strict_types=1);

namespace ScanBridge\Exception;

final class ValidationException extends ScanBridgeException
{
    protected string $errorCode = 'INVALID_OPTIONS';

    /** @param array<string, string> $errors option key => message */
    public function __construct(private readonly array $errors)
    {
        parent::__construct('Invalid scan options: ' . implode('; ', array_map(
            static fn (string $k, string $v): string => "{$k}: {$v}",
            array_keys($errors),
            $errors
        )));
    }

    /** @return array<string, string> */
    public function errors(): array
    {
        return $this->errors;
    }
}
