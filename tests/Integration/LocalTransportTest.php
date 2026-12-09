<?php

declare(strict_types=1);

namespace ScanBridge\Tests\Integration;

use PHPUnit\Framework\TestCase;
use ScanBridge\Event\ProgressEvent;
use ScanBridge\Exception\CancelledException;
use ScanBridge\Exception\Naps2Exception;
use ScanBridge\Exception\TimeoutException;
use ScanBridge\Exception\ValidationException;
use ScanBridge\Scanner;
use ScanBridge\Support\TempWorkspace;
use ScanBridge\Transport\LocalTransport;

final class LocalTransportTest extends TestCase
{
    use FakeNaps2;

    private string $log;

    protected function setUp(): void
    {
        $this->log = tempnam(sys_get_temp_dir(), 'fakelog');
        putenv('FAKE_NAPS2_LOG=' . $this->log);
        putenv('FAKE_NAPS2_DELAY');
    }

    protected function tearDown(): void
    {
        @unlink($this->log);
        putenv('FAKE_NAPS2_LOG');
        putenv('FAKE_NAPS2_DELAY');
    }

    private function scanner(float $timeout = 60): Scanner
    {
        return new Scanner(new LocalTransport(self::fakeCommand(), $timeout));
    }

    /** @return list<list<string>> */
    private function calls(): array
    {
        return array_map(static fn (string $l) => json_decode($l, true), array_filter(explode("\n", (string) file_get_contents($this->log))));
    }

    public function testScansWithProgressAndCleansUp(): void
    {
        $events = [];
        $scanner = $this->scanner()->onProgress(static function (ProgressEvent $e) use (&$events): void {
            $events[] = $e->type;
        });

        $doc = $scanner->scan(['driver' => 'wia', 'device' => 'Fake Scanner A', 'source' => 'duplex', 'dpi' => 300, 'format' => 'pdf']);

        self::assertCount(1, $doc);
        self::assertSame('application/pdf', $doc->mimeType());
        self::assertStringStartsWith('%PDF', $doc->contents());
        self::assertContains('scan.start', $events);
        self::assertContains('scan.page', $events);
        self::assertContains('export.saved', $events);

        $argv = $this->calls()[0];
        self::assertContains('--driver=wia', $argv);
        self::assertContains('--device=Fake Scanner A', $argv);
        self::assertContains('--verbose', $argv);
        self::assertContains('--force', $argv);
        self::assertContains('--number=1', $argv);
        self::assertMatchesRegularExpression('/^--output=.+scan\.pdf$/', $argv[0]);

        $dir = dirname($doc->first()->path());
        $doc->discard();
        self::assertDirectoryDoesNotExist($dir);
    }

    public function testImagesProduceOneFilePerPage(): void
    {
        $doc = $this->scanner()->scan(['driver' => 'wia', 'source' => 'duplex', 'format' => 'png', 'filename' => 'page']);

        self::assertSame(['page.1.png', 'page.2.png'], array_map(static fn ($f) => $f->name(), $doc->files()));
    }

    public function testMergeConvertAndSplit(): void
    {
        $ws = TempWorkspace::create();
        $a = $ws->write('a.jpg', "\xFF\xD8\xFF\xE0");
        $b = $ws->write('odd;name[1].pdf', '%PDF-1.4');
        $scanner = $this->scanner();

        $merged = $scanner->merge([$a, $b . '[0]'], ['pdf' => ['title' => 'Merged']]);
        self::assertCount(1, $merged);
        $argv = $this->calls()[0];
        self::assertContains('--number=0', $argv);
        self::assertContains('--pdftitle=Merged', $argv);
        $import = (string) current(array_filter($argv, static fn ($x) => str_starts_with($x, '--import=')));
        // The path with ';' and '[' was staged under a safe name; the slice is kept.
        self::assertStringNotContainsString('odd;name', $import);
        self::assertStringEndsWith('.pdf[0]', $import);

        $split = $scanner->split($b, true);
        self::assertSame(['scan.1.pdf', 'scan.2.pdf'], array_map(static fn ($f) => $f->name(), $split->files()));

        $png = $scanner->convert($a, 'png');
        self::assertSame('image/png', $png->mimeType());
    }

    public function testEncryptionConfigIsWrittenAndRemoved(): void
    {
        $this->scanner()->scan(['driver' => 'wia', 'encryption' => ['userPassword' => 'secret', 'allowPrinting' => false]]);

        $arg = (string) current(array_filter($this->calls()[0], static fn ($x) => str_starts_with($x, '--encryptconfig=')));
        self::assertNotSame('', $arg);
        self::assertFileDoesNotExist(substr($arg, strlen('--encryptconfig=')));
    }

    public function testListsDevicesAndVersion(): void
    {
        $scanner = $this->scanner();

        self::assertSame(['Fake Scanner A', 'Fake Scanner B'], array_map('strval', $scanner->devices('wia')));
        self::assertSame([], $scanner->devices('escl'));
        self::assertSame('8.6.1', $scanner->version());
    }

    public function testMapsNaps2Errors(): void
    {
        $cases = [
            [['driver' => 'wia', 'device' => 'missing'], 'DEVICE_NOT_FOUND'],
            [['driver' => 'wia', 'source' => 'feeder'], 'SOURCE_UNSUPPORTED'],
            [['driver' => 'sane'], 'DRIVER_UNSUPPORTED'],
            [['driver' => 'wia', 'ocr' => 'fra'], 'OCR_LANGUAGE_MISSING'],
        ];
        foreach ($cases as [$options, $code]) {
            try {
                $this->scanner()->scan($options);
                self::fail("Expected {$code}");
            } catch (Naps2Exception $e) {
                self::assertSame($code, $e->errorCode());
            }
        }
    }

    public function testValidationHappensBeforeAnyProcess(): void
    {
        try {
            $this->scanner()->scan(['dpi' => 0]);
            self::fail('Expected validation error');
        } catch (ValidationException $e) {
            self::assertArrayHasKey('dpi', $e->errors());
        }
        self::assertSame([], $this->calls());
    }

    public function testRejectsMissingImport(): void
    {
        $this->expectException(ValidationException::class);
        $this->scanner()->import('/no/such/file.pdf');
    }

    public function testCancellation(): void
    {
        putenv('FAKE_NAPS2_DELAY=3000');
        $start = microtime(true);
        try {
            $this->scanner()->scan(['driver' => 'wia', 'number' => 5], static fn (): bool => microtime(true) - $start > 0.5);
            self::fail('Expected cancellation');
        } catch (CancelledException) {
            self::assertLessThan(5, microtime(true) - $start);
        }
    }

    public function testTimeout(): void
    {
        putenv('FAKE_NAPS2_DELAY=3000');
        $this->expectException(TimeoutException::class);
        $this->scanner(1)->scan(['driver' => 'wia', 'number' => 5]);
    }
}
