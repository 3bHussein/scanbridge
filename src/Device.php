<?php

declare(strict_types=1);

namespace ScanBridge;

final class Device implements \JsonSerializable
{
    public function __construct(public readonly string $name, public readonly string $driver)
    {
    }

    /** @param array<string, mixed> $data */
    public static function fromArray(array $data): self
    {
        return new self((string) $data['name'], (string) $data['driver']);
    }

    /**
     * Options to scan from this device.
     *
     * @return array{driver: string, device: string}
     */
    public function options(): array
    {
        return ['driver' => $this->driver, 'device' => $this->name];
    }

    /** @return array{name: string, driver: string} */
    public function jsonSerialize(): array
    {
        return ['name' => $this->name, 'driver' => $this->driver];
    }

    public function __toString(): string
    {
        return $this->name;
    }
}
