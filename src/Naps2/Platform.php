<?php

declare(strict_types=1);

namespace ScanBridge\Naps2;

final class Platform
{
    public const WINDOWS = 'windows';
    public const MACOS = 'macos';
    public const LINUX = 'linux';

    public static function current(): string
    {
        return match (PHP_OS_FAMILY) {
            'Windows' => self::WINDOWS,
            'Darwin' => self::MACOS,
            default => self::LINUX,
        };
    }
}
