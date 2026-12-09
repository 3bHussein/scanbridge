<?php

declare(strict_types=1);

// The SDK has no runtime dependencies, so the demo uses a tiny PSR-4 loader instead
// of vendor/autoload.php (which would also load the dev tools' requirements).
spl_autoload_register(static function (string $class): void {
    if (str_starts_with($class, 'ScanBridge\\')) {
        $file = dirname(__DIR__) . '/src/' . str_replace('\\', '/', substr($class, 11)) . '.php';
        if (is_file($file)) {
            require $file;
        }
    }
});

const DEMO_STORAGE = __DIR__ . '/storage';
