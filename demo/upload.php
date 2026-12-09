<?php

declare(strict_types=1);

require __DIR__ . '/bootstrap.php';

use ScanBridge\Exception\UploadException;
use ScanBridge\Http\Csrf;
use ScanBridge\Http\UploadHandler;

header('Content-Type: application/json');
header('X-Content-Type-Options: nosniff');

if ($_SERVER['REQUEST_METHOD'] !== 'POST') {
    http_response_code(405);
    echo json_encode(['error' => ['code' => 'METHOD_NOT_ALLOWED', 'message' => 'Use POST.']]);
    exit;
}
if (!Csrf::verify()) {
    http_response_code(403); // not 419: Apache turns unknown codes into 500
    echo json_encode(['error' => ['code' => 'CSRF_MISMATCH', 'message' => 'Your session expired. Reload the page.']]);
    exit;
}

$handler = new UploadHandler(DEMO_STORAGE, maxBytes: 50 * 1024 * 1024);

// The widget sends "document" for one file, or document[0], document[1], ... when the output is split.
$entries = UploadHandler::files($_FILES['document'] ?? null);

try {
    if ($entries === []) {
        throw new UploadException('No file was uploaded.', 'NO_FILE');
    }
    $stored = array_map(static fn (array $f) => $handler->handle($f), $entries);
    echo json_encode(['files' => $stored]);
} catch (UploadException $e) {
    http_response_code($e->httpStatus());
    echo json_encode(['error' => ['code' => $e->errorCode(), 'message' => $e->getMessage()]]);
}
