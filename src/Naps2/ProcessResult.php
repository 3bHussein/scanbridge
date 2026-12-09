<?php

declare(strict_types=1);

namespace ScanBridge\Naps2;

final class ProcessResult
{
    public function __construct(
        public readonly int $exitCode,
        public readonly string $stdout,
        public readonly string $stderr,
        public readonly float $duration,
    ) {
    }

    public function output(): string
    {
        return trim($this->stdout . "\n" . $this->stderr);
    }
}
