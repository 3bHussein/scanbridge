<?php

declare(strict_types=1);

namespace ScanBridge;

use ScanBridge\Exception\ScanBridgeException;

final class DocumentFile implements \JsonSerializable
{
    private const MIME = [
        'pdf' => 'application/pdf',
        'jpg' => 'image/jpeg',
        'jpeg' => 'image/jpeg',
        'png' => 'image/png',
        'bmp' => 'image/bmp',
        'tif' => 'image/tiff',
        'tiff' => 'image/tiff',
    ];

    public function __construct(private readonly string $path, private readonly string $name)
    {
    }

    public function name(): string
    {
        return $this->name;
    }

    public function extension(): string
    {
        return strtolower(pathinfo($this->name, PATHINFO_EXTENSION));
    }

    public function mimeType(): string
    {
        return self::MIME[$this->extension()] ?? 'application/octet-stream';
    }

    public function size(): int
    {
        clearstatcache(true, $this->path);

        return (int) @filesize($this->path);
    }

    /** Absolute path of the temporary file (valid until the Document is discarded). */
    public function path(): string
    {
        return $this->path;
    }

    public function contents(): string
    {
        $data = @file_get_contents($this->path);
        if ($data === false) {
            throw new ScanBridgeException('The scanned file is no longer available.');
        }

        return $data;
    }

    /** @return resource */
    public function stream()
    {
        $h = @fopen($this->path, 'rb');
        if ($h === false) {
            throw new ScanBridgeException('The scanned file is no longer available.');
        }

        return $h;
    }

    public function toDataUri(): string
    {
        return 'data:' . $this->mimeType() . ';base64,' . base64_encode($this->contents());
    }

    public function saveAs(string $target, bool $overwrite = false): void
    {
        $dir = dirname($target);
        if (!is_dir($dir) && !@mkdir($dir, 0775, true) && !is_dir($dir)) {
            throw new ScanBridgeException('Unable to create the target directory.');
        }
        if (!$overwrite && file_exists($target)) {
            throw new ScanBridgeException('The target file already exists: ' . basename($target));
        }
        $in = $this->stream();
        $out = @fopen($target, $overwrite ? 'wb' : 'xb');
        if ($out === false) {
            fclose($in);
            throw new ScanBridgeException('Unable to write the target file: ' . basename($target));
        }
        try {
            if (stream_copy_to_stream($in, $out) === false) {
                throw new ScanBridgeException('Unable to write the target file: ' . basename($target));
            }
        } finally {
            fclose($in);
            fclose($out);
        }
    }

    /** @return array{name: string, mimeType: string, size: int} */
    public function jsonSerialize(): array
    {
        return ['name' => $this->name, 'mimeType' => $this->mimeType(), 'size' => $this->size()];
    }
}
