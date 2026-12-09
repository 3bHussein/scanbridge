<?php

/**
 * Mode B: receives the scanned document from <scanbridge-scanner upload-url="scan-upload.php">.
 * The widget sends multipart field "document" and the X-CSRF-Token header.
 */

declare(strict_types=1);

require __DIR__ . '/../../../vendor/autoload.php';

use ScanBridge\Exception\UploadException;
use ScanBridge\Http\Csrf;
use ScanBridge\Http\UploadHandler;

header('Content-Type: application/json');

if ($_SERVER['REQUEST_METHOD'] !== 'POST' || !Csrf::verify()) {
    http_response_code(403);
    exit(json_encode(['error' => ['code' => 'FORBIDDEN', 'message' => 'Invalid request.']]));
}

// Store OUTSIDE the web root in a real application.
$handler = new UploadHandler(__DIR__ . '/storage', maxBytes: 50 * 1024 * 1024, allowed: ['pdf', 'jpg', 'png', 'tiff']);

try {
    $files = UploadHandler::files($_FILES['document'] ?? null) ?: throw new UploadException('No file was uploaded.', 'NO_FILE');
    $stored = array_map(static fn (array $file) => $handler->handle($file), $files);
    // Save $stored[$i]->path, ->name, ->mimeType, ->size in your database here.
    echo json_encode(['files' => $stored]);   // only public data (name, mimeType, size)
} catch (UploadException $e) {
    http_response_code($e->httpStatus());
    echo json_encode(['error' => ['code' => $e->errorCode(), 'message' => $e->getMessage()]]);
}
