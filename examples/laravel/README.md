# Laravel example

```bash
composer require scanbridge/scanbridge
php artisan vendor:publish --tag=scanbridge-config   # optional: config/scanbridge.php
php artisan vendor:publish --tag=scanbridge-assets   # browser SDK -> public/vendor/scanbridge
```

The package auto-registers `ScanBridge\Laravel\ScanBridgeServiceProvider` and the `Scanner` facade.

## 1. Browser scanning page

`resources/views/documents/scan.blade.php`:

```blade
@extends('layouts.app')

@section('content')
    <h1>Scan a document</h1>
    @scanbridge(['format' => 'pdf', 'ocr' => 'eng', 'filename' => 'invoice-$(YYYY)$(MM)$(DD)'])
@endsection
```

`@scanbridge` renders `<scanbridge-scanner>` with the CSRF token and the upload URL
(`route('scanbridge.upload')`) already filled in.

Protect the upload route in `config/scanbridge.php`:

```php
'upload' => [
    'middleware' => ['web', 'auth'],
    'disk' => 's3',
    'directory' => 'scans',
],
```

## 2. React to uploaded documents

`app/Listeners/AttachScannedDocument.php`:

```php
namespace App\Listeners;

use App\Models\Document;
use ScanBridge\Laravel\Events\DocumentUploaded;

class AttachScannedDocument
{
    public function handle(DocumentUploaded $event): void
    {
        Document::create([
            'user_id' => $event->user?->id,
            'disk' => $event->disk,
            'path' => $event->path,
            'mime_type' => $event->mimeType,
            'size' => $event->size,
        ]);
    }
}
```

Laravel 11+ discovers listeners automatically; otherwise register it in `EventServiceProvider`.

## 3. Server-side scanning and processing

```php
use ScanBridge\Laravel\Facades\Scanner;
use ScanBridge\Options\ScanOptions;

Route::post('/scan-now', function () {
    $document = Scanner::scan(
        ScanOptions::make()->driver('twain')->duplex()->dpi(300)->pdf()->ocr('eng')
    );
    $path = 'scans/' . now()->format('Ymd-His') . '.pdf';
    Storage::put($path, $document->contents());

    return ['path' => $path];
})->middleware('auth');

// Convert an uploaded file to a searchable PDF/A
Route::post('/archive', function (Request $request) {
    $request->validate(['document' => 'required|file|mimes:pdf,jpg,png,tif,tiff|max:51200']);
    // NAPS2 detects the type from the extension, so keep one.
    $upload = $request->file('document');
    $path = $upload->storeAs('tmp', Str::uuid() . '.' . $upload->extension());
    $document = Scanner::import(Storage::path($path), ['format' => 'pdf', 'ocr' => 'eng', 'pdf' => ['compat' => 'A2-b']]);
    Storage::delete($path);

    return response($document->contents(), 200, ['Content-Type' => 'application/pdf']);
});
```

Events dispatched for server-side work: `ScanProgress`, `ScanCompleted`, `ScanFailed`.

## 4. Configuration via `.env`

```dotenv
SCANBRIDGE_TRANSPORT=auto          # auto | local | agent
SCANBRIDGE_NAPS2=                  # optional NAPS2 path
SCANBRIDGE_AGENT_URL=http://127.0.0.1:17821
SCANBRIDGE_AGENT_TOKEN=            # scanbridge-agent token create --name laravel
SCANBRIDGE_DISK=local
```
