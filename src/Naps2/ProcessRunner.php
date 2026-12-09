<?php

declare(strict_types=1);

namespace ScanBridge\Naps2;

use ScanBridge\Exception\CancelledException;
use ScanBridge\Exception\ScanBridgeException;
use ScanBridge\Exception\TimeoutException;

/**
 * Runs a command WITHOUT a shell (proc_open with an argv array), streams its
 * output line by line, and enforces a timeout and cooperative cancellation.
 *
 * Output is captured through private temporary files rather than pipes because
 * non-blocking pipe reads are not supported by PHP on Windows.
 */
final class ProcessRunner
{
    private const POLL_MICROSECONDS = 100_000;

    /**
     * @param list<string>                $command
     * @param callable(string): void|null $onLine     called for each complete output line
     * @param callable(): bool|null       $isCancelled polled while the process runs
     */
    public function run(
        array $command,
        float $timeout = 600.0,
        ?callable $onLine = null,
        ?callable $isCancelled = null,
        ?string $cwd = null,
    ): ProcessResult {
        $outFile = $this->tempFile();
        $errFile = $this->tempFile();
        $nullIn = PHP_OS_FAMILY === 'Windows' ? 'NUL' : '/dev/null';

        $start = microtime(true);
        $process = @proc_open(
            $command,
            [0 => ['file', $nullIn, 'r'], 1 => ['file', $outFile, 'w'], 2 => ['file', $errFile, 'w']],
            $pipes,
            $cwd,
            null,
            ['bypass_shell' => true, 'suppress_errors' => true],
        );
        if (!is_resource($process)) {
            @unlink($outFile);
            @unlink($errFile);
            throw new ScanBridgeException('Failed to start NAPS2.');
        }

        $offset = 0;
        $buffer = '';
        $emit = static function (string $chunk) use (&$buffer, $onLine): void {
            if ($onLine === null) {
                return;
            }
            $buffer .= $chunk;
            while (($pos = strpos($buffer, "\n")) !== false) {
                $line = rtrim(substr($buffer, 0, $pos), "\r");
                $buffer = substr($buffer, $pos + 1);
                if ($line !== '') {
                    $onLine($line);
                }
            }
        };
        $readNew = static function () use ($outFile, &$offset, $emit): void {
            clearstatcache(true, $outFile);
            $size = (int) @filesize($outFile);
            if ($size > $offset) {
                $chunk = (string) @file_get_contents($outFile, false, null, $offset, $size - $offset);
                $offset += strlen($chunk);
                $emit($chunk);
            }
        };

        try {
            while (true) {
                $status = proc_get_status($process);
                $readNew();
                if (!$status['running']) {
                    $exitCode = (int) $status['exitcode'];
                    break;
                }
                if ($isCancelled !== null && $isCancelled()) {
                    $this->kill($process, (int) $status['pid']);
                    throw new CancelledException('The operation was cancelled.');
                }
                if (microtime(true) - $start > $timeout) {
                    $this->kill($process, (int) $status['pid']);
                    throw new TimeoutException(sprintf('NAPS2 did not finish within %d seconds.', (int) $timeout));
                }
                usleep(self::POLL_MICROSECONDS);
            }
            proc_close($process);
            $readNew();
            if ($buffer !== '' && $onLine !== null) {
                $onLine(rtrim($buffer, "\r"));
            }

            return new ProcessResult(
                $exitCode,
                (string) @file_get_contents($outFile),
                (string) @file_get_contents($errFile),
                microtime(true) - $start,
            );
        } finally {
            if (is_resource($process)) {
                @proc_close($process);
            }
            @unlink($outFile);
            @unlink($errFile);
        }
    }

    /** @param resource $process */
    private function kill($process, int $pid): void
    {
        if (PHP_OS_FAMILY === 'Windows' && $pid > 0) {
            // Kill the whole tree (NAPS2 may spawn worker processes).
            @exec('taskkill /F /T /PID ' . $pid . ' 2>NUL');
        }
        @proc_terminate($process, 9);
    }

    private function tempFile(): string
    {
        $file = tempnam(sys_get_temp_dir(), 'sbp');
        if ($file === false) {
            throw new ScanBridgeException('Unable to create a temporary file.');
        }
        @chmod($file, 0600);

        return $file;
    }
}
