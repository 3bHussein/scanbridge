<?php

declare(strict_types=1);

namespace ScanBridge\Options;

use ScanBridge\Exception\ValidationException;
use ScanBridge\Pdf\EncryptionConfig;
use ScanBridge\Spec\OptionSpec;

/**
 * Turns the friendly, developer-facing option array into canonical NAPS2 option
 * keys (the "key" column of spec/naps2-options.json).
 *
 * The same rules are implemented in agent/src/options.js; both are checked
 * against spec/fixtures/argv-cases.json.
 */
final class OptionNormalizer
{
    private const ALIASES = [
        'paperSize' => 'pageSize',
        'pagesize' => 'pageSize',
        'resolution' => 'dpi',
        'color' => 'bitDepth',
        'colorMode' => 'bitDepth',
        'mode' => 'bitDepth',
        'bitdepth' => 'bitDepth',
        'scans' => 'number',
        'tiffCompression' => 'tiffComp',
        'progressWindow' => 'progress',
        'useSavedEncryption' => 'useSavedEncryptConfig',
    ];

    private const BIT_DEPTH = [
        'color' => 'color', 'colour' => 'color', 'rgb' => 'color',
        'gray' => 'gray', 'grey' => 'gray', 'grayscale' => 'gray', 'greyscale' => 'gray',
        'bw' => 'bw', 'blackwhite' => 'bw', 'black_white' => 'bw', 'mono' => 'bw', 'monochrome' => 'bw', 'lineart' => 'bw',
    ];

    private const SOURCE = ['flatbed' => 'glass', 'glass' => 'glass', 'adf' => 'feeder', 'feeder' => 'feeder', 'duplex' => 'duplex'];

    private const ORDER = [
        'interleave' => 'interleave',
        'altinterleave' => 'altInterleave',
        'deinterleave' => 'deinterleave',
        'altdeinterleave' => 'altDeinterleave',
        'reverse' => 'reverse',
    ];

    private const PDF_KEYS = [
        'title' => 'pdfTitle',
        'author' => 'pdfAuthor',
        'subject' => 'pdfSubject',
        'keywords' => 'pdfKeywords',
        'compat' => 'pdfCompat',
        'compatibility' => 'pdfCompat',
        'useSavedMetadata' => 'useSavedMetadata',
        'useSavedEncryption' => 'useSavedEncryptConfig',
    ];

    private const EMAIL_KEYS = [
        'filename' => 'email',
        'attachment' => 'email',
        'to' => 'to',
        'cc' => 'cc',
        'bcc' => 'bcc',
        'subject' => 'subject',
        'body' => 'body',
        'autoSend' => 'autoSend',
        'silentSend' => 'silentSend',
    ];

    private const PDF_COMPAT = ['default' => 'default', 'a1b' => 'A1-b', 'a2b' => 'A2-b', 'a3b' => 'A3-b', 'a3u' => 'A3-u'];

    public function __construct(private readonly OptionSpec $spec)
    {
    }

    /**
     * @param array<string, mixed> $input
     */
    public function normalize(array $input): NormalizedOptions
    {
        $out = [];
        $errors = [];
        $format = null;
        $filename = null;
        $encryption = null;

        foreach ($input as $rawKey => $value) {
            $key = self::ALIASES[$rawKey] ?? $rawKey;
            if ($value === null) {
                continue;
            }

            switch ($key) {
                case 'format':
                    $format = strtolower((string) $value);
                    if ($this->spec->outputFormat($format) === null) {
                        $errors['format'] = 'Unsupported format. Allowed: ' . implode(', ', array_keys($this->spec->outputFormats()));
                    }
                    continue 2;
                case 'filename':
                    $filename = (string) $value;
                    continue 2;
                case 'ocr':
                    if ($value === true) {
                        $out['enableOcr'] = true;
                    } elseif ($value === false) {
                        $out['disableOcr'] = true;
                    } else {
                        $out['ocrLang'] = is_array($value) ? implode('+', $value) : (string) $value;
                    }
                    continue 2;
                case 'ocrLang':
                    $out['ocrLang'] = is_array($value) ? implode('+', $value) : (string) $value;
                    continue 2;
                case 'pdf':
                    if (!is_array($value)) {
                        $errors['pdf'] = 'Must be an array.';
                        continue 2;
                    }
                    foreach ($value as $pk => $pv) {
                        if (!isset(self::PDF_KEYS[$pk])) {
                            $errors["pdf.{$pk}"] = 'Unknown PDF option.';
                            continue;
                        }
                        $out[self::PDF_KEYS[$pk]] = $pv;
                    }
                    continue 2;
                case 'encryption':
                    if ($value instanceof EncryptionConfig) {
                        $encryption = $value;
                    } elseif (is_array($value)) {
                        try {
                            $encryption = EncryptionConfig::fromArray($value);
                        } catch (ValidationException $e) {
                            $errors += $e->errors();
                        }
                    } else {
                        $errors['encryption'] = 'Must be an array or EncryptionConfig.';
                    }
                    continue 2;
                case 'order':
                    foreach ((array) $value as $o) {
                        $flag = self::ORDER[strtolower((string) $o)] ?? null;
                        if ($flag === null) {
                            $errors['order'] = 'Allowed: interleave, altInterleave, deinterleave, altDeinterleave, reverse.';
                        } else {
                            $out[$flag] = true;
                        }
                    }
                    continue 2;
                case 'split':
                    $this->normalizeSplit($value, $out, $errors);
                    continue 2;
                case 'email':
                    if (is_string($value)) {
                        $out['email'] = $value;
                        continue 2;
                    }
                    if (!is_array($value)) {
                        $errors['email'] = 'Must be a filename or an array.';
                        continue 2;
                    }
                    foreach ($value as $ek => $ev) {
                        if (!isset(self::EMAIL_KEYS[$ek])) {
                            $errors["email.{$ek}"] = 'Unknown email option.';
                            continue;
                        }
                        $out[self::EMAIL_KEYS[$ek]] = is_array($ev) ? implode(',', $ev) : $ev;
                    }
                    continue 2;
                case 'to':
                case 'cc':
                case 'bcc':
                    $out[$key] = is_array($value) ? implode(',', $value) : $value;
                    continue 2;
                case 'bitDepth':
                    $mapped = self::BIT_DEPTH[strtolower((string) $value)] ?? null;
                    $out['bitDepth'] = $mapped ?? $value;
                    continue 2;
                case 'source':
                    $out['source'] = self::SOURCE[strtolower((string) $value)] ?? $value;
                    continue 2;
                case 'pdfCompat':
                    $out['pdfCompat'] = $value;
                    continue 2;
                case 'pageSize':
                case 'driver':
                    $out[$key] = is_string($value) ? strtolower($value) : $value;
                    continue 2;
            }

            if (!$this->spec->has($key)) {
                $errors[(string) $rawKey] = 'Unknown option.';
                continue;
            }
            $out[$key] = $value;
        }

        if (isset($out['pdfCompat']) && is_string($out['pdfCompat'])) {
            $c = strtolower(str_replace(['-', '_', '/', ' '], '', $out['pdfCompat']));
            $c = str_starts_with($c, 'pdf') ? substr($c, 3) : $c;
            $out['pdfCompat'] = self::PDF_COMPAT[$c] ?? $out['pdfCompat'];
        }

        // Default to deterministic settings instead of whatever profile the GUI used last.
        if (!isset($out['profile']) && !isset($out['noProfile']) && empty($out['autosave'])) {
            $out['noProfile'] = true;
        }

        // Drop false flags so they are not emitted.
        foreach ($out as $k => $v) {
            if ($v === false && ($this->spec->option($k)['type'] ?? null) === 'flag') {
                unset($out[$k]);
            }
        }

        if ($errors !== []) {
            throw new ValidationException($errors);
        }

        return new NormalizedOptions($out, $format, $filename, $encryption);
    }

    /**
     * @param array<string, mixed>  $out
     * @param array<string, string> $errors
     */
    private function normalizeSplit(mixed $value, array &$out, array &$errors): void
    {
        if ($value === false) {
            return;
        }
        if ($value === true) {
            $out['split'] = true;

            return;
        }
        if (is_int($value) || (is_string($value) && ctype_digit($value))) {
            $out['splitSize'] = (int) $value;

            return;
        }
        $mode = strtolower(str_replace(['-', '_'], '', (string) $value));
        match ($mode) {
            'page', 'pages', 'split' => $out['split'] = true,
            'scan', 'scans' => $out['splitScans'] = true,
            'patcht' => $out['splitPatchT'] = true,
            default => $errors['split'] = 'Use true, an integer page count, "pages", "scans" or "patcht".',
        };
    }
}
