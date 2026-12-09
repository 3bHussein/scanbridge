<?php

declare(strict_types=1);

namespace ScanBridge\Laravel\Http;

use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Http\UploadedFile;
use Illuminate\Support\Facades\Storage;
use ScanBridge\Exception\UploadException;
use ScanBridge\Http\UploadHandler;
use ScanBridge\Laravel\Events\DocumentUploaded;

/**
 * Receives documents from the <scanbridge-scanner> widget and stores them on a
 * Laravel filesystem disk. CSRF is enforced by the "web" middleware group.
 * Listen for DocumentUploaded to attach the file to your own models.
 */
final class UploadController
{
    public function __invoke(Request $request): JsonResponse
    {
        $config = config('scanbridge.upload');
        $field = $config['field'] ?? 'document';
        $files = $request->file($field);
        $files = $files === null ? [] : (is_array($files) ? array_values($files) : [$files]);

        if ($files === []) {
            return $this->error(new UploadException('No file was uploaded.', 'NO_FILE'));
        }

        $tmp = sys_get_temp_dir() . DIRECTORY_SEPARATOR . 'scanbridge-upload-' . bin2hex(random_bytes(8));
        $handler = new UploadHandler($tmp, (int) $config['max_kilobytes'] * 1024, $config['allowed']);
        $disk = Storage::disk($config['disk']);
        $stored = [];

        try {
            foreach ($files as $file) {
                if (!$file instanceof UploadedFile || !$file->isValid()) {
                    throw new UploadException('The upload failed.', 'UPLOAD_FAILED');
                }
                $local = $handler->store($file->getRealPath());
                $path = trim($config['directory'], '/') . '/' . $local->name;
                $stream = fopen($local->path, 'rb');
                $disk->writeStream($path, $stream);
                if (is_resource($stream)) {
                    fclose($stream);
                }
                @unlink($local->path);

                event(new DocumentUploaded($config['disk'], $path, $local->mimeType, $local->size, $request->user()));
                $stored[] = ['name' => $local->name, 'path' => $path, 'mimeType' => $local->mimeType, 'size' => $local->size];
            }
        } catch (UploadException $e) {
            return $this->error($e);
        } finally {
            @rmdir($tmp);
        }

        return new JsonResponse(['files' => $stored], 201);
    }

    private function error(UploadException $e): JsonResponse
    {
        return new JsonResponse(['error' => ['code' => $e->errorCode(), 'message' => $e->getMessage()]], $e->httpStatus());
    }
}
