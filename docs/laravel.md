# Laravel

Laravel 10, 11 and 12 (PHP 8.1+). The service provider and the `Scanner` facade are auto-discovered.

```bash
composer require scanbridge/scanbridge
php artisan vendor:publish --tag=scanbridge-config   # config/scanbridge.php
php artisan vendor:publish --tag=scanbridge-assets   # public/vendor/scanbridge/*.js
```

## Server-side scanning

```php
use ScanBridge\Laravel\Facades\Scanner;

$devices  = Scanner::devices();
$document = Scanner::scan(['dpi' => 300, 'format' => 'pdf', 'ocr' => 'eng']);
Storage::put('scans/' . $document->first()->name(), $document->contents());
```

`Scanner` resolves the `ScanBridge\Scanner` singleton built from `config/scanbridge.php` (`transport`, `naps2`,
`timeout`, `temp_dir`, `agent.url`, `agent.token`). Inject `ScanBridge\Scanner` directly when you prefer that.

### Events

| Event | Properties |
|---|---|
| `ScanBridge\Laravel\Events\ScanProgress` | `$event` (`ProgressEvent`: type, message, current, total) |
| `ScanBridge\Laravel\Events\ScanCompleted` | `$operation`, `$document` |
| `ScanBridge\Laravel\Events\ScanFailed` | `$operation`, `$exception` |
| `ScanBridge\Laravel\Events\DocumentUploaded` | `$disk`, `$path`, `$mimeType`, `$size`, `$user` |

## Browser scanning (each user's own scanner)

```blade
<script type="module" src="{{ asset('vendor/scanbridge/scanbridge-ui.js') }}"></script>
@scanbridge(['format' => 'pdf', 'ocr' => 'eng', 'dpi' => 300])
```

To open the scanner from a button in a dialog, use `@scanbridgeDialog(['target-input' => '#attachment'], 'Scan instead…')`
to fill a form field, or `@scanbridgeDialog([], 'Upload')` to upload to the route below. See [embedding.md](embedding.md).

The `@scanbridge` directive prints `<scanbridge-scanner>` with the CSRF token and the URL of the `scanbridge.upload` route
(`POST /scanbridge/upload`, configurable). The controller validates the upload (magic bytes, size,
allowed types), stores it on `upload.disk` under `upload.directory` with a random name, dispatches
`DocumentUploaded`, and returns `{ "disk", "path", "mimeType", "size" }`.

Protect the route. Set `upload.middleware` to `['web', 'auth']`, or disable it (`upload.enabled = false`) and
write your own controller with `ScanBridge\Http\UploadHandler`.

```php
Event::listen(DocumentUploaded::class, function (DocumentUploaded $e) {
    Document::create(['user_id' => $e->user?->id, 'path' => $e->path, 'disk' => $e->disk]);
});
```
