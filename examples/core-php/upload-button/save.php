<?php

/**
 * Receives both forms of index.php. In mode A the scanned PDF arrives in
 * $_FILES['attachment'] exactly like a file the user picked by hand, so an
 * existing upload handler keeps working unchanged.
 */

declare(strict_types=1);

require __DIR__ . '/../../../vendor/autoload.php';

use ScanBridge\Exception\UploadException;
use ScanBridge\Http\Csrf;
use ScanBridge\Http\UploadHandler;

if ($_SERVER['REQUEST_METHOD'] !== 'POST' || !Csrf::verify($_POST['_token'] ?? null)) {
    http_response_code(403);
    exit('Invalid request.');
}

$message = '';
if (isset($_FILES['attachment'])) {
    // Mode A: validate by content (magic bytes), size and type, then store with a random name.
    try {
        $stored = (new UploadHandler(__DIR__ . '/storage', maxBytes: 50 * 1024 * 1024, allowed: ['pdf', 'jpg', 'png', 'tiff']))
            ->handle($_FILES['attachment']);
        $message = sprintf('Saved "%s" with %s (%d KB).', is_string($_POST['title'] ?? null) ? $_POST['title'] : '', $stored->name, intdiv($stored->size, 1024));
    } catch (UploadException $e) {
        http_response_code($e->httpStatus());
        $message = 'Upload rejected: ' . $e->getMessage();
    }
} else {
    // Mode B: the file was already stored by scan-upload.php; only its name was posted.
    $name = is_string($_POST['scanned_file'] ?? null) ? basename($_POST['scanned_file']) : '';
    $message = $name !== '' && $name[0] !== '.' && is_file(__DIR__ . '/storage/' . $name) ? "Saved the scanned document {$name}." : 'No document was scanned.';
}
?>
<!DOCTYPE html>
<html lang="en">
<head><meta charset="utf-8"><title>Saved</title></head>
<body style="font:15px/1.5 system-ui,sans-serif;max-width:760px;margin:40px auto">
<p><?= htmlspecialchars($message) ?></p>
<p><a href="index.php">Back</a></p>
</body>
</html>
