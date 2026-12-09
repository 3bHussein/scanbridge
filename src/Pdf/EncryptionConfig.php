<?php

declare(strict_types=1);

namespace ScanBridge\Pdf;

use ScanBridge\Exception\ValidationException;

/**
 * PDF encryption settings, serialised to the PdfEncryption XML format that
 * NAPS2.Console reads through --encryptconfig. The XML is written to a
 * private temporary file and deleted after the run.
 */
final class EncryptionConfig
{
    public const PERMISSIONS = [
        'allowContentCopyingForAccessibility' => 'AllowContentCopyingForAccessibility',
        'allowAnnotations' => 'AllowAnnotations',
        'allowDocumentAssembly' => 'AllowDocumentAssembly',
        'allowContentCopying' => 'AllowContentCopying',
        'allowFormFilling' => 'AllowFormFilling',
        'allowFullQualityPrinting' => 'AllowFullQualityPrinting',
        'allowDocumentModification' => 'AllowDocumentModification',
        'allowPrinting' => 'AllowPrinting',
    ];

    /**
     * @param array<string, bool> $permissions keys from PERMISSIONS
     */
    public function __construct(
        public readonly ?string $userPassword = null,
        public readonly ?string $ownerPassword = null,
        public readonly array $permissions = [],
    ) {
        $errors = [];
        foreach (['userPassword' => $userPassword, 'ownerPassword' => $ownerPassword] as $k => $v) {
            if ($v !== null && (strlen($v) > 128 || preg_match('/[\x00-\x1F\x7F]/', $v) === 1)) {
                $errors["encryption.{$k}"] = 'Must be at most 128 printable characters.';
            }
        }
        if ($userPassword === null && $ownerPassword === null) {
            $errors['encryption'] = 'Set userPassword and/or ownerPassword.';
        }
        foreach ($permissions as $k => $v) {
            if (!isset(self::PERMISSIONS[$k]) || !is_bool($v)) {
                $errors["encryption.{$k}"] = 'Unknown permission or not a boolean.';
            }
        }
        if ($errors !== []) {
            throw new ValidationException($errors);
        }
    }

    /** @param array<string, mixed> $data */
    public static function fromArray(array $data): self
    {
        $permissions = $data['permissions'] ?? [];
        foreach (self::PERMISSIONS as $key => $_) {
            if (array_key_exists($key, $data)) {
                $permissions[$key] = $data[$key];
            }
        }
        $unknown = array_diff(array_keys($data), ['userPassword', 'ownerPassword', 'permissions', ...array_keys(self::PERMISSIONS)]);
        if ($unknown !== []) {
            throw new ValidationException(array_fill_keys(array_map(static fn ($k) => "encryption.{$k}", $unknown), 'Unknown encryption option.'));
        }

        return new self(
            isset($data['userPassword']) ? (string) $data['userPassword'] : null,
            isset($data['ownerPassword']) ? (string) $data['ownerPassword'] : null,
            $permissions,
        );
    }

    public function toXml(): string
    {
        $esc = static fn (string $v): string => htmlspecialchars($v, ENT_XML1 | ENT_QUOTES, 'UTF-8');
        $xml = "<?xml version=\"1.0\" encoding=\"utf-8\"?>\n<PdfEncryption>\n  <EncryptPdf>true</EncryptPdf>\n";
        if ($this->userPassword !== null) {
            $xml .= '  <UserPassword>' . $esc($this->userPassword) . "</UserPassword>\n";
        }
        if ($this->ownerPassword !== null) {
            $xml .= '  <OwnerPassword>' . $esc($this->ownerPassword) . "</OwnerPassword>\n";
        }
        foreach (self::PERMISSIONS as $key => $element) {
            $allowed = $this->permissions[$key] ?? true;
            $xml .= "  <{$element}>" . ($allowed ? 'true' : 'false') . "</{$element}>\n";
        }

        return $xml . "</PdfEncryption>\n";
    }
}
