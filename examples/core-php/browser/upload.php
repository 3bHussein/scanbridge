<?php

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

// In a real app keep this directory OUTSIDE the web root. (UploadHandler also writes a
// deny-all .htaccess into a directory it creates, which only Apache honours.)
$handler = new UploadHandler(dirname(__DIR__, 3) . '/storage/scans', maxBytes: 25 * 1024 * 1024, allowed: ['pdf']);

try {
    $stored = array_map(
        static fn (array $file) => $handler->handle($file),
        UploadHandler::files($_FILES['document'] ?? null) ?: throw new UploadException('No file was uploaded.', 'NO_FILE'),
    );
    // e.g. INSERT INTO documents (path, mime, size) VALUES (...) using $stored[$i]->path
    echo json_encode(['files' => $stored]);
} catch (UploadException $e) {
    http_response_code($e->httpStatus());
    echo json_encode(['error' => ['code' => $e->errorCode(), 'message' => $e->getMessage()]]);
}
