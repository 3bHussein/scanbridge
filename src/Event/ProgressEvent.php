<?php

declare(strict_types=1);

namespace ScanBridge\Event;

/**
 * A progress step reported by NAPS2 (scan.start, scan.page, scan.done,
 * import.file, export.page, export.saved) or by the agent (job.queued, ...).
 */
final class ProgressEvent implements \JsonSerializable
{
    public function __construct(
        public readonly string $type,
        public readonly string $message,
        public readonly ?int $current = null,
        public readonly ?int $total = null,
    ) {
    }

    /** @param array<string, mixed> $data */
    public static function fromArray(array $data): self
    {
        return new self(
            (string) ($data['type'] ?? 'progress'),
            (string) ($data['message'] ?? ''),
            isset($data['current']) ? (int) $data['current'] : null,
            isset($data['total']) ? (int) $data['total'] : null,
        );
    }

    /** @return array{type: string, message: string, current: ?int, total: ?int} */
    public function jsonSerialize(): array
    {
        return ['type' => $this->type, 'message' => $this->message, 'current' => $this->current, 'total' => $this->total];
    }
}
