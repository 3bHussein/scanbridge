<?php

declare(strict_types=1);

namespace ScanBridge\Tests\Integration;

use PHPUnit\Framework\TestCase;
use ScanBridge\Exception\Naps2Exception;
use ScanBridge\Scanner;
use ScanBridge\Support\TempWorkspace;

/**
 * Runs against a real NAPS2 installation. Opt in with:
 *   SCANBRIDGE_TEST_NAPS2=1              import/convert/merge/split/encrypt (no scanner needed)
 *   SCANBRIDGE_TEST_DEVICE="LiDE 300"   also scan from this device (flatbed, low DPI)
 *   SCANBRIDGE_TEST_DRIVER=wia          driver for the device test (default: platform default)
 */
final class RealNaps2Test extends TestCase
{
    private Scanner $scanner;
    private TempWorkspace $ws;

    protected function setUp(): void
    {
        if (getenv('SCANBRIDGE_TEST_NAPS2') !== '1') {
            self::markTestSkipped('Set SCANBRIDGE_TEST_NAPS2=1 to run against a real NAPS2 install.');
        }
        $this->scanner = Scanner::connect(['transport' => 'local', 'timeout' => 300]);
        $this->ws = TempWorkspace::create();
    }

    /** A real 2-page PDF made by NAPS2 itself from a generated PNG. */
    private function samplePdf(): string
    {
        $png = $this->ws->path('page.png');
        $img = imagecreatetruecolor(400, 300);
        imagefill($img, 0, 0, imagecolorallocate($img, 255, 255, 255));
        imagestring($img, 5, 20, 20, 'ScanBridge test page', imagecolorallocate($img, 0, 0, 0));
        imagepng($img, $png);

        return $this->scanner->merge([$png, $png])->save($this->ws->path('sample.pdf'))[0];
    }

    public function testVersion(): void
    {
        self::assertMatchesRegularExpression('/^\d+\.\d+/', $this->scanner->version());
    }

    public function testMergeSplitConvertSlice(): void
    {
        if (!function_exists('imagecreatetruecolor')) {
            self::markTestSkipped('ext-gd is needed to generate the sample image.');
        }
        $pdf = $this->samplePdf();

        self::assertCount(2, $this->scanner->split($pdf, true));
        self::assertCount(2, $this->scanner->convert($pdf, 'png'));
        self::assertCount(1, $this->scanner->convert($pdf . '[-1]', 'jpg', ['jpegQuality' => 50]));
        self::assertCount(1, $this->scanner->convert($pdf, 'tiff', ['tiffComp' => 'lzw']));
        self::assertSame('image/tiff', $this->scanner->convert($pdf, 'tiff')->mimeType());

        $rotated = $this->scanner->convert($pdf . '[0]', 'png', ['rotate' => 90]);
        [$w, $h] = getimagesize($rotated->first()->path()) ?: [0, 0];
        self::assertGreaterThan($w, $h);
    }

    public function testEncryptedPdfNeedsPassword(): void
    {
        if (!function_exists('imagecreatetruecolor')) {
            self::markTestSkipped('ext-gd is needed to generate the sample image.');
        }
        $encrypted = $this->scanner->import($this->samplePdf(), ['encryption' => ['userPassword' => 'u-pass', 'ownerPassword' => 'o'], 'pdf' => ['title' => '--force -v']]);
        $file = $encrypted->save($this->ws->path('enc.pdf'))[0];
        self::assertStringContainsString('/Encrypt', (string) file_get_contents($file));

        self::assertCount(2, $this->scanner->split($file, true, ['importPassword' => 'u-pass']));
        $this->expectException(Naps2Exception::class);
        $this->scanner->split($file, true);
    }

    public function testScanFromRealDevice(): void
    {
        $device = getenv('SCANBRIDGE_TEST_DEVICE');
        if (!$device) {
            self::markTestSkipped('Set SCANBRIDGE_TEST_DEVICE to scan from real hardware.');
        }
        $driver = getenv('SCANBRIDGE_TEST_DRIVER') ?: null;
        $names = array_map('strval', $this->scanner->devices($driver));
        self::assertNotEmpty(array_filter($names, static fn ($n) => stripos($n, $device) !== false), 'Device not listed: ' . implode(', ', $names));

        $doc = $this->scanner->scan(array_filter(['driver' => $driver, 'device' => $device, 'source' => 'glass', 'dpi' => 100, 'bitDepth' => 'gray', 'format' => 'pdf']));
        self::assertStringStartsWith('%PDF', $doc->contents());
    }
}
