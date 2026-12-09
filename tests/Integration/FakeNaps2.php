<?php

declare(strict_types=1);

namespace ScanBridge\Tests\Integration;

use PHPUnit\Framework\TestCase;

/** Helpers for running against tests/fixtures/fake-naps2.js (needs Node.js). */
trait FakeNaps2
{
    /** @return list<string> */
    protected static function fakeCommand(): array
    {
        $node = self::nodeBinary();
        if ($node === null) {
            TestCase::markTestSkipped('Node.js is required for the fake NAPS2.');
        }

        return [$node, dirname(__DIR__) . '/fixtures/fake-naps2.js'];
    }

    protected static function nodeBinary(): ?string
    {
        $out = [];
        $code = 1;
        @exec((PHP_OS_FAMILY === 'Windows' ? 'where node' : 'command -v node') . ' 2>' . (PHP_OS_FAMILY === 'Windows' ? 'NUL' : '/dev/null'), $out, $code);

        return $code === 0 && isset($out[0]) ? trim($out[0]) : null;
    }
}
