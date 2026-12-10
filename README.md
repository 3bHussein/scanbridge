# ScanBridge

**Document scanning for every PHP application, powered by [NAPS2](https://www.naps2.com).**
Scan from the browser on Windows, macOS and Linux, edit pages, and save the result to Core PHP, Laravel, Symfony or any other PHP app. Or call NAPS2 directly from PHP for server-side scanning and document processing.

[![CI](https://github.com/tahir242/scanbridge/actions/workflows/ci.yml/badge.svg)](https://github.com/tahir242/scanbridge/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

```php
$scanner = Scanner::connect();

$devices = $scanner->devices();

$document = $scanner->scan([
    'driver' => 'twain',
    'source' => 'duplex',
    'dpi' => 300,
    'format' => 'pdf',
    'ocr' => true,
]);

$document->save('/storage/documents/scan.pdf');
```

```html
<scanbridge-scanner upload-url="/upload.php" csrf-token="…"></scanbridge-scanner>
```

## Contents

- [How it works](#how-it-works)
- [Features](#features)
- [Requirements](#requirements)
- [Install the agent](#install-the-agent) (each user's computer)
- [Add a scanner to your Upload button](docs/embedding.md)
- [Core PHP](#core-php) · [Laravel](#laravel) · [Other frameworks](#other-frameworks) · [JavaScript](#javascript)
- [Platform support](#platform-support)
- [Security](#security)
- [Documentation](#documentation)
- [Development](#development)

## How it works

A web server cannot reach the scanner on a visitor's desk. ScanBridge puts a small **agent** on that computer. The browser talks to it over `http://127.0.0.1`, the agent runs NAPS2.Console, and the browser uploads the finished document to your PHP app.

```
 User's computer                                              Your server
┌────────────────────────────────────────────────────┐      ┌───────────────────────┐
│  Browser (your page + <scanbridge-scanner>)        │      │  PHP app              │
│     │  REST + token, 127.0.0.1:17821   ▲ upload ───┼─────►│  UploadHandler /      │
│     ▼                                  │           │      │  Laravel route        │
│  ScanBridge agent ──► NAPS2.Console ──► scanner    │      │                       │
│  (pairing, origin checks, job queue)               │      │  Scanner::connect()   │
└────────────────────────────────────────────────────┘      │  (server-side NAPS2)  │
                                                            └───────────────────────┘
```

| Part | Path | What it is |
|---|---|---|
| PHP SDK | `src/` | Framework-free. `Scanner`, fluent `ScanOptions`, `Document`, upload handler, CSRF helper, widget renderer. Runs NAPS2 locally or through an agent. |
| Laravel integration | `src/Laravel/` | Auto-discovered service provider, `Scanner` facade, config, upload route, `@scanbridge` Blade directive, events. |
| Local agent | `agent/` | Zero-dependency Node.js service, also shipped as a single executable. REST API, pairing, job queue, page sessions. |
| Browser SDK + UI | `js/` | `ScanBridgeClient` (ES module) and the `<scanbridge-scanner>` web component. No framework required. |
| Option spec | `spec/` | One JSON file describing every NAPS2 option. PHP and the agent both read it, and both are tested against the same fixtures. |

## Features

- **Every NAPS2.Console option**: all 54 options of NAPS2 8.6.1, mapped in [docs/options.md](docs/options.md) (a test fails if one is missing).
- **Devices**: discovery for WIA, TWAIN, eSCL, SANE and Apple ImageCaptureCore (whichever the OS supports); flatbed, feeder and duplex sources.
- **Scan settings**: DPI, paper size (named or custom like `210x297mm`), color, gray or black & white, NAPS2 profiles, multiple scans, delays.
- **Processing**: deskew, rotation, page ordering (interleave, deinterleave and their alternates, reverse), splitting (per page, per scan, Patch-T, N pages).
- **Output**: PDF, JPEG, PNG, BMP, TIFF; JPEG quality; TIFF compression; PDF metadata; PDF/A-1b/2b/3b/3u; encryption with permissions.
- **OCR** in any installed language (`'ocr' => 'eng+fra'`), plus component install (`ocr-eng`, …).
- **Import, merge, convert and slice** existing PDFs and images (`file.pdf[2:]`), including password-protected PDFs.
- **Email** through the user's mail client (`--email`, `--to`, `--autosend`, …).
- **Filename placeholders**: `$(YYYY)$(MM)$(DD)`, `$(nnnn)` and the rest, in PHP too.
- **Progress, cancellation and timeouts**, with stable error codes (`DEVICE_NOT_FOUND`, `OCR_LANGUAGE_MISSING`, …).
- **Browser UI**: agent detection, pairing, scanner selection, settings, live progress, thumbnails, preview, drag-to-reorder, rotate, delete, **page editor** (crop, straighten, flip, brightness, contrast, gamma, grayscale, black & white, undo), scan again to append, drag-and-drop import, OCR/PDF options, download, upload. Light and dark themes, keyboard access, responsive layout.

## Requirements

| Where | Needs |
|---|---|
| PHP app | PHP 8.1+, `ext-json`, `ext-mbstring` (`ext-fileinfo` recommended). No other Composer dependencies. |
| User's computer (browser scanning) | [NAPS2](https://www.naps2.com/download) 8.x (tested with 8.6.1) and the ScanBridge agent (single executable, or Node.js 18.17+). |
| Server (server-side scanning) | NAPS2 on the same machine, or a reachable agent. |

## Install the agent

Detailed guides: [Windows](docs/installation-windows.md) · [macOS](docs/installation-macos.md) · [Linux](docs/installation-linux.md).

1. Install NAPS2 from <https://www.naps2.com/download>.
2. Download the agent for your OS from the [releases page](https://github.com/tahir242/scanbridge/releases) and **open it** (double-click on Windows).

That's it. The agent installs itself for the current user without administrator rights, runs in the background, starts at every login and shows up in *Settings → Apps* on Windows for uninstalling. Opening a newer version upgrades it. For IT: `scanbridge-agent install --quiet --origins https://app.example.com`. Details: [Windows](docs/installation-windows.md#2-scanbridge-agent-each-users-computer).

```bash
scanbridge-agent status   # installed? running? NAPS2 found?
scanbridge-agent doctor   # lists scanners for every driver
```

With Node.js instead: `npm install -g @scanbridge/agent`, then `scanbridge-agent start`.

The first time a website asks to scan, the agent shows a 6-digit **pairing code** in its console and as a desktop notification. The user types it into the page once. Optionally restrict which sites may ask:

```bash
scanbridge-agent origins add https://app.example.com
```

## Core PHP

```bash
composer require scanbridge/scanbridge
```

**Browser scanning.** Publish `js/src` somewhere public (for example `/assets/scanbridge`), then:

```php
use ScanBridge\Html\Widget;
use ScanBridge\Http\Csrf;

echo Widget::render([
    'assets' => '/assets/scanbridge',
    'upload-url' => '/upload.php',
    'csrf-token' => Csrf::token(),
    'format' => 'pdf',
    'ocr' => 'eng',
]);
```

```php
// upload.php
use ScanBridge\Http\{Csrf, UploadHandler};

if (!Csrf::verify()) { http_response_code(403); exit; }
$handler = new UploadHandler('/var/app/storage/scans', maxBytes: 50 * 1024 * 1024, allowed: ['pdf']);
$stored = array_map(fn ($f) => $handler->handle($f), UploadHandler::files($_FILES['document'] ?? null));
echo json_encode(['files' => $stored]);   // name, mimeType, size (never the server path)
```

**Server-side scanning and processing:**

```php
use ScanBridge\Scanner;
use ScanBridge\Options\ScanOptions;

$scanner = Scanner::connect();                        // auto: local NAPS2, else the agent

foreach ($scanner->devices('all') as $device) {       // every driver on this OS
    echo "{$device->driver}: {$device->name}\n";
}

$doc = $scanner
    ->onProgress(fn ($e) => print("{$e->message}\n"))
    ->scan(ScanOptions::make()
        ->driver('wia')->device('LiDE 300')
        ->feeder()->dpi(300)->grayscale()->pageSize('a4')->deskew()
        ->pdf()->ocr(['eng', 'deu'])->pdfA('A2-b')
        ->pdfMetadata(['title' => 'Contract', 'author' => 'Legal'])
        ->encrypt(['ownerPassword' => 's3cret', 'allowDocumentModification' => false])
        ->scans(3)->delay(2000)->split(10));

$doc->save('/archive/contract-$(YYYY)$(MM)$(DD)-$(nn).pdf');

$scanner->merge(['a.pdf', 'b.jpg', 'c.pdf[0]']);           // combine
$scanner->convert('scan.tiff', 'pdf', ['ocr' => 'eng']);   // convert + OCR
$scanner->split('book.pdf', 20);                           // 20 pages per file
$scanner->import('locked.pdf', ['importPassword' => '…']); // encrypted input
$scanner->installComponent('ocr-fra');
```

### An Upload button that opens the scanner

```php
<input id="attachment" type="file" name="attachment">
<?= ScanBridge\Html\Widget::dialog(['assets' => '/assets/scanbridge', 'target-input' => '#attachment'], 'Scan instead…') ?>
```

The button opens the scanner in a dialog. Users can scan several pages, edit and reorder them,
then press *Attach to form*. One multi-page PDF goes into `#attachment`, and your form submits it
as a normal upload. To upload immediately instead, set `upload-url`. See [docs/embedding.md](docs/embedding.md).

More: [examples/core-php](examples/core-php) (including [upload-button](examples/core-php/upload-button)), the working [demo](demo), and the [PHP API reference](docs/php-api.md).

## Laravel

```bash
composer require scanbridge/scanbridge
php artisan vendor:publish --tag=scanbridge-assets
```

```blade
@scanbridge(['format' => 'pdf', 'ocr' => 'eng'])
```

Uploads go to the built-in `scanbridge.upload` route (CSRF-protected, stored on a configurable disk) and fire `DocumentUploaded`. Server-side work uses the same API through the facade:

```php
use ScanBridge\Laravel\Facades\Scanner;

$document = Scanner::scan(['driver' => 'twain', 'source' => 'duplex', 'dpi' => 300, 'format' => 'pdf', 'ocr' => true]);
Storage::put('scans/scan.pdf', $document->contents());
```

See [docs/laravel.md](docs/laravel.md) and [examples/laravel](examples/laravel).

## Other frameworks

The SDK has no framework dependencies. In Symfony, Slim, CodeIgniter and others:

- register `ScanBridge\Scanner` as a service with a factory calling `Scanner::connect([...])`;
- render the widget with `Widget::render()` (or write the `<scanbridge-scanner>` tag yourself) and pass your framework's CSRF token;
- in your upload controller, call `(new UploadHandler($dir))->store($uploadedFile->getRealPath())` after your framework has validated the upload.

## JavaScript

```js
import { ScanBridgeClient, uploadFiles } from '/assets/scanbridge/scanbridge.js';

const client = new ScanBridgeClient();
const status = await client.status();             // { reachable, paired, naps2, ... }
if (!status.paired) {
  const { pairingId } = await client.requestPairing();
  await client.confirmPairing(pairingId, prompt('Code shown by the agent'));
}
const session = await client.createSession();
await session.scan({ driver: 'wia', source: 'feeder', dpi: 300 }, { onProgress: (e) => console.log(e.message) });
await session.rotate(session.pages[0].id, 90);
await session.move(2, 0);
await session.editPage(session.pages[0].id, { angle: -1.2, crop: { x: 0.03, y: 0.03, width: 0.94, height: 0.94 }, brightness: 10 });
const result = await session.export({ format: 'pdf', ocr: 'eng' });
await uploadFiles('/upload.php', result.files, { csrfToken });
```

Reference: [docs/javascript.md](docs/javascript.md). Agent REST API: [docs/agent.md](docs/agent.md).

## Platform support

What is **implemented**, and what has been **verified on real hardware**. Rows marked "not yet verified" are implemented and covered by automated tests against a NAPS2 simulator, but have not been run against a physical scanner on that OS. Reports and PRs to fill this in are very welcome.

| | Windows | macOS | Linux |
|---|---|---|---|
| Drivers (NAPS2) | WIA, TWAIN, eSCL | Apple, SANE, eSCL | SANE, eSCL |
| NAPS2 auto-detection | ✅ verified (Program Files) | implemented, not yet verified | implemented (deb/rpm, Flatpak), not yet verified |
| Device listing | ✅ verified: WIA and TWAIN (CanoScan LiDE 300); eSCL discovery runs (no eSCL device was available) | not yet verified | not yet verified |
| Flatbed scan | ✅ verified: WIA (LiDE 300) | not yet verified | not yet verified |
| Feeder / duplex scan | implemented; unsupported-feeder error verified on a flatbed | not yet verified | not yet verified |
| Import / merge / convert / split / encrypt | ✅ verified with NAPS2 8.6.1 | not yet verified | not yet verified |
| Agent + browser UI | ✅ verified (pairing, scan, rotate, export, upload) | not yet verified | not yet verified |
| OCR | error path verified (`OCR_LANGUAGE_MISSING`); OCR output needs `--install ocr-xxx` | not yet verified | not yet verified |

CI runs the full test suite on Windows, macOS and Linux using the simulator.

## Security

The agent is a local service that can operate hardware, so it is locked down by default:

- Listens on **127.0.0.1 only**. **Host header checks** block DNS rebinding.
- **Pairing**: a website gets a token only after the user types a code shown on their own screen. Tokens are **bound to the origin**, stored only as SHA-256 hashes, and revocable. Server tokens are rejected when sent from a browser.
- **CORS** is reflected only for allowed or paired origins; Private Network Access preflights are handled.
- **No shell, ever**: NAPS2 runs with an argument array, and every value uses `--option=value` so text such as `-v` cannot become a flag. Every option is validated against the spec (types, ranges, enums, control characters).
- Clients **cannot set paths**: output, import and encryption files are agent-generated in a private (0700) temp directory. Interactive options are refused. Email, profiles and component installs are **off** unless enabled.
- Uploads are checked by **content** (magic bytes), not name or MIME type, and are size-limited. Jobs, sessions and uploads are **private to the client** that created them and expire.
- Errors and logs **never contain local paths, tokens or passwords**.

Details: [docs/security.md](docs/security.md). Report vulnerabilities privately as described in [SECURITY.md](SECURITY.md).

## Documentation

| Topic | File |
|---|---|
| Every NAPS2 option ↔ SDK key | [docs/options.md](docs/options.md) |
| Scanner behind your Upload button (dialog, multi-page PDF, form or upload) | [docs/embedding.md](docs/embedding.md) |
| PHP API | [docs/php-api.md](docs/php-api.md) |
| Laravel | [docs/laravel.md](docs/laravel.md) |
| JavaScript SDK and web component | [docs/javascript.md](docs/javascript.md) |
| Agent: CLI, configuration, REST API | [docs/agent.md](docs/agent.md) |
| Architecture and design decisions | [docs/architecture.md](docs/architecture.md) |
| Security model | [docs/security.md](docs/security.md) |
| OS-specific notes and limitations | [docs/platform-notes.md](docs/platform-notes.md) |

## Development

```bash
composer install && composer test          # PHP: unit, integration (simulator), Laravel
cd agent && npm test                        # agent
cd js && npm test                           # browser SDK
php -S localhost:8000                       # then open http://localhost:8000/demo/
docker compose run --rm test               # everything on Linux
```

Real-hardware tests are opt-in:

```bash
SCANBRIDGE_TEST_NAPS2=1 SCANBRIDGE_TEST_DEVICE="LiDE 300" vendor/bin/phpunit tests/Integration/RealNaps2Test.php
```

See [CONTRIBUTING.md](CONTRIBUTING.md). ScanBridge is an independent project and is not affiliated with NAPS2. NAPS2 is © NAPS2 contributors and licensed under GPL-2.0; ScanBridge only calls its command-line interface.

## License

[MIT](LICENSE)
