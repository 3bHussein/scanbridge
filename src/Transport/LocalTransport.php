<?php

declare(strict_types=1);

namespace ScanBridge\Transport;

use ScanBridge\Device;
use ScanBridge\Document;
use ScanBridge\DocumentFile;
use ScanBridge\Exception\Naps2Exception;
use ScanBridge\Exception\ScanBridgeException;
use ScanBridge\Exception\ValidationException;
use ScanBridge\Naps2\ExecutableLocator;
use ScanBridge\Naps2\OutputParser;
use ScanBridge\Naps2\Platform;
use ScanBridge\Naps2\ProcessRunner;
use ScanBridge\Options\CommandBuilder;
use ScanBridge\Options\NormalizedOptions;
use ScanBridge\Options\OptionValidator;
use ScanBridge\Spec\OptionSpec;
use ScanBridge\Support\TempWorkspace;

/**
 * Runs NAPS2.Console on the machine where PHP runs (scanner attached to the
 * server, a desktop/kiosk app, CLI workers, or import/convert jobs).
 */
final class LocalTransport implements TransportInterface
{
    /** @var list<string>|null */
    private ?array $command = null;

    private readonly OptionSpec $spec;
    private readonly OutputParser $parser;
    private readonly ProcessRunner $runner;

    /**
     * @param string|list<string>|null $executable NAPS2 path or command prefix; auto-detected when null
     */
    public function __construct(
        private readonly string|array|null $executable = null,
        private readonly float $timeout = 600.0,
        private readonly ?string $tempDir = null,
        ?OptionSpec $spec = null,
        ?ProcessRunner $runner = null,
        private readonly ?string $platform = null,
    ) {
        $this->spec = $spec ?? OptionSpec::load();
        $this->parser = new OutputParser($this->spec);
        $this->runner = $runner ?? new ProcessRunner();
    }

    /** @return list<string> */
    public function command(): array
    {
        return $this->command ??= (new ExecutableLocator($this->platform ?? ''))->locate($this->executable);
    }

    public function devices(string $driver): array
    {
        (new OptionValidator($this->spec))->validate(['driver' => $driver]);
        $result = $this->runner->run([...$this->command(), '--listdevices', '--driver=' . $driver], 120.0);
        $error = $this->parser->error($result->output(), $result->exitCode);
        if ($error !== null) {
            throw $error;
        }

        return array_map(
            static fn (string $name): Device => new Device($name, $driver),
            $this->parser->deviceNames($result->stdout),
        );
    }

    public function run(NormalizedOptions $options, array $imports = [], ?callable $onProgress = null, ?callable $isCancelled = null): Document
    {
        $workspace = TempWorkspace::create($this->tempDir);
        try {
            $args = $this->prepare($options, $imports, $workspace);
            $log = [];
            $result = $this->runner->run(
                [...$this->command(), ...$args],
                $this->timeout,
                function (string $line) use (&$log, $onProgress): void {
                    $event = $this->parser->progress($line);
                    $log[] = OutputParser::sanitize($line);
                    if ($event !== null && $onProgress !== null) {
                        $onProgress($event);
                    }
                },
                $isCancelled,
            );

            $error = $this->parser->error($result->output(), $result->exitCode);
            if ($error !== null) {
                throw $error;
            }

            $files = $this->collect($workspace->path('out'));
            $deliversElsewhere = isset($options->options['email']) || !empty($options->options['autosave']);
            if ($files === [] && !$deliversElsewhere) {
                throw new Naps2Exception('NAPS2 finished without producing a file.', 'NO_OUTPUT', OutputParser::sanitize($result->output()));
            }

            return new Document($files, $workspace, $log);
        } catch (\Throwable $e) {
            $workspace->release();
            throw $e;
        }
    }

    public function install(string $component): void
    {
        (new OptionValidator($this->spec))->validate(['install' => $component]);
        $result = $this->runner->run([...$this->command(), '--install=' . $component], 1800.0);
        $error = $this->parser->error($result->output(), $result->exitCode);
        if ($error !== null) {
            throw $error;
        }
    }

    public function version(): string
    {
        $result = $this->runner->run([...$this->command(), '--version'], 60.0);
        if (preg_match('/NAPS2(?:\.Console)?\s+v?(\d+\.\d+(?:\.\d+)?)/i', $result->output(), $m) === 1) {
            return $m[1];
        }
        throw new ScanBridgeException('Unable to determine the NAPS2 version.');
    }

    public function capabilities(): array
    {
        $platform = $this->platform ?? Platform::current();

        return [
            'transport' => 'local',
            'platform' => $platform,
            'drivers' => $this->spec->drivers($platform),
            'defaultDriver' => $this->spec->defaultDriver($platform),
            'formats' => array_keys($this->spec->outputFormats()),
            'pageSizes' => $this->spec->pageSizes(),
            'naps2' => $this->version(),
        ];
    }

    /**
     * @param list<string> $imports
     *
     * @return list<string>
     */
    private function prepare(NormalizedOptions $options, array $imports, TempWorkspace $workspace): array
    {
        $format = $options->format ?? 'pdf';
        $info = $this->spec->outputFormat($format) ?? throw new ValidationException(['format' => 'Unsupported format.']);
        $name = self::baseName($options->filename);

        $canonical = $options->options;
        $canonical['output'] = $workspace->dir('out') . DIRECTORY_SEPARATOR . $name . '.' . $info['extension'];
        $canonical['verbose'] = true;
        $canonical['force'] = true;

        if ($options->encryption !== null) {
            $canonical['encryptConfig'] = $workspace->write('encryption.xml', $options->encryption->toXml());
        }
        if ($imports !== []) {
            $canonical['import'] = $this->importList($imports, $workspace);
            $canonical['number'] ??= 0;
        }

        (new OptionValidator($this->spec))->validate($canonical);

        return (new CommandBuilder($this->spec))->build($canonical);
    }

    /** @param list<string> $imports */
    private function importList(array $imports, TempWorkspace $workspace): string
    {
        $allowed = $this->spec->importExtensions();
        $parts = [];
        foreach ($imports as $i => $entry) {
            $slice = '';
            if (preg_match('/^(.*?)(\[-?\d*(?::-?\d*)?\])$/', $entry, $m) === 1) {
                [$entry, $slice] = [$m[1], $m[2]];
            }
            if (!is_file($entry) || !is_readable($entry)) {
                throw new ValidationException(["import.{$i}" => 'File not found or not readable: ' . basename($entry)]);
            }
            $ext = strtolower(pathinfo($entry, PATHINFO_EXTENSION));
            if (!in_array($ext, $allowed, true)) {
                throw new ValidationException(["import.{$i}" => 'Unsupported import type. Allowed: ' . implode(', ', $allowed)]);
            }
            // ';' separates files and '[' starts a slice, so copy such paths to a safe name.
            if (preg_match('/[;\[\]]/', $entry) === 1) {
                $copy = $workspace->dir('in') . DIRECTORY_SEPARATOR . "import-{$i}.{$ext}";
                if (!@copy($entry, $copy)) {
                    throw new ScanBridgeException('Unable to stage an import file.');
                }
                $entry = $copy;
            }
            $parts[] = $entry . $slice;
        }

        return implode(';', $parts);
    }

    private static function baseName(?string $filename): string
    {
        if ($filename === null || $filename === '') {
            return 'scan';
        }
        $base = preg_replace('/\.(pdf|jpe?g|png|bmp|tiff?)$/i', '', basename(str_replace('\\', '/', $filename))) ?? '';
        $problem = self::baseNameError($base);
        if ($problem !== null) {
            throw new ValidationException(['filename' => $problem]);
        }

        return $base;
    }

    /** Why an output file name is not usable, or null. Mirrors baseNameError() in agent/src/options.js. */
    public static function baseNameError(string $base): ?string
    {
        if (trim($base) === '') {
            return 'Enter a file name, or leave it empty for the default.';
        }
        if (mb_strlen($base) > 150) {
            return 'Use at most 150 characters.';
        }
        if (preg_match_all('/[^\p{L}\p{N} ._()\-$]/u', $base, $m) > 0) {
            $bad = array_map(static fn (string $c): string => '"' . $c . '"', array_values(array_unique($m[0])));

            return 'Remove ' . implode(' ', $bad) . '. Use letters, numbers, spaces, . _ - ( ) and date placeholders such as $(YYYY).';
        }
        if (str_starts_with($base, '.')) {
            return 'The name cannot start with a dot.';
        }
        if (preg_match('/[. ]$|^ /', $base) === 1) {
            return 'The name cannot start or end with a space, or end with a dot.';
        }
        if (preg_match('/^(con|prn|aux|nul|com[0-9¹²³]|lpt[0-9¹²³])(\..*)?$/iu', $base) === 1) {
            return sprintf('"%s" is reserved by Windows. Choose another name.', $base);
        }

        return null;
    }

    /** @return list<DocumentFile> */
    private function collect(string $dir): array
    {
        if (!is_dir($dir)) {
            return [];
        }
        $names = array_values(array_filter(
            scandir($dir) ?: [],
            static fn (string $f): bool => is_file($dir . DIRECTORY_SEPARATOR . $f),
        ));
        natsort($names);

        return array_map(
            static fn (string $f): DocumentFile => new DocumentFile($dir . DIRECTORY_SEPARATOR . $f, $f),
            array_values($names),
        );
    }
}
