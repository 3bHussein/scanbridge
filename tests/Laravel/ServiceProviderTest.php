<?php

declare(strict_types=1);

namespace ScanBridge\Tests\Laravel;

use Illuminate\Http\UploadedFile;
use Illuminate\Support\Facades\Blade;
use Illuminate\Support\Facades\Event;
use Illuminate\Support\Facades\Storage;
use Orchestra\Testbench\TestCase;
use ScanBridge\Laravel\Events\DocumentUploaded;
use ScanBridge\Laravel\Events\ScanCompleted;
use ScanBridge\Laravel\Events\ScanProgress;
use ScanBridge\Laravel\Facades\Scanner;
use ScanBridge\Laravel\ScanBridgeServiceProvider;
use ScanBridge\Tests\Integration\FakeNaps2;

final class ServiceProviderTest extends TestCase
{
    use FakeNaps2;

    protected function getPackageProviders($app): array
    {
        return [ScanBridgeServiceProvider::class];
    }

    protected function getPackageAliases($app): array
    {
        return ['Scanner' => Scanner::class];
    }

    protected function defineEnvironment($app): void
    {
        $app['config']->set('app.key', 'base64:' . base64_encode(str_repeat('k', 32)));
        $app['config']->set('scanbridge.transport', 'local');
        $app['config']->set('scanbridge.naps2', self::fakeCommand());
        $app['config']->set('scanbridge.upload.disk', 'scans');
        $app['config']->set('filesystems.disks.scans', ['driver' => 'local', 'root' => sys_get_temp_dir() . '/scanbridge-laravel-test']);
    }

    public function testFacadeScansAndDispatchesEvents(): void
    {
        Event::fake([ScanCompleted::class, ScanProgress::class]);

        $doc = Scanner::scan(['driver' => 'wia', 'format' => 'pdf']);

        self::assertStringStartsWith('%PDF', $doc->contents());
        Event::assertDispatched(ScanCompleted::class, static fn (ScanCompleted $e) => $e->operation === 'scan');
        Event::assertDispatched(ScanProgress::class);
    }

    public function testUploadRouteStoresDocument(): void
    {
        Storage::fake('scans');
        Event::fake([DocumentUploaded::class]);

        $response = $this->post(route('scanbridge.upload'), [
            'document' => UploadedFile::fake()->createWithContent('scan.pdf', "%PDF-1.7\nhello"),
        ]);

        $response->assertCreated();
        $path = $response->json('files.0.path');
        self::assertStringStartsWith('scans/scan-', $path);
        Storage::disk('scans')->assertExists($path);
        Event::assertDispatched(DocumentUploaded::class, static fn (DocumentUploaded $e) => $e->path === $path && $e->mimeType === 'application/pdf');
    }

    public function testUploadRouteRejectsOtherContent(): void
    {
        Storage::fake('scans');

        $this->post(route('scanbridge.upload'), [
            'document' => UploadedFile::fake()->createWithContent('scan.pdf', '<?php echo 1;'),
        ])->assertStatus(415)->assertJsonPath('error.code', 'TYPE_NOT_ALLOWED');

        $this->post(route('scanbridge.upload'), [])->assertStatus(400)->assertJsonPath('error.code', 'NO_FILE');
    }

    public function testUploadAcceptsMultipleFiles(): void
    {
        Storage::fake('scans');

        $this->post(route('scanbridge.upload'), [
            'document' => [
                UploadedFile::fake()->createWithContent('a.pdf', '%PDF-1.7 a'),
                UploadedFile::fake()->createWithContent('b.png', "\x89PNG\r\n\x1A\nb"),
            ],
        ])->assertCreated()->assertJsonCount(2, 'files');
    }

    public function testBladeDirectiveRendersWidget(): void
    {
        $this->startSession();
        $html = Blade::render("@scanbridge(['format' => 'pdf', 'ocr' => 'eng'])");

        self::assertStringContainsString('<scanbridge-scanner', $html);
        self::assertStringContainsString('upload-url="' . e(route('scanbridge.upload')) . '"', $html);
        self::assertStringContainsString('csrf-token=', $html);
        self::assertStringContainsString('ocr="eng"', $html);
        self::assertStringContainsString('src="/vendor/scanbridge/scanbridge-ui.js"', $html);
    }

    public function testBladeDialogDirective(): void
    {
        $this->startSession();
        $upload = Blade::render("@scanbridgeDialog(['format' => 'pdf'], 'Upload')");
        self::assertStringContainsString('>Upload</button>', $upload);
        self::assertStringContainsString('upload-url="' . e(route('scanbridge.upload')) . '"', $upload);
        self::assertStringContainsString('csrf-token=', $upload);

        // With target-input the document goes into the form, so no upload URL is added.
        $attach = Blade::render("@scanbridgeDialog(['target-input' => '#file'])");
        self::assertStringContainsString('target-input="#file"', $attach);
        self::assertStringNotContainsString('upload-url=', $attach);
        self::assertStringContainsString('>Scan document</button>', $attach);
    }
}
