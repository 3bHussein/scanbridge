<?php

declare(strict_types=1);

namespace ScanBridge\Tests\Unit;

use PHPUnit\Framework\TestCase;
use ScanBridge\Document;
use ScanBridge\DocumentFile;
use ScanBridge\Exception\Naps2NotFoundException;
use ScanBridge\Exception\ScanBridgeException;
use ScanBridge\Exception\ValidationException;
use ScanBridge\Html\Widget;
use ScanBridge\Naps2\ExecutableLocator;
use ScanBridge\Options\ScanOptions;
use ScanBridge\Pdf\EncryptionConfig;
use ScanBridge\Support\Placeholders;
use ScanBridge\Support\TempWorkspace;

final class SupportTest extends TestCase
{
    public function testExpandsDatePlaceholders(): void
    {
        $now = new \DateTimeImmutable('2026-03-04 05:06:07');

        self::assertSame('scan-2026-26-03-04_05-06-07.pdf', Placeholders::expandDate('scan-$(YYYY)-$(YY)-$(MM)-$(DD)_$(hh)-$(mm)-$(ss).pdf', $now));
    }

    public function testNumberPlaceholderPicksLowestFreeNumber(): void
    {
        $taken = ['doc-0001.pdf', 'doc-0002.pdf'];
        $exists = static fn (string $p): bool => in_array($p, $taken, true);

        self::assertSame('doc-0003.pdf', Placeholders::expand('doc-$(nnnn).pdf', null, $exists));
        self::assertSame('doc-7.pdf', Placeholders::withNumber('doc-$(n).pdf', 7));
        self::assertSame(['doc-05.pdf', 5], Placeholders::nextFree('doc-$(nn).pdf', 5, $exists));
    }

    public function testEncryptionXmlIsEscapedAndComplete(): void
    {
        $xml = (new EncryptionConfig('p<&>"', 'owner', ['allowPrinting' => false]))->toXml();
        $doc = new \DOMDocument();
        self::assertTrue($doc->loadXML($xml));
        self::assertSame('p<&>"', $doc->getElementsByTagName('UserPassword')->item(0)?->textContent);
        self::assertSame('false', $doc->getElementsByTagName('AllowPrinting')->item(0)?->textContent);
        self::assertSame('true', $doc->getElementsByTagName('AllowAnnotations')->item(0)?->textContent);
        self::assertSame('true', $doc->getElementsByTagName('EncryptPdf')->item(0)?->textContent);
    }

    public function testEncryptionRequiresAPassword(): void
    {
        $this->expectException(ValidationException::class);
        EncryptionConfig::fromArray(['allowPrinting' => true]);
    }

    public function testEncryptionRejectsUnknownPermission(): void
    {
        $this->expectException(ValidationException::class);
        EncryptionConfig::fromArray(['userPassword' => 'x', 'allowEverything' => true]);
    }

    public function testLocatorUsesConfiguredPathOrCommand(): void
    {
        $locator = new ExecutableLocator('linux', static fn () => false, static fn () => null);

        self::assertSame(['/opt/x/NAPS2.Console.exe'], $locator->locate('/opt/x/NAPS2.Console.exe'));
        self::assertSame(['/usr/bin/naps2', 'console'], $locator->locate('/usr/bin/naps2'));
        self::assertSame(['/Applications/NAPS2.app/Contents/MacOS/NAPS2', 'console'], $locator->locate('/Applications/NAPS2.app'));
        self::assertSame(['flatpak', 'run', 'com.naps2.Naps2', 'console'], $locator->locate(['flatpak', 'run', 'com.naps2.Naps2', 'console']));
    }

    public function testLocatorReadsEnvironment(): void
    {
        $env = static fn (string $k): ?string => $k === 'SCANBRIDGE_NAPS2' ? '["node","fake.js"]' : null;

        self::assertSame(['node', 'fake.js'], (new ExecutableLocator('linux', static fn () => false, $env))->locate());
    }

    public function testLocatorSearchesWellKnownLocations(): void
    {
        $env = static fn (string $k): ?string => ['ProgramFiles' => 'C:\\Program Files', 'PATH' => ''][$k] ?? null;
        $windows = new ExecutableLocator('windows', static fn (string $p) => $p === 'C:\\Program Files\\NAPS2\\NAPS2.Console.exe', $env);
        self::assertSame(['C:\\Program Files\\NAPS2\\NAPS2.Console.exe'], $windows->locate());

        $mac = new ExecutableLocator('macos', static fn (string $p) => str_starts_with($p, '/Applications/'), static fn () => null);
        self::assertSame(['/Applications/NAPS2.app/Contents/MacOS/NAPS2', 'console'], $mac->locate());

        $flatpak = new ExecutableLocator('linux', static fn (string $p) => $p === '/usr/bin/flatpak', static fn () => null);
        self::assertSame(['/usr/bin/flatpak', 'run', 'com.naps2.Naps2', 'console'], $flatpak->locate());
    }

    public function testLocatorFailsClearly(): void
    {
        $this->expectException(Naps2NotFoundException::class);
        (new ExecutableLocator('linux', static fn () => false, static fn () => null))->locate();
    }

    public function testDocumentSavesMultipleFilesWithNumbers(): void
    {
        $ws = TempWorkspace::create();
        $a = $ws->write('a.pdf', '%PDF-a');
        $b = $ws->write('b.pdf', '%PDF-b');
        $doc = new Document([new DocumentFile($a, 'scan.1.pdf'), new DocumentFile($b, 'scan.2.pdf')], $ws);
        $target = TempWorkspace::create();

        $saved = $doc->save($target->path('out/report.pdf'));
        self::assertSame([$target->path('out/report-1.pdf'), $target->path('out/report-2.pdf')], $saved);
        self::assertSame('%PDF-b', file_get_contents($saved[1]));

        // Numbered placeholder continues after existing files.
        $again = $doc->save($target->path('out/report-$(n).pdf'));
        self::assertSame([$target->path('out/report-3.pdf'), $target->path('out/report-4.pdf')], $again);

        // A single file never silently overwrites unless asked to.
        $single = new Document([new DocumentFile($a, 'scan.pdf')]);
        $single->save($target->path('out/report-1.pdf'), overwrite: true);
        self::assertSame('%PDF-a', file_get_contents($target->path('out/report-1.pdf')));
        $this->expectException(ScanBridgeException::class);
        $single->save($target->path('out/report-1.pdf'));
    }

    public function testDocumentWorkspaceIsRemoved(): void
    {
        $ws = TempWorkspace::create();
        $dir = $ws->path();
        $doc = new Document([new DocumentFile($ws->write('a.pdf', 'x'), 'a.pdf')], $ws);
        self::assertSame('x', $doc->contents());
        $doc->discard();
        self::assertDirectoryDoesNotExist($dir);
    }

    public function testWorkspaceRejectsTraversal(): void
    {
        $this->expectException(ScanBridgeException::class);
        TempWorkspace::create()->path('../etc/passwd');
    }

    public function testFluentOptions(): void
    {
        $options = ScanOptions::make()->driver('wia')->duplex()->dpi(300)->grayscale()->pdf()->ocr(['eng', 'deu'])->pdfA()->split(5)->toArray();

        self::assertSame(['driver' => 'wia', 'source' => 'duplex', 'dpi' => 300, 'bitDepth' => 'gray', 'format' => 'pdf', 'ocr' => ['eng', 'deu'], 'pdf' => ['compat' => 'A2-b'], 'split' => 5], $options);
    }

    #[\PHPUnit\Framework\Attributes\RunInSeparateProcess]
    public function testCsrfVerifyTreatsNonStringInputAsAMismatch(): void
    {
        ini_set('session.use_cookies', '0');
        ini_set('session.cache_limiter', '');
        $token = \ScanBridge\Http\Csrf::token();

        self::assertTrue(\ScanBridge\Http\Csrf::verify($token));
        self::assertFalse(\ScanBridge\Http\Csrf::verify('wrong'));
        // _token[]=x arrives as an array; it must fail, not throw a TypeError (a 500 that leaks paths).
        self::assertFalse(\ScanBridge\Http\Csrf::verify([$token]));
        self::assertFalse(\ScanBridge\Http\Csrf::verify(123));
        $_POST['_token'] = [$token];
        self::assertFalse(\ScanBridge\Http\Csrf::verify());
    }

    public function testWidgetEscapesAttributes(): void
    {
        $html = Widget::render(['assets' => '/a"b', 'upload-url' => '/up?x=1&y="><script>', 'csrf-token' => 't', 'unknown' => 'nope', 'ocr' => true]);

        self::assertStringContainsString('src="/a&quot;b/scanbridge-ui.js"', $html);
        self::assertStringContainsString('upload-url="/up?x=1&amp;y=&quot;&gt;&lt;script&gt;"', $html);
        self::assertStringNotContainsString('unknown', $html);
        self::assertStringContainsString(' ocr>', $html);
    }

    public function testWidgetPassesUiOptionAttributes(): void
    {
        $html = Widget::render(['simple' => true, 'save-label' => 'Attach', 'offline-help' => 'Call IT', 'download-url' => 'https://intranet/agent.exe']);

        self::assertStringContainsString(' simple ', $html);
        self::assertStringContainsString('save-label="Attach"', $html);
        self::assertStringContainsString('offline-help="Call IT"', $html);
        self::assertStringContainsString('download-url="https://intranet/agent.exe"', $html);
    }

    public function testWidgetDialogRendersButtonDialogAndLazyLoader(): void
    {
        $html = Widget::dialog(
            ['id' => 'scan-a', 'assets' => '/js/', 'target-input' => '#file', 'attach-label' => 'Use <it>', 'format' => 'pdf'],
            'Scan "now"',
            ['class' => 'btn primary', 'onclick' => 'evil()', 'type' => 'submit', 'bad name' => 'x'],
        );

        self::assertStringContainsString('<button type="button" data-scanbridge-open="scan-a-dialog" class="btn primary">Scan &quot;now&quot;</button>', $html);
        self::assertStringContainsString('<dialog id="scan-a-dialog"', $html);
        self::assertStringContainsString('<scanbridge-scanner id="scan-a" target-input="#file" attach-label="Use &lt;it&gt;" format="pdf">', $html);
        self::assertStringNotContainsString('evil', $html);
        self::assertStringNotContainsString('type="submit"', $html);
        self::assertStringNotContainsString('bad name', $html);
        // The script is not loaded eagerly: only a module that imports it on click.
        self::assertStringNotContainsString('<script type="module" src=', $html);
        self::assertStringContainsString('"src":"/js/scanbridge-ui.js"', $html);
        self::assertStringContainsString('scanbridge:attached', $html);
        self::assertStringContainsString('scanbridge:uploaded', $html);
        // No nested <form>: the dialog may be placed inside the page's own form.
        self::assertStringNotContainsString('<form', $html);
        self::assertStringContainsString('<button type="button" data-scanbridge-close', $html);
    }

    public function testWidgetDialogScriptCannotBeBrokenOutOf(): void
    {
        $html = Widget::dialog(['id' => 'x</script><script>alert(1)//', 'assets' => '/a</script>']);

        self::assertSame(1, substr_count($html, '<script'), 'only the one inline module script; nothing injected');
        self::assertSame(1, substr_count($html, '</script>'));
    }
}
