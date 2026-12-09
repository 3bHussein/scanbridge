<?php

declare(strict_types=1);

namespace ScanBridge\Spec;

use ScanBridge\Exception\ScanBridgeException;

/**
 * Read-only view over spec/naps2-options.json, the single source of truth
 * for every NAPS2.Console option shared by the PHP SDK and the local agent.
 */
final class OptionSpec
{
    private static ?self $default = null;

    /** @var array<string, mixed> */
    private array $data;

    /** @var array<string, array<string, mixed>> */
    private array $byKey = [];

    /**
     * @param array<string, mixed> $data
     */
    public function __construct(array $data)
    {
        if (!isset($data['options']) || !is_array($data['options'])) {
            throw new ScanBridgeException('Invalid option spec: missing "options".');
        }
        $this->data = $data;
        foreach ($data['options'] as $option) {
            $this->byKey[$option['key']] = $option;
        }
    }

    public static function load(?string $path = null): self
    {
        if ($path === null && self::$default !== null) {
            return self::$default;
        }
        $file = $path ?? dirname(__DIR__, 2) . '/spec/naps2-options.json';
        $json = @file_get_contents($file);
        if ($json === false) {
            throw new ScanBridgeException('Unable to read option spec.');
        }
        $spec = new self(json_decode($json, true, 512, JSON_THROW_ON_ERROR));
        if ($path === null) {
            self::$default = $spec;
        }

        return $spec;
    }

    /** @return list<array<string, mixed>> */
    public function options(): array
    {
        return $this->data['options'];
    }

    /** @return array<string, mixed>|null */
    public function option(string $key): ?array
    {
        return $this->byKey[$key] ?? null;
    }

    public function has(string $key): bool
    {
        return isset($this->byKey[$key]);
    }

    /** @return list<string> */
    public function pageSizes(): array
    {
        return $this->data['pageSizes'];
    }

    /** @return list<string> */
    public function drivers(string $platform): array
    {
        return $this->data['drivers'][$platform] ?? [];
    }

    public function defaultDriver(string $platform): ?string
    {
        return $this->data['defaultDriver'][$platform] ?? null;
    }

    /** @return array{extension: string, mime: string, multiPage: bool}|null */
    public function outputFormat(string $format): ?array
    {
        return $this->data['outputFormats'][strtolower($format)] ?? null;
    }

    /** @return array<string, array{extension: string, mime: string, multiPage: bool}> */
    public function outputFormats(): array
    {
        return $this->data['outputFormats'];
    }

    /** @return list<string> */
    public function importExtensions(): array
    {
        return $this->data['importExtensions'];
    }

    /** @return list<array{code: string, pattern: string, message?: string, failureOnly?: bool}> */
    public function messages(): array
    {
        return $this->data['messages'];
    }

    /** @return list<array{event: string, pattern: string}> */
    public function progressPatterns(): array
    {
        return $this->data['progress'];
    }

    /** @return array<string, string> */
    public function placeholders(): array
    {
        return $this->data['placeholders'];
    }

    public function naps2Version(): string
    {
        return (string) $this->data['naps2Version'];
    }
}
