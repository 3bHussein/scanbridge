<?php

declare(strict_types=1);

namespace ScanBridge\Naps2;

use ScanBridge\Exception\Naps2NotFoundException;

/**
 * Finds the NAPS2 console command for the current OS.
 *
 * Returns a command prefix (argv list) because NAPS2 is invoked differently per OS:
 *   Windows:  NAPS2.Console.exe
 *   macOS:    /Applications/NAPS2.app/Contents/MacOS/NAPS2 console
 *   Linux:    naps2 console   |   flatpak run com.naps2.Naps2 console
 *
 * Resolution order: explicit configuration, SCANBRIDGE_NAPS2 env variable, well-known
 * install locations, PATH.
 */
final class ExecutableLocator
{
    public const ENV = 'SCANBRIDGE_NAPS2';
    private const FLATPAK_ID = 'com.naps2.Naps2';

    /** @var callable(string): bool */
    private $isExecutable;

    /** @var callable(string): ?string */
    private $env;

    public function __construct(
        private readonly string $platform = '',
        ?callable $isExecutable = null,
        ?callable $env = null,
    ) {
        $this->isExecutable = $isExecutable ?? static fn (string $p): bool => is_file($p) && (PHP_OS_FAMILY === 'Windows' || is_executable($p));
        $this->env = $env ?? static fn (string $k): ?string => ($v = getenv($k)) === false || $v === '' ? null : $v;
    }

    /**
     * @param string|list<string>|null $configured path, or full command prefix
     *
     * @return list<string>
     */
    public function locate(string|array|null $configured = null): array
    {
        if (is_array($configured) && $configured !== []) {
            return array_values(array_map('strval', $configured));
        }
        if (is_string($configured) && $configured !== '') {
            return $this->fromPath($configured);
        }
        $fromEnv = ($this->env)(self::ENV);
        if ($fromEnv !== null) {
            $decoded = json_decode($fromEnv, true);

            return is_array($decoded) && $decoded !== [] ? array_values(array_map('strval', $decoded)) : $this->fromPath($fromEnv);
        }

        foreach ($this->candidates() as $candidate) {
            if (($this->isExecutable)($candidate[0])) {
                return $candidate;
            }
        }

        throw new Naps2NotFoundException(
            'NAPS2 was not found. Install it from https://www.naps2.com or set the ' . self::ENV . ' environment variable.'
        );
    }

    /** @return list<string> */
    private function fromPath(string $path): array
    {
        $base = strtolower(basename($path));
        // The macOS app binary and the Linux launcher need the "console" sub-command.
        if ($base === 'naps2' || $base === 'naps2.app') {
            if ($base === 'naps2.app') {
                $path = rtrim($path, '/') . '/Contents/MacOS/NAPS2';
            }

            return [$path, 'console'];
        }

        return [$path];
    }

    /** @return list<list<string>> */
    public function candidates(): array
    {
        $platform = $this->platform !== '' ? $this->platform : Platform::current();
        $env = $this->env;
        $list = [];

        if ($platform === Platform::WINDOWS) {
            foreach (['ProgramFiles', 'ProgramW6432', 'ProgramFiles(x86)'] as $var) {
                if (($dir = $env($var)) !== null) {
                    $list[] = [$dir . '\\NAPS2\\NAPS2.Console.exe'];
                }
            }
            if (($local = $env('LOCALAPPDATA')) !== null) {
                $list[] = [$local . '\\Programs\\NAPS2\\NAPS2.Console.exe'];
            }
            foreach ($this->pathDirs() as $dir) {
                $list[] = [$dir . '\\NAPS2.Console.exe'];
            }
        } elseif ($platform === Platform::MACOS) {
            $list[] = ['/Applications/NAPS2.app/Contents/MacOS/NAPS2', 'console'];
            if (($home = $env('HOME')) !== null) {
                $list[] = [$home . '/Applications/NAPS2.app/Contents/MacOS/NAPS2', 'console'];
            }
        } else {
            foreach ([...$this->pathDirs(), '/usr/bin', '/usr/local/bin', '/opt/naps2'] as $dir) {
                $list[] = [$dir . '/naps2', 'console'];
            }
            foreach ([...$this->pathDirs(), '/usr/bin'] as $dir) {
                $list[] = [$dir . '/flatpak', 'run', self::FLATPAK_ID, 'console'];
            }
        }

        // De-duplicate while keeping order.
        $seen = [];

        return array_values(array_filter($list, static function (array $c) use (&$seen): bool {
            $k = implode("\0", $c);
            if (isset($seen[$k])) {
                return false;
            }

            return $seen[$k] = true;
        }));
    }

    /** @return list<string> */
    private function pathDirs(): array
    {
        $path = ($this->env)('PATH') ?? ($this->env)('Path') ?? '';

        return array_values(array_filter(explode(PATH_SEPARATOR, $path), static fn (string $d): bool => $d !== ''));
    }
}
