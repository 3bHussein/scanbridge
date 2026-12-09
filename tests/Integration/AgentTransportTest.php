<?php

declare(strict_types=1);

namespace ScanBridge\Tests\Integration;

use PHPUnit\Framework\TestCase;
use ScanBridge\Exception\AgentConnectionException;
use ScanBridge\Exception\AgentException;
use ScanBridge\Exception\Naps2Exception;
use ScanBridge\Scanner;
use ScanBridge\Support\TempWorkspace;
use ScanBridge\Transport\AgentTransport;

/**
 * Starts the real agent (agent/bin/scanbridge-agent.js) with the fake NAPS2
 * and drives it through AgentTransport.
 */
final class AgentTransportTest extends TestCase
{
    use FakeNaps2;

    /** @var resource|null */
    private static $process = null;
    private static int $port = 0;
    private static string $token = '';
    private static ?TempWorkspace $ws = null;

    public static function setUpBeforeClass(): void
    {
        $node = self::nodeBinary();
        if ($node === null) {
            return;
        }
        self::$ws = TempWorkspace::create();
        $config = self::$ws->path('agent.json');
        self::$port = random_int(20000, 40000);
        $bin = dirname(__DIR__, 2) . '/agent/bin/scanbridge-agent.js';
        $env = getenv() + ['SCANBRIDGE_NAPS2' => json_encode(self::fakeCommand())];

        $out = [];
        exec(escapeshellarg($node) . ' ' . escapeshellarg($bin) . ' token create --name phpunit --log-level error --config ' . escapeshellarg($config), $out);
        preg_match('/sbt_[A-Za-z0-9_-]+/', implode("\n", $out), $m);
        self::$token = $m[0] ?? '';

        self::$process = proc_open(
            [$node, $bin, 'start', '--config', $config, '--port', (string) self::$port, '--log-level', 'error'],
            [0 => ['file', PHP_OS_FAMILY === 'Windows' ? 'NUL' : '/dev/null', 'r'], 1 => ['file', self::$ws->path('out.log'), 'w'], 2 => ['file', self::$ws->path('err.log'), 'w']],
            $pipes,
            null,
            $env,
        );
        for ($i = 0; $i < 50; $i++) {
            if (@fsockopen('127.0.0.1', self::$port)) {
                return;
            }
            usleep(100_000);
        }
    }

    public static function tearDownAfterClass(): void
    {
        if (is_resource(self::$process)) {
            $status = proc_get_status(self::$process);
            if (PHP_OS_FAMILY === 'Windows') {
                @exec('taskkill /F /T /PID ' . $status['pid'] . ' 2>NUL');
            }
            proc_terminate(self::$process);
            proc_close(self::$process);
        }
        self::$ws?->release();
    }

    protected function setUp(): void
    {
        if (!is_resource(self::$process) || self::$token === '') {
            self::markTestSkipped('Node.js is required to run the agent.');
        }
    }

    private function scanner(?string $token = null): Scanner
    {
        return new Scanner(new AgentTransport('http://127.0.0.1:' . self::$port, $token ?? self::$token, 60, pollInterval: 0.1));
    }

    public function testDevicesAndCapabilities(): void
    {
        $scanner = $this->scanner();

        self::assertSame(['Fake Scanner A', 'Fake Scanner B'], array_map('strval', $scanner->devices('wia')));
        self::assertSame('agent', $scanner->capabilities()['transport']);
        self::assertSame('8.6.1', $scanner->version());
    }

    public function testScanDownloadsTheDocument(): void
    {
        $events = [];
        $doc = $this->scanner()
            ->onProgress(static function ($e) use (&$events): void {
                $events[] = $e->type;
            })
            ->scan(['driver' => 'wia', 'source' => 'duplex', 'format' => 'pdf', 'pdf' => ['title' => 'Agent']]);

        self::assertStringStartsWith('%PDF', $doc->contents());
        self::assertContains('job.completed', $events);
    }

    public function testImportUploadsFiles(): void
    {
        $file = self::$ws->write('in.pdf', '%PDF-1.4 test');
        $doc = $this->scanner()->split($file, true);

        self::assertCount(2, $doc);
    }

    public function testNaps2ErrorsAreForwarded(): void
    {
        try {
            $this->scanner()->scan(['driver' => 'wia', 'device' => 'missing']);
            self::fail('Expected error');
        } catch (Naps2Exception $e) {
            self::assertSame('DEVICE_NOT_FOUND', $e->errorCode());
        }
    }

    public function testPolicyIsEnforced(): void
    {
        try {
            $this->scanner()->scan(['driver' => 'wia', 'waitScan' => true]);
            self::fail('Expected policy error');
        } catch (AgentException $e) {
            self::assertSame('POLICY_VIOLATION', $e->errorCode());
            self::assertSame(403, $e->status());
        }
    }

    public function testRejectsBadToken(): void
    {
        $this->expectException(AgentException::class);
        $this->scanner('sbt_' . str_repeat('A', 43))->devices('wia');
    }

    public function testUnreachableAgent(): void
    {
        $this->expectException(AgentConnectionException::class);
        (new Scanner(new AgentTransport('http://127.0.0.1:1', 'x')))->devices('wia');
    }
}
