# PHP API

Namespace `ScanBridge\`. PHP 8.1+. No extensions beyond the defaults (`proc_open`, `json`, `fileinfo` recommended).

## Scanner

```php
use ScanBridge\Scanner;

$scanner = Scanner::connect([
    'transport' => 'auto',          // auto | local | agent
    'naps2'     => null,            // console path, or a command array, e.g. ['flatpak', 'run', 'com.naps2.Naps2', 'console']
    'timeout'   => 600,             // seconds per NAPS2 run
    'temp_dir'  => null,            // defaults to sys_get_temp_dir()
    'agent'     => ['url' => 'http://127.0.0.1:17821', 'token' => getenv('SCANBRIDGE_AGENT_TOKEN')],
]);
```

`auto` uses NAPS2 on this machine when it is found, otherwise the agent (when an agent URL or token is configured).
These environment variables are read when the matching option is not given: `SCANBRIDGE_TRANSPORT`, `SCANBRIDGE_NAPS2` (a path or a JSON array),
`SCANBRIDGE_AGENT_URL` and `SCANBRIDGE_AGENT_TOKEN`.

| Method | Returns | Description |
|---|---|---|
| `devices(?string $driver = null)` | `Device[]` | Devices for one driver; `null` = the OS default driver, `'all'` = every driver on this OS. |
| `scan(array\|ScanOptions $options = [], ?callable $isCancelled = null)` | `Document` | Scan (any number of `scans`, with `delay`, `order`, `split`, OCR, …). |
| `import(string\|array $files, $options = [])` | `Document` | Import PDFs or images, with all output options. A path may carry a NAPS2 slice (0-based): `'in.pdf[0:3]'`, `'in.pdf[-1]'`. |
| `merge(array $files, $options = [])` | `Document` | `import` into a single output file. |
| `convert(string $file, string $format, $options = [])` | `Document` | Convert, e.g. a PDF to `png` (one file per page). |
| `split(string $file, bool\|int\|string $mode = true, $options = [])` | `Document` | `true` = one file per page, an int = N pages per file, `'scans'`/`'patcht'` modes. |
| `installComponent(string $component)` | `void` | `ocr-eng`, `ocr-deu`, … (NAPS2 `--install`). |
| `version()` | `string` | NAPS2 version. |
| `capabilities()` | `array` | Platform, drivers, formats, page sizes, OCR languages. |
| `onProgress(fn (ProgressEvent $e))`, `onCompleted(fn (string $op, Document $d))`, `onFailed(fn (string $op, Throwable $e))` | `self` | Listeners. |

**Cancellation.** Pass `$isCancelled`, a closure that returns `true` to stop. It is polled about every 100 ms and kills the NAPS2 process tree.
Cancellation throws `CancelledException`.

## Options

Friendly keys (see [options.md](options.md) for the complete generated table):

```php
$scanner->scan([
    'driver' => 'twain', 'device' => 'CanoScan', 'source' => 'duplex',
    'dpi' => 300, 'pageSize' => 'a4', 'bitDepth' => 'gray', 'deskew' => true, 'rotate' => 90,
    'scans' => 3, 'delay' => 2000, 'order' => 'interleave', 'reverse' => false,
    'format' => 'pdf', 'filename' => 'scan-$(YYYY)$(MM)$(DD)',
    'ocr' => 'eng+deu',
    'pdf' => ['title' => 'Invoice', 'author' => 'Me', 'subject' => '…', 'keywords' => 'a, b', 'compat' => 'A2-b'],
    'encryption' => ['ownerPassword' => '…', 'userPassword' => '…', 'allowPrinting' => true, 'allowContentCopying' => false],
    'jpegQuality' => 90, 'tiffComp' => 'lzw',
    'split' => true,
]);
```

or the fluent builder:

```php
use ScanBridge\Options\ScanOptions;

$doc = $scanner->scan(ScanOptions::make()->driver('wia')->feeder()->dpi(200)->grayscale()->pdf()->ocr('eng')->pdfA());
```

Every value is validated against `spec/naps2-options.json` before NAPS2 runs. An invalid key, a value out of range,
mutually exclusive options or a missing requirement throws `ValidationException`. Call `->errors()` to get the
per-field messages. Unknown keys are rejected, never passed through.

## Document

| Method | Description |
|---|---|
| `files(): DocumentFile[]`, `first()`, `count()`, `isEmpty()`, iteration | The output files, in page order. |
| `contents()`, `mimeType()` | The first file's contents and MIME type (convenience for single-file results). |
| `save(string $path, bool $overwrite = false): string[]` | Save to a path. Supports placeholders: `$(YYYY) $(YY) $(MM) $(DD) $(hh) $(mm) $(ss)` and `$(n)`, `$(nn)`, `$(nnn)`… With several files and no `$(n…)`, files are saved as `name.1.ext`, `name.2.ext`. Without `$overwrite`, an existing file causes an error, or `$(n)` picks the next free number. |
| `saveTo(string $dir, bool $overwrite = false)` | Keep the generated names. |
| `log(): string[]` | NAPS2 output lines (paths sanitized). |
| `discard()` | Delete the temporary files now (otherwise this happens on destruct). |

`DocumentFile`: `name()`, `extension()`, `mimeType()`, `size()`, `path()`, `contents()`, `stream()`, `toDataUri()`, `saveAs()`.

## Errors

All exceptions extend `ScanBridge\Exception\ScanBridgeException` and have `errorCode()`:

| Exception | Codes |
|---|---|
| `ValidationException` | `INVALID_OPTIONS` (`errors()` lists the fields) |
| `Naps2NotFoundException` | `NAPS2_NOT_FOUND` |
| `Naps2Exception` | `DEVICE_NOT_FOUND`, `SOURCE_UNSUPPORTED`, `DRIVER_UNSUPPORTED`, `DEVICE_BUSY`, `PAPER_EMPTY`, `DEVICE_OFFLINE`, `NO_PAGES`, `IMPORT_FAILED`, `SAVE_FAILED`, `FILE_EXISTS`, `OCR_LANGUAGE_MISSING`, `INVALID_ARGUMENTS`, `NO_OUTPUT`, `NAPS2_ERROR` |
| `TimeoutException`, `CancelledException` | `TIMEOUT`, `CANCELLED` |
| `AgentException`, `AgentConnectionException` | the agent's error code, `AGENT_UNREACHABLE` |
| `UploadException` | `NO_FILE`, `EMPTY_FILE`, `FILE_TOO_LARGE`, `TYPE_NOT_ALLOWED`, `UPLOAD_PARTIAL`, `UPLOAD_FAILED`, `MULTIPLE_FILES`, `STORAGE_FAILED` |

Messages never include temp paths or tokens.

## Receiving browser uploads

```php
use ScanBridge\Http\{Csrf, UploadHandler};

if (!Csrf::verify($_SERVER['HTTP_X_CSRF_TOKEN'] ?? null)) { http_response_code(403); exit; }

$handler = new UploadHandler(__DIR__ . '/storage', maxBytes: 50 * 1024 * 1024, allowed: ['pdf', 'jpg', 'png', 'tiff']);
foreach (UploadHandler::files($_FILES['document'] ?? null) as $file) {
    $stored = $handler->handle($file);   // StoredFile { path, name, mimeType, size }
}
```

The type is detected from magic bytes (the client's MIME type and extension are ignored). Stored names are random.
`Csrf::token()` starts the session if needed.

`ScanBridge\Html\Widget::dialog([...], 'Upload', ['class' => '…'])` prints a button that opens the scanner in a
dialog. The finished document goes into your form's file input (`target-input`) or to `upload-url`.
See [embedding.md](embedding.md). `ScanBridge\Html\Widget::render([...])` prints the
`<scanbridge-scanner>` tag with escaped attributes.
