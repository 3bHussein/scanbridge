<?php

declare(strict_types=1);

namespace ScanBridge\Http;

use ScanBridge\Exception\UploadException;
use ScanBridge\Support\Placeholders;

/**
 * Receives scanned documents uploaded by the browser SDK and stores them safely.
 *
 * - Size limit, extension AND content (magic bytes) checks; the client-supplied
 *   name and MIME type are never trusted.
 * - Files are stored under a generated name inside the configured directory only.
 *
 *     $stored = (new UploadHandler('/var/app/storage/scans'))->handle($_FILES['document']);
 */
final class UploadHandler
{
    /** extension => [mime, magic-bytes check] */
    private const TYPES = [
        'pdf' => 'application/pdf',
        'jpg' => 'image/jpeg',
        'png' => 'image/png',
        'tiff' => 'image/tiff',
        'bmp' => 'image/bmp',
    ];

    /** Apache rules written into a storage directory the handler creates (2.4 and 2.2 syntax). */
    public const DENY_ALL = "# Written by ScanBridge: stored scans must not be served directly.\n"
        . "<IfModule mod_authz_core.c>\n    Require all denied\n</IfModule>\n"
        . "<IfModule !mod_authz_core.c>\n    Order allow,deny\n    Deny from all\n</IfModule>\n";

    /**
     * @param list<string> $allowed allowed types among pdf, jpg, png, tiff, bmp
     * @param string       $nameTemplate placeholders allowed; "{ext}" is replaced by the detected extension
     */
    public function __construct(
        private readonly string $directory,
        private readonly int $maxBytes = 50 * 1024 * 1024,
        private readonly array $allowed = ['pdf', 'jpg', 'png', 'tiff'],
        private readonly string $nameTemplate = 'scan-$(YYYY)$(MM)$(DD)-$(hh)$(mm)$(ss)-{rand}.{ext}',
    ) {
        foreach ($allowed as $type) {
            if (!isset(self::TYPES[$type])) {
                throw new \InvalidArgumentException("Unknown upload type \"{$type}\".");
            }
        }
    }

    /**
     * @param array{name?: string, tmp_name?: string, error?: int, size?: int}|null $file an entry of $_FILES
     */
    public function handle(?array $file): StoredFile
    {
        if ($file === null || !isset($file['tmp_name'], $file['error'])) {
            throw new UploadException('No file was uploaded.', 'NO_FILE');
        }
        if (is_array($file['tmp_name'])) {
            throw new UploadException('Upload one file per field.', 'MULTIPLE_FILES');
        }
        if ($file['error'] !== UPLOAD_ERR_OK) {
            throw match ($file['error']) {
                UPLOAD_ERR_INI_SIZE, UPLOAD_ERR_FORM_SIZE => new UploadException('The file is too large.', 'FILE_TOO_LARGE', 413),
                UPLOAD_ERR_PARTIAL => new UploadException('The upload was incomplete.', 'UPLOAD_PARTIAL'),
                UPLOAD_ERR_NO_FILE => new UploadException('No file was uploaded.', 'NO_FILE'),
                default => new UploadException('The upload failed on the server.', 'UPLOAD_FAILED', 500),
            };
        }
        if (!is_uploaded_file($file['tmp_name'])) {
            throw new UploadException('Invalid upload.', 'INVALID_UPLOAD');
        }

        return $this->store($file['tmp_name'], true);
    }

    /**
     * Flattens a $_FILES entry that may hold one file or an array of files
     * (the browser SDK sends document[0], document[1], ... for split output).
     *
     * @param array<string, mixed>|null $entry $_FILES['document']
     *
     * @return list<array{name: string, tmp_name: string, error: int, size: int}>
     */
    public static function files(?array $entry): array
    {
        if ($entry === null || !isset($entry['tmp_name'])) {
            return [];
        }
        if (!is_array($entry['tmp_name'])) {
            return [$entry];
        }
        $out = [];
        foreach (array_keys($entry['tmp_name']) as $i) {
            if (is_array($entry['tmp_name'][$i])) {
                continue; // deeper nesting is not supported
            }
            $out[] = [
                'name' => (string) ($entry['name'][$i] ?? ''),
                'tmp_name' => (string) $entry['tmp_name'][$i],
                'error' => (int) ($entry['error'][$i] ?? UPLOAD_ERR_NO_FILE),
                'size' => (int) ($entry['size'][$i] ?? 0),
            ];
        }

        return $out;
    }

    /**
     * Stores a file that is already on disk (e.g. from a PSR-7/Laravel/Symfony
     * uploaded-file object after the framework validated it is an upload).
     */
    public function store(string $source, bool $move = false): StoredFile
    {
        clearstatcache(true, $source);
        $size = (int) @filesize($source);
        if ($size <= 0) {
            throw new UploadException('The file is empty.', 'EMPTY_FILE');
        }
        if ($size > $this->maxBytes) {
            throw new UploadException('The file is too large.', 'FILE_TOO_LARGE', 413);
        }

        $ext = self::detect($source);
        if ($ext === null || !in_array($ext, $this->allowed, true)) {
            throw new UploadException('This file type is not allowed. Allowed: ' . implode(', ', $this->allowed) . '.', 'TYPE_NOT_ALLOWED', 415);
        }

        if (!is_dir($this->directory)) {
            if (!@mkdir($this->directory, 0750, true) && !is_dir($this->directory)) {
                throw new UploadException('The storage directory is not available.', 'STORAGE_UNAVAILABLE', 500);
            }
            // Scans are private documents. If the new directory ends up inside the web root,
            // Apache must not list or serve it. (Other servers ignore this file: keep storage
            // outside the web root, see docs/security.md.)
            @file_put_contents($this->directory . DIRECTORY_SEPARATOR . '.htaccess', self::DENY_ALL);
        }

        $template = str_replace(['{ext}', '{rand}'], [$ext, bin2hex(random_bytes(6))], $this->nameTemplate);
        $name = basename(str_replace('\\', '/', Placeholders::expandDate($template)));
        $exists = fn (string $n): bool => file_exists($this->directory . DIRECTORY_SEPARATOR . $n);
        if (Placeholders::hasNumber($name)) {
            [$name] = Placeholders::nextFree($name, 1, $exists);
        } elseif ($exists($name)) {
            throw new UploadException('A file with the generated name already exists.', 'NAME_CONFLICT', 409);
        }
        $target = rtrim($this->directory, '/\\') . DIRECTORY_SEPARATOR . $name;

        $ok = $move ? @move_uploaded_file($source, $target) : @copy($source, $target);
        if (!$ok) {
            throw new UploadException('Unable to store the file.', 'STORAGE_FAILED', 500);
        }
        @chmod($target, 0640);

        return new StoredFile($target, $name, self::TYPES[$ext], $size);
    }

    /** Detects the real type from the file's first bytes. */
    public static function detect(string $file): ?string
    {
        $h = @fopen($file, 'rb');
        if ($h === false) {
            return null;
        }
        $head = (string) fread($h, 16);
        fclose($h);

        return match (true) {
            str_starts_with($head, '%PDF-') => 'pdf',
            str_starts_with($head, "\xFF\xD8\xFF") => 'jpg',
            str_starts_with($head, "\x89PNG\r\n\x1A\n") => 'png',
            str_starts_with($head, "II*\x00"), str_starts_with($head, "MM\x00*") => 'tiff',
            str_starts_with($head, 'BM') => 'bmp',
            default => null,
        };
    }
}
