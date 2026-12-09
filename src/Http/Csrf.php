<?php

declare(strict_types=1);

namespace ScanBridge\Http;

/**
 * Session-based CSRF token for Core PHP apps (frameworks should use their own).
 * The browser SDK sends it in the X-CSRF-Token header when uploading.
 */
final class Csrf
{
    private const KEY = '_scanbridge_csrf';

    public static function token(): string
    {
        self::ensureSession();
        if (!isset($_SESSION[self::KEY]) || !is_string($_SESSION[self::KEY])) {
            $_SESSION[self::KEY] = bin2hex(random_bytes(32));
        }

        return $_SESSION[self::KEY];
    }

    /**
     * Accepts any value so request input can be passed straight in: an array such as
     * _token[]=x is simply a mismatch, not a TypeError.
     */
    public static function verify(mixed $token = null): bool
    {
        self::ensureSession();
        $token ??= $_SERVER['HTTP_X_CSRF_TOKEN'] ?? $_POST['_token'] ?? null;
        $expected = $_SESSION[self::KEY] ?? null;

        return is_string($token) && is_string($expected) && hash_equals($expected, $token);
    }

    private static function ensureSession(): void
    {
        if (session_status() === PHP_SESSION_NONE) {
            session_start(['cookie_httponly' => true, 'cookie_samesite' => 'Lax', 'use_strict_mode' => true]);
        }
    }
}
