<?php

declare(strict_types=1);

namespace ScanBridge\Naps2;

use ScanBridge\Event\ProgressEvent;
use ScanBridge\Exception\Naps2Exception;
use ScanBridge\Spec\OptionSpec;

/**
 * Interprets NAPS2.Console output.
 *
 * NAPS2 exits with code 0 for argument errors and unsupported drivers, and with
 * code 1 for runtime errors, so failures are detected from known messages
 * (spec "messages") as well as the exit code. Mirrors agent/src/output.js.
 */
final class OutputParser
{
    public function __construct(private readonly OptionSpec $spec)
    {
    }

    public function progress(string $line): ?ProgressEvent
    {
        $line = trim($line);
        foreach ($this->spec->progressPatterns() as $p) {
            if (preg_match('/' . $p['pattern'] . '/', $line, $m) === 1) {
                $current = isset($m[1]) ? (int) $m[1] : null;
                $total = isset($m[2]) ? (int) $m[2] : null;

                return new ProgressEvent($p['event'], self::sanitize($line), $current, $total);
            }
        }

        return null;
    }

    /** Returns the error for this output, or null when it reports no failure. */
    public function error(string $output, int $exitCode): ?Naps2Exception
    {
        $sanitized = self::sanitize($output);
        foreach ($this->spec->messages() as $m) {
            if (preg_match('/' . $m['pattern'] . '/i', $output) !== 1) {
                continue;
            }
            if ($m['code'] === 'INVALID_ARGUMENTS') {
                return new Naps2Exception($this->argumentError($output), $m['code'], $sanitized);
            }
            if (($m['code'] === 'NO_PAGES' || !empty($m['failureOnly'])) && $exitCode === 0) {
                continue;
            }

            return new Naps2Exception($m['message'] ?? $this->firstMatchingLine($output, $m['pattern']), $m['code'], $sanitized);
        }
        if ($exitCode !== 0) {
            $lines = array_values(array_filter(array_map('trim', explode("\n", $sanitized))));

            return new Naps2Exception($lines === [] ? 'NAPS2 failed.' : end($lines), 'NAPS2_ERROR', $sanitized);
        }

        return null;
    }

    /**
     * Device names printed by --listdevices.
     *
     * @return list<string>
     */
    public function deviceNames(string $output): array
    {
        $names = [];
        foreach (preg_split('/\r?\n/', $output) ?: [] as $line) {
            $line = trim($line);
            if ($line !== '') {
                $names[] = $line;
            }
        }

        return array_values(array_unique($names));
    }

    /** Removes absolute local paths from NAPS2 messages before they leave the SDK. */
    public static function sanitize(string $text): string
    {
        $text = preg_replace('/(Path:\s*).*$/m', '$1[file]', $text) ?? $text;
        $text = preg_replace('/(to\s+)([A-Za-z]:\\\\|\/)\S.*$/m', '$1[file]', $text) ?? $text;
        $text = preg_replace('/[A-Za-z]:\\\\[^\s"\'<>|]*/', '[path]', $text) ?? $text;

        return preg_replace('#(?<![\w.:/])/(?:[\w.\-]+/)+[\w.\-]*#', '[path]', $text) ?? $text;
    }

    private function firstMatchingLine(string $output, string $pattern): string
    {
        foreach (preg_split('/\r?\n/', $output) ?: [] as $line) {
            if (preg_match('/' . $pattern . '/i', $line) === 1) {
                return self::sanitize(trim($line));
            }
        }

        return 'NAPS2 reported an error.';
    }

    private function argumentError(string $output): string
    {
        if (preg_match('/ERROR\(S\):\s*\R\s*(.+)/', $output, $m) === 1) {
            return 'NAPS2 rejected the arguments: ' . self::sanitize(trim($m[1]));
        }

        return 'NAPS2 rejected the arguments.';
    }
}
