<?php

declare(strict_types=1);

namespace ScanBridge\Transport;

use ScanBridge\Device;
use ScanBridge\Document;
use ScanBridge\DocumentFile;
use ScanBridge\Event\ProgressEvent;
use ScanBridge\Exception\AgentException;
use ScanBridge\Exception\CancelledException;
use ScanBridge\Exception\Naps2Exception;
use ScanBridge\Exception\TimeoutException;
use ScanBridge\Exception\ValidationException;
use ScanBridge\Http\HttpClient;
use ScanBridge\Options\NormalizedOptions;
use ScanBridge\Support\TempWorkspace;

/**
 * Talks to a ScanBridge agent (agent/) over its REST API. Useful when PHP runs
 * on the machine with the scanner but cannot start NAPS2 itself (for example a
 * web server running as a service account), or for a LAN kiosk.
 *
 * Authenticate with a token from `scanbridge-agent token create --name my-server`.
 */
final class AgentTransport implements TransportInterface
{
    public const DEFAULT_URL = 'http://127.0.0.1:17821';

    private readonly HttpClient $http;

    public function __construct(
        string $url = self::DEFAULT_URL,
        ?string $token = null,
        private readonly float $timeout = 600.0,
        private readonly ?string $tempDir = null,
        ?HttpClient $http = null,
        private readonly float $pollInterval = 0.5,
    ) {
        $this->http = $http ?? new HttpClient(rtrim($url, '/'), $token);
    }

    /** @return array<string, mixed> */
    public function status(): array
    {
        return $this->http->json('GET', '/v1/status');
    }

    public function devices(string $driver): array
    {
        $data = $this->http->json('GET', '/v1/devices?driver=' . rawurlencode($driver));

        return array_map(static fn (array $d): Device => Device::fromArray($d), $data['devices'] ?? []);
    }

    public function run(NormalizedOptions $options, array $imports = [], ?callable $onProgress = null, ?callable $isCancelled = null): Document
    {
        $payload = ['options' => $options->options];
        if ($options->format !== null) {
            $payload['options']['format'] = $options->format;
        }
        if ($options->filename !== null) {
            $payload['options']['filename'] = $options->filename;
        }
        if ($options->encryption !== null) {
            $payload['options']['encryption'] = [
                'userPassword' => $options->encryption->userPassword,
                'ownerPassword' => $options->encryption->ownerPassword,
                'permissions' => $options->encryption->permissions,
            ];
        }
        if ($imports !== []) {
            $payload['imports'] = array_map(fn (string $path): array => $this->upload($path), $imports);
        }

        $job = $this->http->json('POST', '/v1/jobs', $payload)['job'];
        $seen = 0;
        $deadline = microtime(true) + $this->timeout;

        while (true) {
            foreach ($job['events'] ?? [] as $event) {
                if ($onProgress !== null) {
                    $onProgress(ProgressEvent::fromArray($event));
                }
            }
            $seen += count($job['events'] ?? []);

            if ($job['status'] === 'completed') {
                return $this->download($job);
            }
            if ($job['status'] === 'failed') {
                $error = $job['error'] ?? [];
                throw new Naps2Exception((string) ($error['message'] ?? 'The scan failed.'), (string) ($error['code'] ?? 'NAPS2_ERROR'));
            }
            if ($job['status'] === 'cancelled') {
                throw new CancelledException('The operation was cancelled.');
            }
            if ($isCancelled !== null && $isCancelled()) {
                $this->http->json('DELETE', '/v1/jobs/' . rawurlencode($job['id']));
                throw new CancelledException('The operation was cancelled.');
            }
            if (microtime(true) > $deadline) {
                $this->http->json('DELETE', '/v1/jobs/' . rawurlencode($job['id']));
                throw new TimeoutException('The agent did not finish in time.');
            }
            usleep((int) ($this->pollInterval * 1_000_000));
            $job = $this->http->json('GET', '/v1/jobs/' . rawurlencode($job['id']) . '?since=' . $seen)['job'];
        }
    }

    public function install(string $component): void
    {
        $this->http->json('POST', '/v1/components', ['component' => $component]);
    }

    public function version(): string
    {
        return (string) ($this->status()['naps2']['version'] ?? throw new AgentException('NAPS2 is not available on the agent.', 'NAPS2_NOT_FOUND'));
    }

    public function capabilities(): array
    {
        return ['transport' => 'agent'] + $this->http->json('GET', '/v1/capabilities');
    }

    /** @return array{upload: string, slice?: string} */
    private function upload(string $entry): array
    {
        $slice = null;
        if (preg_match('/^(.*?)(\[-?\d*(?::-?\d*)?\])$/', $entry, $m) === 1) {
            [$entry, $slice] = [$m[1], $m[2]];
        }
        if (!is_file($entry) || !is_readable($entry)) {
            throw new ValidationException(['import' => 'File not found or not readable: ' . basename($entry)]);
        }
        $data = $this->http->upload('/v1/uploads', $entry, basename($entry));

        return $slice === null ? ['upload' => $data['id']] : ['upload' => $data['id'], 'slice' => $slice];
    }

    /** @param array<string, mixed> $job */
    private function download(array $job): Document
    {
        $workspace = TempWorkspace::create($this->tempDir);
        $dir = $workspace->dir('out');
        $files = [];
        try {
            foreach ($job['files'] ?? [] as $file) {
                $name = basename(str_replace('\\', '/', (string) $file['name']));
                if ($name === '' || $name[0] === '.') {
                    $name = 'file-' . (int) $file['index'];
                }
                $target = $dir . DIRECTORY_SEPARATOR . $name;
                $this->http->download('/v1/jobs/' . rawurlencode($job['id']) . '/files/' . (int) $file['index'], $target);
                $files[] = new DocumentFile($target, $name);
            }
            // Free the agent's copy now that we have ours.
            $this->http->json('DELETE', '/v1/jobs/' . rawurlencode($job['id']));
        } catch (\Throwable $e) {
            $workspace->release();
            throw $e;
        }

        return new Document($files, $workspace, array_map(static fn (array $e): string => (string) ($e['message'] ?? ''), $job['events'] ?? []));
    }
}
