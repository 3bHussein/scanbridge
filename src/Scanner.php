<?php

declare(strict_types=1);

namespace ScanBridge;

use ScanBridge\Event\ProgressEvent;
use ScanBridge\Exception\Naps2NotFoundException;
use ScanBridge\Exception\ScanBridgeException;
use ScanBridge\Naps2\ExecutableLocator;
use ScanBridge\Naps2\Platform;
use ScanBridge\Options\NormalizedOptions;
use ScanBridge\Options\OptionNormalizer;
use ScanBridge\Options\ScanOptions;
use ScanBridge\Spec\OptionSpec;
use ScanBridge\Transport\AgentTransport;
use ScanBridge\Transport\LocalTransport;
use ScanBridge\Transport\TransportInterface;
use Throwable;

/**
 * Entry point of the SDK.
 *
 *     $scanner  = Scanner::connect();
 *     $devices  = $scanner->devices();
 *     $document = $scanner->scan(['driver' => 'twain', 'source' => 'duplex', 'dpi' => 300, 'format' => 'pdf', 'ocr' => true]);
 *     $document->save('/storage/documents/scan.pdf');
 */
final class Scanner
{
    public const VERSION = '1.0.0';

    /** @var list<callable(ProgressEvent): void> */
    private array $listeners = [];

    /** @var list<callable(string, Document): void> */
    private array $completedListeners = [];

    /** @var list<callable(string, Throwable): void> */
    private array $failedListeners = [];

    private readonly OptionNormalizer $normalizer;

    public function __construct(private readonly TransportInterface $transport, ?OptionSpec $spec = null)
    {
        $this->normalizer = new OptionNormalizer($spec ?? OptionSpec::load());
    }

    /**
     * @param array{
     *     transport?: 'auto'|'local'|'agent',
     *     naps2?: string|list<string>|null,
     *     timeout?: float|int,
     *     temp_dir?: string|null,
     *     agent?: array{url?: string, token?: string|null},
     * } $config
     */
    public static function connect(array $config = []): self
    {
        $env = static fn (string $k): ?string => ($v = getenv($k)) === false || $v === '' ? null : $v;
        $mode = $config['transport'] ?? $env('SCANBRIDGE_TRANSPORT') ?? 'auto';
        $timeout = (float) ($config['timeout'] ?? 600);
        $tempDir = $config['temp_dir'] ?? null;
        $agentUrl = $config['agent']['url'] ?? $env('SCANBRIDGE_AGENT_URL');
        $agentToken = $config['agent']['token'] ?? $env('SCANBRIDGE_AGENT_TOKEN');

        $local = static fn (): LocalTransport => new LocalTransport($config['naps2'] ?? null, $timeout, $tempDir);
        $agent = static fn (): AgentTransport => new AgentTransport($agentUrl ?? AgentTransport::DEFAULT_URL, $agentToken, $timeout, $tempDir);

        $transport = match ($mode) {
            'local' => $local(),
            'agent' => $agent(),
            'auto' => (static function () use ($local, $agent, $config, $agentUrl): TransportInterface {
                try {
                    (new ExecutableLocator())->locate($config['naps2'] ?? null);

                    return $local();
                } catch (Naps2NotFoundException $e) {
                    if ($agentUrl !== null) {
                        return $agent();
                    }
                    throw $e;
                }
            })(),
            default => throw new ScanBridgeException('Unknown transport "' . $mode . '". Use auto, local or agent.'),
        };

        return new self($transport);
    }

    public function transport(): TransportInterface
    {
        return $this->transport;
    }

    /** @param callable(ProgressEvent): void $listener */
    public function onProgress(callable $listener): self
    {
        $this->listeners[] = $listener;

        return $this;
    }

    /** @param callable(string $operation, Document $document): void $listener */
    public function onCompleted(callable $listener): self
    {
        $this->completedListeners[] = $listener;

        return $this;
    }

    /** @param callable(string $operation, Throwable $error): void $listener */
    public function onFailed(callable $listener): self
    {
        $this->failedListeners[] = $listener;

        return $this;
    }

    /**
     * Lists scanners. Without a driver the platform default is used (wia, apple or sane);
     * pass "all" to query every driver supported on this OS.
     *
     * @return list<Device>
     */
    public function devices(?string $driver = null): array
    {
        if ($driver === 'all') {
            $caps = $this->transport->capabilities();
            $devices = [];
            foreach ($caps['drivers'] ?? [] as $d) {
                try {
                    array_push($devices, ...$this->transport->devices($d));
                } catch (ScanBridgeException) {
                    // A driver that fails (e.g. no eSCL devices, missing SANE) must not hide the others.
                }
            }

            return $devices;
        }

        return $this->transport->devices($driver ?? $this->defaultDriver());
    }

    /**
     * Scans with the given options (see docs/options.md for every key).
     *
     * @param array<string, mixed>|ScanOptions $options
     * @param callable(): bool|null            $isCancelled return true to cancel
     */
    public function scan(array|ScanOptions $options = [], ?callable $isCancelled = null): Document
    {
        $options = $options instanceof ScanOptions ? $options->toArray() : $options;
        $normalized = $this->normalizer->normalize($options);
        if (!isset($normalized->options['number'])) {
            $normalized = $normalized->with(['number' => 1]);
        }
        if (!isset($normalized->options['driver']) && !isset($normalized->options['profile'])) {
            $normalized = $normalized->with(['driver' => $this->defaultDriver()]);
        }

        return $this->execute('scan', $normalized, [], $isCancelled);
    }

    /**
     * Imports PDF/image files (slice syntax allowed, e.g. "doc.pdf[0]" or "doc.pdf[2:]")
     * and writes them out with the given options. Set 'number' > 0 to also scan
     * pages after the imported ones.
     *
     * @param string|list<string>              $files
     * @param array<string, mixed>|ScanOptions $options
     */
    public function import(string|array $files, array|ScanOptions $options = [], ?callable $isCancelled = null): Document
    {
        $files = (array) $files;
        if ($files === []) {
            throw new ScanBridgeException('No files to import.');
        }
        $options = $options instanceof ScanOptions ? $options->toArray() : $options;
        $normalized = $this->normalizer->normalize($options);
        if (!isset($normalized->options['number'])) {
            $normalized = $normalized->with(['number' => 0]);
        }

        return $this->execute('import', $normalized, array_values($files), $isCancelled);
    }

    /**
     * Combines files into one document (PDF by default).
     *
     * @param list<string>                     $files
     * @param array<string, mixed>|ScanOptions $options
     */
    public function merge(array $files, array|ScanOptions $options = []): Document
    {
        $options = $options instanceof ScanOptions ? $options->toArray() : $options;

        return $this->import($files, $options + ['format' => 'pdf']);
    }

    /**
     * Converts a file to another format (pdf, jpg, png, bmp, tiff).
     *
     * @param array<string, mixed>|ScanOptions $options
     */
    public function convert(string $file, string $format, array|ScanOptions $options = []): Document
    {
        $options = $options instanceof ScanOptions ? $options->toArray() : $options;

        return $this->import([$file], ['format' => $format] + $options);
    }

    /**
     * Splits a document: true = one file per page, int = pages per file, "patcht" = at Patch-T sheets.
     *
     * @param array<string, mixed>|ScanOptions $options
     */
    public function split(string $file, bool|int|string $mode = true, array|ScanOptions $options = []): Document
    {
        $options = $options instanceof ScanOptions ? $options->toArray() : $options;
        $format = $options['format'] ?? (strtolower(pathinfo(preg_replace('/\[.*\]$/', '', $file) ?? $file, PATHINFO_EXTENSION)) === 'pdf' ? 'pdf' : 'tiff');

        return $this->import([$file], ['split' => $mode, 'format' => $format] + $options);
    }

    /** Downloads and installs a NAPS2 component, e.g. "ocr-eng" or "ocr-fra". */
    public function installComponent(string $component): void
    {
        $this->transport->install($component);
    }

    public function version(): string
    {
        return $this->transport->version();
    }

    /** @return array<string, mixed> */
    public function capabilities(): array
    {
        return $this->transport->capabilities();
    }

    private ?string $defaultDriver = null;

    private function defaultDriver(): string
    {
        // An agent may run on another OS than PHP, so ask it.
        return $this->defaultDriver ??= $this->transport instanceof AgentTransport
            ? (string) ($this->transport->capabilities()['defaultDriver'] ?? 'wia')
            : (OptionSpec::load()->defaultDriver(Platform::current()) ?? 'sane');
    }

    /** @param list<string> $imports */
    private function execute(string $operation, NormalizedOptions $options, array $imports, ?callable $isCancelled): Document
    {
        try {
            $document = $this->transport->run($options, $imports, $this->emitter(), $isCancelled);
        } catch (Throwable $e) {
            foreach ($this->failedListeners as $listener) {
                $listener($operation, $e);
            }
            throw $e;
        }
        foreach ($this->completedListeners as $listener) {
            $listener($operation, $document);
        }

        return $document;
    }

    private function emitter(): ?callable
    {
        if ($this->listeners === []) {
            return null;
        }

        return function (ProgressEvent $event): void {
            foreach ($this->listeners as $listener) {
                $listener($event);
            }
        };
    }
}
