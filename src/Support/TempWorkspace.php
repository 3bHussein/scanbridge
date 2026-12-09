<?php

declare(strict_types=1);

namespace ScanBridge\Support;

use ScanBridge\Exception\ScanBridgeException;

/**
 * A private (0700) temporary directory with an unguessable name, removed
 * recursively when released or garbage-collected.
 */
final class TempWorkspace
{
    private bool $released = false;

    private function __construct(private readonly string $path)
    {
    }

    public static function create(?string $baseDir = null): self
    {
        $base = rtrim($baseDir ?? sys_get_temp_dir(), '/\\');
        if (!is_dir($base) || !is_writable($base)) {
            throw new ScanBridgeException('The temporary directory is not writable.');
        }
        for ($i = 0; $i < 5; $i++) {
            $dir = $base . DIRECTORY_SEPARATOR . 'scanbridge-' . bin2hex(random_bytes(12));
            if (@mkdir($dir, 0700)) {
                return new self($dir);
            }
        }
        throw new ScanBridgeException('Unable to create a temporary workspace.');
    }

    public function path(string $relative = ''): string
    {
        if ($relative === '') {
            return $this->path;
        }
        if (str_contains($relative, '..') || str_contains($relative, "\0")) {
            throw new ScanBridgeException('Invalid workspace path.');
        }

        return $this->path . DIRECTORY_SEPARATOR . ltrim($relative, '/\\');
    }

    public function dir(string $relative): string
    {
        $dir = $this->path($relative);
        if (!is_dir($dir) && !@mkdir($dir, 0700, true)) {
            throw new ScanBridgeException('Unable to create a workspace directory.');
        }

        return $dir;
    }

    public function write(string $relative, string $contents): string
    {
        $file = $this->path($relative);
        if (@file_put_contents($file, $contents, LOCK_EX) === false) {
            throw new ScanBridgeException('Unable to write a workspace file.');
        }
        @chmod($file, 0600);

        return $file;
    }

    public function release(): void
    {
        if ($this->released) {
            return;
        }
        $this->released = true;
        self::removeTree($this->path);
    }

    public function __destruct()
    {
        $this->release();
    }

    public static function removeTree(string $dir): void
    {
        if (!is_dir($dir)) {
            return;
        }
        $items = new \RecursiveIteratorIterator(
            new \RecursiveDirectoryIterator($dir, \FilesystemIterator::SKIP_DOTS),
            \RecursiveIteratorIterator::CHILD_FIRST,
        );
        foreach ($items as $item) {
            $item->isDir() && !$item->isLink() ? @rmdir($item->getPathname()) : @unlink($item->getPathname());
        }
        @rmdir($dir);
    }
}
