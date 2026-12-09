<?php

declare(strict_types=1);

namespace ScanBridge\Tests\Unit;

use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\TestCase;
use ScanBridge\Exception\ValidationException;
use ScanBridge\Naps2\OutputParser;
use ScanBridge\Options\CommandBuilder;
use ScanBridge\Options\OptionNormalizer;
use ScanBridge\Options\OptionValidator;
use ScanBridge\Spec\OptionSpec;

/**
 * Runs the language-neutral fixtures in spec/fixtures. The agent runs the same
 * files (agent/test/options.test.js), so PHP and Node cannot drift apart.
 */
final class SharedFixturesTest extends TestCase
{
    private static function fixture(string $name): array
    {
        return json_decode((string) file_get_contents(dirname(__DIR__, 2) . "/spec/fixtures/{$name}.json"), true, 512, JSON_THROW_ON_ERROR);
    }

    private static function cases(string $file, string $key): array
    {
        $out = [];
        foreach (self::fixture($file)[$key] as $case) {
            $out[$case['name'] ?? $case['line'] ?? (string) count($out)] = [$case];
        }

        return $out;
    }

    public static function argvCases(): array { return self::cases('argv-cases', 'cases'); }
    public static function invalidCases(): array { return self::cases('argv-cases', 'invalid'); }
    public static function normalizeErrorCases(): array { return self::cases('argv-cases', 'normalizeErrors'); }
    public static function errorOutputs(): array { return self::cases('output-cases', 'errors'); }
    public static function successOutputs(): array { return self::cases('output-cases', 'success'); }
    public static function progressLines(): array { return self::cases('output-cases', 'progress'); }

    #[DataProvider('argvCases')]
    public function testBuildsArgv(array $case): void
    {
        $spec = OptionSpec::load();
        $normalized = (new OptionNormalizer($spec))->normalize($case['input']);
        (new OptionValidator($spec))->validate($normalized->options);

        self::assertSame($case['argv'], (new CommandBuilder($spec))->build($normalized->options));
        self::assertSame($case['format'] ?? null, $normalized->format);
    }

    #[DataProvider('invalidCases')]
    public function testRejectsInvalidOptions(array $case): void
    {
        $spec = OptionSpec::load();
        try {
            $normalized = (new OptionNormalizer($spec))->normalize($case['input']);
            (new OptionValidator($spec))->validate($normalized->options);
            self::fail('Expected a ValidationException.');
        } catch (ValidationException $e) {
            foreach ($case['errors'] as $key) {
                self::assertArrayHasKey($key, $e->errors(), $e->getMessage());
            }
        }
    }

    #[DataProvider('normalizeErrorCases')]
    public function testRejectsUnknownFriendlyOptions(array $case): void
    {
        try {
            (new OptionNormalizer(OptionSpec::load()))->normalize($case['input']);
            self::fail('Expected a ValidationException.');
        } catch (ValidationException $e) {
            foreach ($case['errors'] as $key) {
                self::assertArrayHasKey($key, $e->errors(), $e->getMessage());
            }
        }
    }

    #[DataProvider('errorOutputs')]
    public function testClassifiesErrors(array $case): void
    {
        $error = (new OutputParser(OptionSpec::load()))->error($case['output'], $case['exitCode']);

        self::assertNotNull($error);
        self::assertSame($case['code'], $error->errorCode());
        if (isset($case['contains'])) {
            self::assertStringContainsString($case['contains'], $error->getMessage());
        }
        if (isset($case['notContains'])) {
            self::assertStringNotContainsString($case['notContains'], $error->getMessage());
            self::assertStringNotContainsString($case['notContains'], $error->output());
        }
    }

    #[DataProvider('successOutputs')]
    public function testAcceptsSuccessfulOutput(array $case): void
    {
        self::assertNull((new OutputParser(OptionSpec::load()))->error($case['output'], $case['exitCode']));
    }

    #[DataProvider('progressLines')]
    public function testParsesProgress(array $case): void
    {
        $event = (new OutputParser(OptionSpec::load()))->progress($case['line']);
        if ($case['type'] === null) {
            self::assertNull($event);

            return;
        }
        self::assertNotNull($event);
        self::assertSame($case['type'], $event->type);
        self::assertSame($case['current'], $event->current);
        self::assertSame($case['total'], $event->total);
        if (isset($case['notContains'])) {
            self::assertStringNotContainsString($case['notContains'], $event->message);
        }
    }

    public function testOutputFileNamesMatchTheAgent(): void
    {
        $baseName = new \ReflectionMethod(\ScanBridge\Transport\LocalTransport::class, 'baseName');
        $cases = self::fixture('filename-cases');
        foreach ($cases['valid'] as $case) {
            self::assertSame($case['base'], $baseName->invoke(null, $case['input']), json_encode($case['input']) ?: '');
        }
        foreach ($cases['invalid'] as $case) {
            try {
                $baseName->invoke(null, $case['input']);
                self::fail('Accepted ' . json_encode($case['input']));
            } catch (\ScanBridge\Exception\ValidationException $e) {
                self::assertStringContainsString($case['error'], $e->errors()['filename'] ?? '', json_encode($case['input']) ?: '');
            }
        }
    }

    public function testParsesDeviceList(): void
    {
        $fixture = self::fixture('output-cases')['devices'];
        self::assertSame($fixture['names'], (new OutputParser(OptionSpec::load()))->deviceNames($fixture['output']));
    }

    public function testEveryDocumentedOptionIsInTheSpec(): void
    {
        // Every option printed by `NAPS2.Console --help` (8.6.1), --help/--version excluded.
        $documented = ['--output', '--autosave', '--install', '--import', '--importpassword', '--progress', '--verbose', '--number',
            '--delay', '--waitscan', '--firstnow', '--force', '--wait', '--profile', '--noprofile', '--driver', '--device',
            '--listdevices', '--source', '--pagesize', '--dpi', '--bitdepth', '--deskew', '--rotate', '--interleave',
            '--altinterleave', '--deinterleave', '--altdeinterleave', '--reverse', '--split', '--splitscans', '--splitpatcht',
            '--splitsize', '--pdftitle', '--pdfauthor', '--pdfsubject', '--pdfkeywords', '--usesavedmetadata', '--encryptconfig',
            '--usesavedencryptconfig', '--pdfcompat', '--enableocr', '--disableocr', '--ocrlang', '--email', '--subject', '--body',
            '--to', '--cc', '--bcc', '--autosend', '--silentsend', '--jpegquality', '--tiffcomp'];
        $inSpec = array_column(OptionSpec::load()->options(), 'long');
        sort($documented);
        sort($inSpec);

        self::assertSame($documented, $inSpec);
    }
}
