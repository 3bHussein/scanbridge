<?php

declare(strict_types=1);

namespace ScanBridge\Support;

/**
 * Expands NAPS2 file-name placeholders in PHP, with the same meaning NAPS2 gives them:
 * $(YYYY) $(YY) $(MM) $(DD) $(hh) $(mm) $(ss) and the auto-incrementing
 * $(nnnn) $(nnn) $(nn) $(n), which pick the lowest number whose file does not exist yet.
 */
final class Placeholders
{
    private const NUMBER = '/\$\((n{1,4})\)/';

    public static function expandDate(string $template, ?\DateTimeInterface $now = null): string
    {
        $now ??= new \DateTimeImmutable();

        return strtr($template, [
            '$(YYYY)' => $now->format('Y'),
            '$(YY)' => $now->format('y'),
            '$(MM)' => $now->format('m'),
            '$(DD)' => $now->format('d'),
            '$(hh)' => $now->format('H'),
            '$(mm)' => $now->format('i'),
            '$(ss)' => $now->format('s'),
        ]);
    }

    public static function hasNumber(string $template): bool
    {
        return preg_match(self::NUMBER, $template) === 1;
    }

    /** Replaces number placeholders with a fixed number. */
    public static function withNumber(string $template, int $number): string
    {
        return preg_replace_callback(
            self::NUMBER,
            static fn (array $m): string => str_pad((string) $number, strlen($m[1]), '0', STR_PAD_LEFT),
            $template,
        ) ?? $template;
    }

    /**
     * Expands everything; number placeholders get the lowest free number (>= $start)
     * according to $exists (defaults to file_exists).
     *
     * @param callable(string): bool|null $exists
     */
    public static function expand(string $template, ?\DateTimeInterface $now = null, ?callable $exists = null, int $start = 1): string
    {
        $resolved = self::expandDate($template, $now);

        return self::hasNumber($resolved) ? self::nextFree($resolved, $start, $exists)[0] : $resolved;
    }

    /**
     * Lowest number >= $start for which the expanded name does not exist.
     *
     * @param callable(string): bool|null $exists
     *
     * @return array{0: string, 1: int} the expanded name and the number used
     */
    public static function nextFree(string $template, int $start = 1, ?callable $exists = null): array
    {
        $exists ??= 'file_exists';
        for ($n = $start; $n < $start + 100_000; $n++) {
            $candidate = self::withNumber($template, $n);
            if (!$exists($candidate)) {
                return [$candidate, $n];
            }
        }
        throw new \ScanBridge\Exception\ScanBridgeException('No free file name for the template.');
    }
}
