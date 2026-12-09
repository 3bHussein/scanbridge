# Adding scanning to your application's upload button

This guide shows the most common integration: the user presses **Upload** (or **Scan**) in your
existing page, the ScanBridge scanner opens in a dialog, and the scanned document ends up in your
application. Your page can be plain PHP or Laravel.

## How it works

```text
your page ──[Upload]──▶ dialog with <scanbridge-scanner>
                              │  scan, scan more pages, import, edit, reorder
                              ▼
                 one PDF with every page (built by NAPS2 on the user's computer)
                    │                                   │
     Mode A: target-input                   Mode B: upload-url
     the PDF is put into your               the PDF is POSTed to your
     form's <input type="file">;            upload script right away;
     your form submits it as usual          you get its JSON response
```

**Multiple pages in one PDF.** Every scan *adds* pages to the dialog ("Scan more pages"). A
feeder (ADF) or duplex scan adds all its sheets at once, and dropped PDFs or images are added
too. The user can reorder, rotate, edit and delete pages. Finishing creates **one PDF with all
pages in the shown order**. Several files are created only if you choose an image format such as
JPEG or PNG (one file per page), or set the `split` option.

**Requirements on each user's computer:** NAPS2 and the ScanBridge agent (see the installation
guides). The first time a site is used, the dialog asks the user to type the 6-digit pairing code
shown by the agent. If the agent is not running, the dialog explains how to start it.

## Mode A: put the scan into your existing form (recommended)

Choose this mode when you already have a form with a file field. The scanned PDF goes into that
field, exactly as if the user had picked a file, and your existing server code receives it in
`$_FILES` without changes.

```php
<?php
require 'vendor/autoload.php';
use ScanBridge\Html\Widget;
?>
<form action="save.php" method="post" enctype="multipart/form-data">
  <input name="title">
  <input id="attachment" type="file" name="attachment" accept=".pdf,image/*">

  <?= Widget::dialog([
      'assets'       => '/assets/scanbridge',   // where you copied js/src/*.js
      'target-input' => '#attachment',          // CSS selector of your file input
      'attach-label' => 'Use this document',    // optional button text
      'format'       => 'pdf',
  ], 'Scan instead…') ?>

  <button>Save</button>
</form>
```

In the dialog the main button is **Use this document**. Pressing it builds the PDF, fills
`#attachment`, fires `input` and `change` on it (so your validation or preview code runs), closes
the dialog and clears the pages.

`save.php` receives the file in `$_FILES['attachment']`. Validate it as you would any upload. For
example, ScanBridge's `UploadHandler` checks the real file type (magic bytes), the size and an
allow-list, and stores the file under a random name:

```php
$stored = (new ScanBridge\Http\UploadHandler(__DIR__ . '/../storage/documents', allowed: ['pdf']))
    ->handle($_FILES['attachment']);
// $stored->path, $stored->name, $stored->mimeType, $stored->size
```

Keep the storage directory outside the web root so nobody can open saved scans by URL. See
[Where to store scans](security.md#where-to-store-scans).

Notes:
- If the document has several files (image formats or split), the input needs the `multiple` attribute; otherwise the user is told to choose a single PDF.
- The browser must support `DataTransfer`, which all current browsers do. Otherwise the user is told to use *Download* and pick the file.

## Mode B: upload immediately

Choose this mode when there is no form, or when you want the file stored before the form is submitted.

```php
<?= Widget::dialog([
    'assets'     => '/assets/scanbridge',
    'upload-url' => '/scan-upload.php',
    'csrf-token' => ScanBridge\Http\Csrf::token(),
    'format'     => 'pdf',
    'ocr'        => 'eng',                      // searchable PDF (OCR language installed in NAPS2)
], 'Upload', ['class' => 'btn btn-primary']) ?>

<script>
  document.getElementById('scanbridge').addEventListener('scanbridge:uploaded', (e) => {
    console.log(e.detail.response);   // JSON returned by scan-upload.php
  });
</script>
```

The button is **Save to application**. The PDF is posted as multipart field `document` (change it
with `upload-field`), with the `X-CSRF-Token` header. `scan-upload.php`:

```php
<?php
require 'vendor/autoload.php';
use ScanBridge\Http\{Csrf, UploadHandler};
use ScanBridge\Exception\UploadException;

header('Content-Type: application/json');
if ($_SERVER['REQUEST_METHOD'] !== 'POST' || !Csrf::verify()) {
    http_response_code(403);
    exit(json_encode(['error' => 'Invalid request']));
}
$handler = new UploadHandler(__DIR__ . '/../storage/scans', maxBytes: 50 * 1024 * 1024, allowed: ['pdf']);
try {
    $stored = array_map(fn ($f) => $handler->handle($f), UploadHandler::files($_FILES['document'] ?? null));
    // save $stored[0]->path etc. in your database
    echo json_encode(['files' => $stored]);      // public data only: name, mimeType, size
} catch (UploadException $e) {
    http_response_code($e->httpStatus());
    echo json_encode(['error' => $e->getMessage()]);
}
```

If you already have an upload script that reads, say, `$_FILES['file']`, point `upload-url` at it
and set `upload-field="file"`. Send the CSRF token in the way that script expects.

You can set both `target-input` and `upload-url`; the dialog then shows both buttons.

## What `Widget::dialog()` renders

1. A `<button type="button">` with your label and extra attributes (`class`, `id`, `data-*`…; event-handler attributes are dropped).
2. A `<dialog>` that contains `<scanbridge-scanner>` and a *Close* button. The Close button is a
   plain `type="button"`, not `<form method="dialog">`, so the dialog can sit inside your own form:
   browsers drop nested forms, and that button would otherwise submit your form.
3. A small inline module script that:
   - loads `scanbridge-ui.js` only when the button is first pressed;
   - opens the dialog;
   - closes the dialog and clears the pages after `scanbridge:uploaded` or `scanbridge:attached`.

Use a different `id` for each dialog on the same page (the default is `scanbridge`). If your site
has a Content-Security-Policy that blocks inline scripts, write the HTML yourself (next section).

## Without the PHP helper (plain HTML/JS)

```html
<button type="button" id="scanBtn">Upload</button>
<dialog id="scanDialog" style="width:min(1180px,96vw);padding:0;border:0;background:transparent">
  <scanbridge-scanner id="scanner" target-input="#attachment" format="pdf"></scanbridge-scanner>
  <button type="button" onclick="this.closest('dialog').close()">Close</button>
</dialog>

<script type="module">
  const dialog = document.getElementById('scanDialog');
  const scanner = document.getElementById('scanner');
  document.getElementById('scanBtn').addEventListener('click', async () => {
    await import('/assets/scanbridge/scanbridge-ui.js');   // loaded on first use
    dialog.showModal();
  });
  scanner.addEventListener('scanbridge:attached', () => { dialog.close(); scanner.reset(); });
  scanner.addEventListener('scanbridge:uploaded', () => { dialog.close(); scanner.reset(); });
</script>
```

### Using the result yourself

```js
const files = await scanner.getFiles();   // File[]: one PDF with every page (default)
const form = new FormData(myForm);
form.append('scan', files[0]);
await fetch('/save.php', { method: 'POST', body: form });
scanner.reset();
```

| Element method | Does |
|---|---|
| `getFiles()` | Builds the document from the current pages and returns `File` objects (cached until pages or settings change). |
| `attach()` | Puts the document into the `target-input` field. |
| `upload()` | Posts the document to `upload-url`; resolves with the parsed JSON response. Repeated clicks while it runs do not upload twice, and re-uploading an unchanged document asks first. |
| `reset()` | Removes all pages without asking. |

| Event | `detail` |
|---|---|
| `scanbridge:attached` | `files` (File[]), `input` |
| `scanbridge:uploaded` | `response` (your JSON) |
| `scanbridge:exported` | `files` (name, mimeType, size) |
| `scanbridge:scanned`, `scanbridge:edited`, `scanbridge:error` | see [javascript.md](javascript.md) |

## Laravel

```blade
{{-- Mode A: into the form --}}
<input id="attachment" type="file" name="attachment">
@scanbridgeDialog(['target-input' => '#attachment'], 'Scan instead…')

{{-- Mode B: upload to the built-in scanbridge.upload route --}}
@scanbridgeDialog(['format' => 'pdf', 'ocr' => 'eng'], 'Upload', ['class' => 'btn btn-primary'])
```

`@scanbridgeDialog` fills in the CSRF token and asset URL. It adds the `scanbridge.upload` route
only when `target-input` is not set. Handle mode A in your own controller (`$request->file('attachment')`),
and mode B with the `DocumentUploaded` event (see [laravel.md](laravel.md)).

## Complete example

[`examples/core-php/upload-button/`](../examples/core-php/upload-button/) contains both modes in one page:
- `index.php`: the form and both dialogs.
- `save.php`: the form target.
- `scan-upload.php`: the immediate upload endpoint.
