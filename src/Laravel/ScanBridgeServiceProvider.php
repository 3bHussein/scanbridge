<?php

declare(strict_types=1);

namespace ScanBridge\Laravel;

use Illuminate\Contracts\Events\Dispatcher;
use Illuminate\Support\Facades\Blade;
use Illuminate\Support\Facades\Route;
use Illuminate\Support\ServiceProvider;
use ScanBridge\Document;
use ScanBridge\Event\ProgressEvent;
use ScanBridge\Html\Widget;
use ScanBridge\Laravel\Events\ScanCompleted;
use ScanBridge\Laravel\Events\ScanFailed;
use ScanBridge\Laravel\Events\ScanProgress;
use ScanBridge\Laravel\Http\UploadController;
use ScanBridge\Scanner;

final class ScanBridgeServiceProvider extends ServiceProvider
{
    public function register(): void
    {
        $this->mergeConfigFrom(__DIR__ . '/../../config/scanbridge.php', 'scanbridge');

        $this->app->singleton(Scanner::class, function ($app): Scanner {
            $config = $app['config']['scanbridge'];
            $scanner = Scanner::connect([
                'transport' => $config['transport'] ?? 'auto',
                'naps2' => $config['naps2'] ?? null,
                'timeout' => $config['timeout'] ?? 600,
                'temp_dir' => $config['temp_dir'] ?? null,
                'agent' => $config['agent'] ?? [],
            ]);

            /** @var Dispatcher $events */
            $events = $app['events'];
            $scanner
                ->onProgress(static fn (ProgressEvent $e) => $events->dispatch(new ScanProgress($e)))
                ->onCompleted(static fn (string $op, Document $d) => $events->dispatch(new ScanCompleted($op, $d)))
                ->onFailed(static fn (string $op, \Throwable $e) => $events->dispatch(new ScanFailed($op, $e)));

            return $scanner;
        });
        $this->app->alias(Scanner::class, 'scanbridge');
    }

    public function boot(): void
    {
        if ($this->app->runningInConsole()) {
            $this->publishes([__DIR__ . '/../../config/scanbridge.php' => config_path('scanbridge.php')], 'scanbridge-config');
            $this->publishes([__DIR__ . '/../../js/src' => public_path('vendor/scanbridge')], 'scanbridge-assets');
        }

        $upload = $this->app['config']['scanbridge.upload'];
        if (!empty($upload['enabled'])) {
            Route::middleware($upload['middleware'] ?? ['web'])
                ->post($upload['path'], UploadController::class)
                ->name($upload['name'] ?? 'scanbridge.upload');
        }

        // @scanbridge or @scanbridge(['format' => 'pdf', 'ocr' => 'eng'])
        Blade::directive('scanbridge', static fn (string $expression): string => '<?php echo \\' . self::class . '::widget(' . ($expression ?: '[]') . '); ?>');
        // @scanbridgeDialog(['target-input' => '#attachment'], 'Scan document', ['class' => 'btn btn-primary'])
        Blade::directive('scanbridgeDialog', static fn (string $expression): string => '<?php echo \\' . self::class . '::dialog(' . ($expression ?: '') . '); ?>');
    }

    /**
     * A button that opens the scanner in a dialog: @scanbridgeDialog(['target-input' => '#file'], 'Scan document')
     *
     * @param array<string, mixed>  $attributes
     * @param array<string, string> $button
     */
    public static function dialog(array $attributes = [], string $buttonLabel = 'Scan document', array $button = []): string
    {
        return Widget::dialog($attributes + self::defaults(!isset($attributes['target-input'])), $buttonLabel, $button);
    }

    /** @param array<string, mixed> $attributes */
    public static function widget(array $attributes = []): string
    {
        return Widget::render($attributes + self::defaults(true));
    }

    /** @return array<string, mixed> */
    private static function defaults(bool $withUploadRoute): array
    {
        $config = config('scanbridge');
        $defaults = [
            'assets' => $config['assets_url'] ?? '/vendor/scanbridge',
            'csrf-token' => csrf_token(),
            'upload-field' => $config['upload']['field'] ?? 'document',
        ];
        if ($withUploadRoute && !empty($config['upload']['enabled'])) {
            $defaults['upload-url'] = route($config['upload']['name'] ?? 'scanbridge.upload');
        }

        return $defaults;
    }
}
