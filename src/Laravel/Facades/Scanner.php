<?php

declare(strict_types=1);

namespace ScanBridge\Laravel\Facades;

use Illuminate\Support\Facades\Facade;

/**
 * @method static list<\ScanBridge\Device> devices(?string $driver = null)
 * @method static \ScanBridge\Document scan(array<string, mixed>|\ScanBridge\Options\ScanOptions $options = [], ?callable $isCancelled = null)
 * @method static \ScanBridge\Document import(string|list<string> $files, array<string, mixed>|\ScanBridge\Options\ScanOptions $options = [], ?callable $isCancelled = null)
 * @method static \ScanBridge\Document merge(list<string> $files, array<string, mixed>|\ScanBridge\Options\ScanOptions $options = [])
 * @method static \ScanBridge\Document convert(string $file, string $format, array<string, mixed>|\ScanBridge\Options\ScanOptions $options = [])
 * @method static \ScanBridge\Document split(string $file, bool|int|string $mode = true, array<string, mixed>|\ScanBridge\Options\ScanOptions $options = [])
 * @method static void installComponent(string $component)
 * @method static string version()
 * @method static array<string, mixed> capabilities()
 * @method static \ScanBridge\Scanner onProgress(callable $listener)
 * @method static \ScanBridge\Transport\TransportInterface transport()
 *
 * @see \ScanBridge\Scanner
 */
final class Scanner extends Facade
{
    protected static function getFacadeAccessor(): string
    {
        return \ScanBridge\Scanner::class;
    }
}
