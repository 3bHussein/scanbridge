<?php

declare(strict_types=1);

namespace ScanBridge\Laravel\Events;

/** A scanned document from the browser widget was stored on a filesystem disk. */
final class DocumentUploaded
{
    public function __construct(
        public readonly string $disk,
        public readonly string $path,
        public readonly string $mimeType,
        public readonly int $size,
        public readonly mixed $user = null,
    ) {
    }
}
