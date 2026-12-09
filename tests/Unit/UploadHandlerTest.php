<?php

declare(strict_types=1);

namespace ScanBridge\Tests\Unit;

use PHPUnit\Framework\TestCase;
use ScanBridge\Exception\UploadException;
use ScanBridge\Http\UploadHandler;
use ScanBridge\Support\TempWorkspace;

final class UploadHandlerTest extends TestCase
{
    private TempWorkspace $ws;

    protected function setUp(): void
    {
        $this->ws = TempWorkspace::create();
    }

    public function testStoresByContentTypeIgnoringClientName(): void
    {
        $src = $this->ws->write('evil.php', "%PDF-1.7\n...");
        $stored = (new UploadHandler($this->ws->path('store')))->store($src);

        self::assertMatchesRegularExpression('/^scan-\d{8}-\d{6}-[0-9a-f]{12}\.pdf$/', $stored->name);
        self::assertSame('application/pdf', $stored->mimeType);
        self::assertFileExists($stored->path);
        self::assertArrayNotHasKey('path', $stored->jsonSerialize());
    }

    public function testProtectsADirectoryItCreatesButLeavesExistingOnesAlone(): void
    {
        $src = $this->ws->write('a.pdf', "%PDF-1.7\n...");
        (new UploadHandler($this->ws->path('new/scans')))->store($src);
        self::assertSame(UploadHandler::DENY_ALL, file_get_contents($this->ws->path('new/scans/.htaccess')));
        self::assertStringContainsString('Require all denied', UploadHandler::DENY_ALL);

        mkdir($this->ws->path('existing'));
        (new UploadHandler($this->ws->path('existing')))->store($this->ws->write('b.pdf', "%PDF-1.7\n..."));
        self::assertFileDoesNotExist($this->ws->path('existing/.htaccess'));
    }

    public function testRejectsDisallowedContent(): void
    {
        $src = $this->ws->write('scan.pdf', '<?php system($_GET["c"]);');
        $this->expectException(UploadException::class);
        $this->expectExceptionMessage('not allowed');
        (new UploadHandler($this->ws->path('store')))->store($src);
    }

    public function testRejectsTypesNotInTheAllowList(): void
    {
        $src = $this->ws->write('a.png', "\x89PNG\r\n\x1A\n....");
        try {
            (new UploadHandler($this->ws->path('store'), allowed: ['pdf']))->store($src);
            self::fail('Expected rejection');
        } catch (UploadException $e) {
            self::assertSame(415, $e->httpStatus());
        }
    }

    public function testEnforcesSizeLimit(): void
    {
        $src = $this->ws->write('a.pdf', '%PDF-' . str_repeat('x', 2000));
        try {
            (new UploadHandler($this->ws->path('store'), maxBytes: 1000))->store($src);
            self::fail('Expected rejection');
        } catch (UploadException $e) {
            self::assertSame('FILE_TOO_LARGE', $e->errorCode());
            self::assertSame(413, $e->httpStatus());
        }
    }

    public function testRejectsNonUploadedFilesInHandle(): void
    {
        $src = $this->ws->write('a.pdf', '%PDF-1.4');
        $this->expectException(UploadException::class);
        (new UploadHandler($this->ws->path('store')))->handle(['name' => 'a.pdf', 'tmp_name' => $src, 'error' => UPLOAD_ERR_OK, 'size' => 8]);
    }

    public function testMapsUploadErrors(): void
    {
        try {
            (new UploadHandler($this->ws->path('store')))->handle(['name' => 'a.pdf', 'tmp_name' => '', 'error' => UPLOAD_ERR_INI_SIZE, 'size' => 0]);
            self::fail('Expected rejection');
        } catch (UploadException $e) {
            self::assertSame('FILE_TOO_LARGE', $e->errorCode());
        }
    }

    public function testFlattensMultiFileEntries(): void
    {
        $entry = ['name' => ['a.pdf', 'b.pdf'], 'tmp_name' => ['/t/1', '/t/2'], 'error' => [0, 0], 'size' => [1, 2]];

        self::assertSame(
            [['name' => 'a.pdf', 'tmp_name' => '/t/1', 'error' => 0, 'size' => 1], ['name' => 'b.pdf', 'tmp_name' => '/t/2', 'error' => 0, 'size' => 2]],
            UploadHandler::files($entry),
        );
        self::assertSame([], UploadHandler::files(null));
    }

    public function testDetectsMagicBytes(): void
    {
        foreach (['%PDF-1' => 'pdf', "\xFF\xD8\xFF\xE0" => 'jpg', "\x89PNG\r\n\x1A\n" => 'png', "II*\x00" => 'tiff', "MM\x00*" => 'tiff', 'BMxx' => 'bmp', 'GIF89a' => null] as $head => $type) {
            self::assertSame($type, UploadHandler::detect($this->ws->write('f' . md5($head), $head . 'rest')));
        }
    }
}
