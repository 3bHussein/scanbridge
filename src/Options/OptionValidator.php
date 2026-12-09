<?php

declare(strict_types=1);

namespace ScanBridge\Options;

use ScanBridge\Exception\ValidationException;
use ScanBridge\Spec\OptionSpec;

/**
 * Validates canonical options against the spec: types, ranges, enums,
 * mutually exclusive groups, conflicts and requirements.
 * Mirrors agent/src/options.js validate().
 */
final class OptionValidator
{
    public const PAGE_SIZE_DIMENSION = '/^\d{1,4}(\.\d{1,3})?x\d{1,4}(\.\d{1,3})?(in|cm|mm)$/';
    public const OCR_LANG = '/^[a-z]{3}(_[a-z]{2,5})?(\+[a-z]{3}(_[a-z]{2,5})?){0,9}$/';
    public const EMAIL = '/^[^\s@,;<>"]{1,64}@[^\s@,;<>"]{1,253}\.[^\s@,;<>"]{2,63}$/';
    public const FILENAME = '/^(?!\.)[\p{L}\p{N} ._()\-$]{1,200}\.[a-z]{3,4}$/u';

    public function __construct(private readonly OptionSpec $spec)
    {
    }

    /**
     * @param array<string, mixed> $options canonical options
     *
     * @throws ValidationException
     */
    public function validate(array $options): void
    {
        $errors = [];
        $exclusive = [];

        foreach ($options as $key => $value) {
            $def = $this->spec->option($key);
            if ($def === null) {
                $errors[$key] = 'Unknown option.';
                continue;
            }
            $error = $this->checkValue($def, $value);
            if ($error !== null) {
                $errors[$key] = $error;
                continue;
            }
            if (isset($def['exclusive'])) {
                $exclusive[$def['exclusive']][] = $key;
            }
            foreach ($def['conflicts'] ?? [] as $other) {
                if (isset($options[$other])) {
                    $errors[$key] = "Cannot be combined with {$other}.";
                }
            }
            foreach ($def['requires'] ?? [] as $required) {
                if (!isset($options[$required])) {
                    $errors[$key] = "Requires {$required}.";
                }
            }
        }

        foreach ($exclusive as $group => $keys) {
            if (count($keys) > 1) {
                $errors[$group] = 'Only one of ' . implode(', ', $keys) . ' may be used.';
            }
        }

        if ($errors !== []) {
            throw new ValidationException($errors);
        }
    }

    /** @param array<string, mixed> $def */
    private function checkValue(array $def, mixed $value): ?string
    {
        switch ($def['type']) {
            case 'flag':
                return $value === true ? null : 'Must be true or false.';
            case 'integer':
                if (is_string($value) && preg_match('/^-?\d+$/', $value) === 1) {
                    $value = (int) $value;
                }
                if (!is_int($value)) {
                    return 'Must be an integer.';
                }
                if ($value < $def['min'] || $value > $def['max']) {
                    return "Must be between {$def['min']} and {$def['max']}.";
                }

                return null;
            case 'enum':
                return is_string($value) && in_array($value, $def['values'], true)
                    ? null
                    : 'Allowed values: ' . implode(', ', $def['values']) . '.';
            case 'pageSize':
                if (!is_string($value)) {
                    return 'Must be a string.';
                }

                return in_array($value, $this->spec->pageSizes(), true) || preg_match(self::PAGE_SIZE_DIMENSION, $value) === 1
                    ? null
                    : 'Use ' . implode(', ', $this->spec->pageSizes()) . ' or a size like 210x297mm / 8.5x11in.';
            case 'ocrLang':
                return is_string($value) && preg_match(self::OCR_LANG, $value) === 1
                    ? null
                    : 'Use ISO 639-2 codes joined with "+", e.g. eng+fra.';
            case 'component':
                return is_string($value) && preg_match('/' . $def['pattern'] . '/', $value) === 1
                    ? null
                    : 'Unknown component (e.g. ocr-eng, generic-import).';
            case 'emailList':
                if (!is_string($value) || $value === '') {
                    return 'Must be a comma-separated list of addresses.';
                }
                foreach (explode(',', $value) as $address) {
                    if (preg_match(self::EMAIL, trim($address)) !== 1) {
                        return 'Invalid email address.';
                    }
                }

                return null;
            case 'filename':
                return is_string($value) && preg_match(self::FILENAME, $value) === 1
                    ? null
                    : 'Must be a plain file name with an extension (no directories).';
            case 'text':
            case 'secret':
                return $this->checkText($value, $def['maxLength'], false);
            case 'multilineText':
                return $this->checkText($value, $def['maxLength'], true);
            case 'path':
            case 'pathList':
                if (!is_string($value) || $value === '' || str_contains($value, "\0")) {
                    return 'Must be a non-empty path.';
                }

                return preg_match('/[\x00-\x1F\x7F]/', $value) === 1 ? 'Contains control characters.' : null;
        }

        return 'Unsupported option type.';
    }

    private function checkText(mixed $value, int $max, bool $multiline): ?string
    {
        if (!is_string($value)) {
            return 'Must be a string.';
        }
        if (mb_strlen($value) > $max) {
            return "Must be at most {$max} characters.";
        }
        $pattern = $multiline ? '/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/' : '/[\x00-\x1F\x7F]/';

        return preg_match($pattern, $value) === 1 ? 'Contains control characters.' : null;
    }
}
