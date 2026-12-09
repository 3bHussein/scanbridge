<?php

declare(strict_types=1);

namespace ScanBridge;

use ScanBridge\Exception\ScanBridgeException;
use ScanBridge\Support\Placeholders;
use ScanBridge\Support\TempWorkspace;

/**
 * The result of a scan, import or conversion: one or more files
 * (more than one when splitting or exporting multiple pages as images).
 *
 * Files live in a private temporary workspace that is deleted when the
 * Document is garbage-collected; call save() or saveTo() to keep them.
 *
 * @implements \IteratorAggregate<int, DocumentFile>
 */
final class Document implements \Countable, \IteratorAggregate, \JsonSerializable
{
    /**
     * @param list<DocumentFile> $files
     * @param list<string>       $log   sanitised NAPS2 progress lines
     */
    public function __construct(
        private readonly array $files,
        private readonly ?TempWorkspace $workspace = null,
        private readonly array $log = [],
    ) {
    }

    /** @return list<DocumentFile> */
    public function files(): array
    {
        return $this->files;
    }

    public function first(): DocumentFile
    {
        return $this->files[0] ?? throw new ScanBridgeException('The document has no files.');
    }

    public function isEmpty(): bool
    {
        return $this->files === [];
    }

    public function count(): int
    {
        return count($this->files);
    }

    /** @return \ArrayIterator<int, DocumentFile> */
    public function getIterator(): \ArrayIterator
    {
        return new \ArrayIterator($this->files);
    }

    public function mimeType(): string
    {
        return $this->first()->mimeType();
    }

    public function contents(): string
    {
        if (count($this->files) !== 1) {
            throw new ScanBridgeException('The document has ' . count($this->files) . ' files; use files() instead.');
        }

        return $this->first()->contents();
    }

    /**
     * Saves the document. The path may contain placeholders such as
     * $(YYYY)$(MM)$(DD) or $(nnnn). With several files and no number placeholder,
     * "-1", "-2", ... is appended before the extension.
     *
     * @return list<string> the saved paths
     */
    public function save(string $path, bool $overwrite = false): array
    {
        if ($this->files === []) {
            throw new ScanBridgeException('The document has no files to save.');
        }
        $template = Placeholders::expandDate($path);
        $multiple = count($this->files) > 1;
        if ($multiple && !Placeholders::hasNumber($template)) {
            $ext = pathinfo($template, PATHINFO_EXTENSION);
            $template = $ext === ''
                ? $template . '-$(n)'
                : substr($template, 0, -strlen($ext) - 1) . '-$(n).' . $ext;
        }

        $saved = [];
        $next = 1;
        foreach ($this->files as $file) {
            if (Placeholders::hasNumber($template)) {
                if ($overwrite) {
                    $target = Placeholders::withNumber($template, $next++);
                } else {
                    [$target, $used] = Placeholders::nextFree($template, $next);
                    $next = $used + 1;
                }
            } else {
                $target = $template;
            }
            $file->saveAs($target, $overwrite);
            $saved[] = $target;
        }

        return $saved;
    }

    /**
     * Saves every file into a directory using the generated file names.
     *
     * @return list<string>
     */
    public function saveTo(string $directory, bool $overwrite = false): array
    {
        $directory = rtrim($directory, '/\\');
        $saved = [];
        foreach ($this->files as $file) {
            $target = $directory . DIRECTORY_SEPARATOR . $file->name();
            $file->saveAs($target, $overwrite);
            $saved[] = $target;
        }

        return $saved;
    }

    /** @return list<string> */
    public function log(): array
    {
        return $this->log;
    }

    /** Deletes the temporary files now instead of waiting for garbage collection. */
    public function discard(): void
    {
        $this->workspace?->release();
    }

    /** @return array{files: list<array<string, mixed>>} */
    public function jsonSerialize(): array
    {
        return ['files' => array_map(static fn (DocumentFile $f) => $f->jsonSerialize(), $this->files)];
    }
}
