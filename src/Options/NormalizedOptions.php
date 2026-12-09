<?php

declare(strict_types=1);

namespace ScanBridge\Options;

use ScanBridge\Pdf\EncryptionConfig;

/**
 * Canonical NAPS2 options plus the SDK-level settings that do not map 1:1
 * to a CLI flag (output format, file name template, encryption config).
 */
final class NormalizedOptions
{
    /**
     * @param array<string, mixed> $options canonical spec keys
     */
    public function __construct(
        public readonly array $options,
        public readonly ?string $format = null,
        public readonly ?string $filename = null,
        public readonly ?EncryptionConfig $encryption = null,
    ) {
    }

    /** @param array<string, mixed> $options */
    public function with(array $options): self
    {
        return new self(array_merge($this->options, $options), $this->format, $this->filename, $this->encryption);
    }

    /** @param list<string> $keys */
    public function without(array $keys): self
    {
        return new self(array_diff_key($this->options, array_flip($keys)), $this->format, $this->filename, $this->encryption);
    }

    public function get(string $key, mixed $default = null): mixed
    {
        return $this->options[$key] ?? $default;
    }
}
