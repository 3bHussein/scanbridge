<?php

declare(strict_types=1);

namespace ScanBridge\Http;

final class StoredFile implements \JsonSerializable
{
    public function __construct(
        public readonly string $path,
        public readonly string $name,
        public readonly string $mimeType,
        public readonly int $size,
    ) {
    }

    /**
     * Public data only: never includes the server path.
     *
     * @return array{name: string, mimeType: string, size: int}
     */
    public function jsonSerialize(): array
    {
        return ['name' => $this->name, 'mimeType' => $this->mimeType, 'size' => $this->size];
    }
}
