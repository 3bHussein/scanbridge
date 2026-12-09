<?php

declare(strict_types=1);

require __DIR__ . '/bootstrap.php';

use ScanBridge\Http\UploadHandler;

$raw = $_GET['name'] ?? '';
$name = is_string($raw) ? basename($raw) : ''; // name[]=x must not reach basename()
$path = DEMO_STORAGE . '/' . $name;
if ($name === '' || $name[0] === '.' || !is_file($path)) {
    http_response_code(404);
    exit('Not found');
}

$mime = ['pdf' => 'application/pdf', 'jpg' => 'image/jpeg', 'png' => 'image/png', 'tiff' => 'image/tiff', 'bmp' => 'image/bmp'][UploadHandler::detect($path) ?? ''] ?? 'application/octet-stream';
header('Content-Type: ' . $mime);
header('Content-Length: ' . filesize($path));
header('Content-Disposition: inline; filename="' . str_replace('"', '', $name) . '"');
header('X-Content-Type-Options: nosniff');
readfile($path);
