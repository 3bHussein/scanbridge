<?php

declare(strict_types=1);

namespace ScanBridge\Transport;

use ScanBridge\Device;
use ScanBridge\Document;
use ScanBridge\Event\ProgressEvent;
use ScanBridge\Options\NormalizedOptions;

/**
 * How the SDK reaches NAPS2: directly on this machine (LocalTransport) or
 * through a ScanBridge agent over HTTP (AgentTransport).
 */
interface TransportInterface
{
    /** @return list<Device> */
    public function devices(string $driver): array;

    /**
     * Runs NAPS2 (scan when number > 0, otherwise import/convert only).
     *
     * @param list<string>                        $imports    local file paths, optionally with a slice suffix like "[0]" or "[2:]"
     * @param callable(ProgressEvent): void|null  $onProgress
     * @param callable(): bool|null               $isCancelled
     */
    public function run(NormalizedOptions $options, array $imports = [], ?callable $onProgress = null, ?callable $isCancelled = null): Document;

    public function install(string $component): void;

    public function version(): string;

    /** @return array<string, mixed> platform, drivers, formats, naps2 version, transport */
    public function capabilities(): array;
}
