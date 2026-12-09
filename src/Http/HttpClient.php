<?php

declare(strict_types=1);

namespace ScanBridge\Http;

use ScanBridge\Exception\AgentConnectionException;
use ScanBridge\Exception\AgentException;

/**
 * Minimal dependency-free HTTP client for the agent API (PHP streams).
 */
class HttpClient
{
    public function __construct(
        private readonly string $baseUrl,
        private readonly ?string $token = null,
        private readonly float $timeout = 30.0,
    ) {
        $scheme = parse_url($baseUrl, PHP_URL_SCHEME);
        if (!in_array($scheme, ['http', 'https'], true)) {
            throw new AgentException('The agent URL must use http or https.', 'INVALID_CONFIG');
        }
    }

    /**
     * @param array<string, mixed>|null $body
     *
     * @return array<string, mixed>
     */
    public function json(string $method, string $path, ?array $body = null): array
    {
        $headers = ['Accept: application/json'];
        $content = null;
        if ($body !== null) {
            $headers[] = 'Content-Type: application/json';
            $content = json_encode($body, JSON_THROW_ON_ERROR | JSON_UNESCAPED_SLASHES);
        }
        [$status, $raw] = $this->request($method, $path, $headers, $content);
        $data = $raw === '' ? [] : json_decode($raw, true);
        if (!is_array($data)) {
            throw new AgentException('The agent returned an invalid response.', 'AGENT_BAD_RESPONSE', $status);
        }
        if ($status >= 400) {
            throw new AgentException(
                (string) ($data['error']['message'] ?? "Agent request failed ({$status})."),
                (string) ($data['error']['code'] ?? 'AGENT_ERROR'),
                $status,
            );
        }

        return $data;
    }

    /** @return array<string, mixed> */
    public function upload(string $path, string $file, string $name): array
    {
        $content = @file_get_contents($file);
        if ($content === false) {
            throw new AgentException('Unable to read the file to upload.', 'UPLOAD_FAILED');
        }
        [$status, $raw] = $this->request('POST', $path, [
            'Content-Type: application/octet-stream',
            'X-Filename: ' . rawurlencode($name),
            'Accept: application/json',
        ], $content);
        $data = json_decode($raw, true);
        if ($status >= 400 || !is_array($data)) {
            throw new AgentException((string) ($data['error']['message'] ?? 'Upload failed.'), (string) ($data['error']['code'] ?? 'UPLOAD_FAILED'), $status);
        }

        return $data;
    }

    public function download(string $path, string $target): void
    {
        [$status, $raw] = $this->request('GET', $path, ['Accept: */*']);
        if ($status >= 400) {
            throw new AgentException('Download failed.', 'DOWNLOAD_FAILED', $status);
        }
        if (@file_put_contents($target, $raw) === false) {
            throw new AgentException('Unable to store the downloaded file.', 'DOWNLOAD_FAILED');
        }
    }

    /**
     * @param list<string> $headers
     *
     * @return array{0: int, 1: string}
     */
    protected function request(string $method, string $path, array $headers, ?string $content = null): array
    {
        if ($this->token !== null) {
            $headers[] = 'Authorization: Bearer ' . $this->token;
        }
        $context = stream_context_create(['http' => [
            'method' => $method,
            'header' => implode("\r\n", $headers),
            'content' => $content ?? '',
            'timeout' => $this->timeout,
            'ignore_errors' => true,
            'follow_location' => 0,
        ]]);
        $raw = @file_get_contents($this->baseUrl . $path, false, $context);
        if ($raw === false) {
            throw new AgentConnectionException('The ScanBridge agent is not reachable. Is it running?');
        }
        $status = 0;
        $responseHeaders = function_exists('http_get_last_response_headers') ? (http_get_last_response_headers() ?? []) : $http_response_header;
        foreach ($responseHeaders as $line) {
            if (preg_match('#^HTTP/\S+\s+(\d{3})#', $line, $m) === 1) {
                $status = (int) $m[1];
            }
        }

        return [$status, $raw];
    }
}
