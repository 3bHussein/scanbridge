<?php

declare(strict_types=1);

namespace ScanBridge\Options;

use ScanBridge\Pdf\EncryptionConfig;

/**
 * Fluent, IDE-friendly alternative to the plain options array.
 *
 *     $scanner->scan(ScanOptions::make()->driver('wia')->duplex()->dpi(300)->pdf()->ocr('eng'));
 */
final class ScanOptions
{
    /** @var array<string, mixed> */
    private array $options = [];

    public static function make(): self
    {
        return new self();
    }

    /** @param array<string, mixed> $options */
    public static function fromArray(array $options): self
    {
        $self = new self();
        $self->options = $options;

        return $self;
    }

    public function set(string $key, mixed $value): self
    {
        $clone = clone $this;
        $clone->options[$key] = $value;

        return $clone;
    }

    public function driver(string $driver): self { return $this->set('driver', $driver); }
    public function device(string $device): self { return $this->set('device', $device); }
    public function profile(string $name): self { return $this->set('profile', $name); }
    public function noProfile(bool $on = true): self { return $this->set('noProfile', $on); }
    public function source(string $source): self { return $this->set('source', $source); }
    public function glass(): self { return $this->source('glass'); }
    public function feeder(): self { return $this->source('feeder'); }
    public function duplex(): self { return $this->source('duplex'); }
    public function dpi(int $dpi): self { return $this->set('dpi', $dpi); }
    public function pageSize(string $size): self { return $this->set('pageSize', $size); }
    public function color(): self { return $this->set('bitDepth', 'color'); }
    public function grayscale(): self { return $this->set('bitDepth', 'gray'); }
    public function blackAndWhite(): self { return $this->set('bitDepth', 'bw'); }
    public function format(string $format): self { return $this->set('format', $format); }
    public function pdf(): self { return $this->format('pdf'); }
    public function jpeg(int $quality = 75): self { return $this->format('jpg')->set('jpegQuality', $quality); }
    public function png(): self { return $this->format('png'); }
    public function tiff(string $compression = 'auto'): self { return $this->format('tiff')->set('tiffComp', $compression); }
    public function filename(string $template): self { return $this->set('filename', $template); }
    public function deskew(bool $on = true): self { return $this->set('deskew', $on); }
    public function rotate(int $degrees): self { return $this->set('rotate', $degrees); }
    public function scans(int $count): self { return $this->set('number', $count); }
    public function delay(int $milliseconds, bool $firstNow = false): self { return $this->set('delay', $milliseconds)->set('firstNow', $firstNow); }
    public function order(string $order): self { return $this->set('order', $order); }
    public function reverse(bool $on = true): self { return $this->set('reverse', $on); }
    public function split(bool|int|string $mode = true): self { return $this->set('split', $mode); }
    public function importPassword(string $password): self { return $this->set('importPassword', $password); }

    /** @param bool|string|list<string> $languages true, false, "eng", "eng+fra" or ["eng", "fra"] */
    public function ocr(bool|string|array $languages = true): self { return $this->set('ocr', $languages); }

    /** @param array<string, mixed> $metadata title, author, subject, keywords, compat */
    public function pdfMetadata(array $metadata): self { return $this->set('pdf', array_merge($this->options['pdf'] ?? [], $metadata)); }
    public function pdfA(string $compat = 'A2-b'): self { return $this->pdfMetadata(['compat' => $compat]); }

    /** @param array<string, mixed>|EncryptionConfig $config */
    public function encrypt(array|EncryptionConfig $config): self { return $this->set('encryption', $config); }

    /** @param array<string, mixed> $email filename, to, cc, bcc, subject, body, autoSend, silentSend */
    public function email(array $email): self { return $this->set('email', $email); }

    /** @return array<string, mixed> */
    public function toArray(): array
    {
        return $this->options;
    }
}
