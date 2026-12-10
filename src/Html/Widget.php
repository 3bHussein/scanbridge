<?php

declare(strict_types=1);

namespace ScanBridge\Html;

/**
 * Renders the <scanbridge-scanner> web component with safely escaped attributes.
 *
 *     echo Widget::render([
 *         'assets'     => '/vendor/scanbridge',   // where js/src is published
 *         'upload-url' => '/upload.php',
 *         'csrf-token' => Csrf::token(),
 *     ]);
 *
 * Or as a button that opens the scanner in a dialog:
 *
 *     echo Widget::dialog(['assets' => '/vendor/scanbridge', 'target-input' => '#attachment'], 'Scan document');
 */
final class Widget
{
    private const ATTRIBUTES = [
        'agent-url', 'upload-url', 'csrf-token', 'upload-field', 'target-input', 'attach-label', 'format', 'dpi',
        'source', 'bit-depth', 'driver', 'ocr', 'filename', 'theme', 'lang', 'max-pages',
        'simple', 'save-label', 'offline-help', 'download-url',
    ];

    /** @param array<string, string|int|bool|null> $attributes */
    public static function render(array $attributes = []): string
    {
        $assets = rtrim((string) ($attributes['assets'] ?? '/vendor/scanbridge'), '/');

        return '<script type="module" src="' . self::e($assets . '/scanbridge-ui.js') . '"></script>' . "\n"
            . self::tag($attributes);
    }

    /**
     * A button that opens the scanner in a modal <dialog>. The dialog closes and the
     * pages are cleared after the document was uploaded (upload-url) or attached to the
     * form (target-input). The script is loaded only when the button is first pressed.
     *
     * Listen for "scanbridge:uploaded" / "scanbridge:attached" on the document to react.
     *
     * @param array<string, string|int|bool|null> $attributes scanner attributes, plus "assets" and "id"
     * @param array<string, string>                $button     extra button attributes, e.g. ['class' => 'btn btn-primary']
     */
    public static function dialog(array $attributes = [], string $buttonLabel = 'Scan document', array $button = []): string
    {
        $assets = rtrim((string) ($attributes['assets'] ?? '/vendor/scanbridge'), '/');
        $id = (string) ($attributes['id'] ?? 'scanbridge');
        $attributes['id'] = $id;
        $dialogId = $id . '-dialog';

        $buttonAttrs = '';
        foreach ($button + ['class' => 'scanbridge-open'] as $name => $value) {
            if (preg_match('/^[a-z][a-z0-9-]*$/', (string) $name) !== 1 || in_array(strtolower((string) $name), ['type', 'data-scanbridge-open'], true) || str_starts_with(strtolower((string) $name), 'on')) {
                continue;
            }
            $buttonAttrs .= ' ' . $name . '="' . self::e((string) $value) . '"';
        }

        $config = json_encode(['dialog' => $dialogId, 'scanner' => $id, 'src' => $assets . '/scanbridge-ui.js'], JSON_HEX_TAG | JSON_HEX_AMP | JSON_HEX_APOS | JSON_HEX_QUOT | JSON_UNESCAPED_SLASHES | JSON_THROW_ON_ERROR);

        return '<button type="button" data-scanbridge-open="' . self::e($dialogId) . '"' . $buttonAttrs . '>' . self::e($buttonLabel) . "</button>\n"
            . '<dialog id="' . self::e($dialogId) . '" aria-label="' . self::e($buttonLabel) . '" style="width:min(1180px,96vw);max-height:94vh;padding:0;border:0;border-radius:12px;background:transparent">' . "\n"
            . self::tag($attributes) . "\n"
            // A plain button, not <form method="dialog">: the dialog may sit inside the page's own
            // form, where a nested form is dropped by the parser and the button would submit it.
            . '<div style="display:flex;justify-content:flex-end;padding:8px 0 0"><button type="button" data-scanbridge-close style="font:inherit;padding:6px 14px;border-radius:8px;border:1px solid #ccd;background:#fff;cursor:pointer">Close</button></div>' . "\n"
            . "</dialog>\n"
            . '<script type="module">' . self::dialogScript($config) . '</script>';
    }

    private static function dialogScript(string $config): string
    {
        return 'const c=' . $config . ';'
            . 'const d=document.getElementById(c.dialog);const s=document.getElementById(c.scanner);'
            . 'document.querySelectorAll(\'[data-scanbridge-open="\'+c.dialog+\'"]\').forEach(b=>b.addEventListener("click",async()=>{'
            . 'b.disabled=true;try{await import(c.src);d.showModal();}'
            . 'catch(e){console.error(e);alert("The scanner could not be loaded. Check the ScanBridge assets URL.");}'
            . 'finally{b.disabled=false;}}));'
            . 'd.querySelector("[data-scanbridge-close]").addEventListener("click",()=>d.close());'
            . 'const done=()=>{d.close();s.reset?.();};'
            . 's.addEventListener("scanbridge:uploaded",done);s.addEventListener("scanbridge:attached",done);';
    }

    /** @param array<string, string|int|bool|null> $attributes */
    private static function tag(array $attributes): string
    {
        unset($attributes['assets']);
        $id = (string) ($attributes['id'] ?? 'scanbridge');
        $attrs = ' id="' . self::e($id) . '"';
        foreach ($attributes as $name => $value) {
            if (!in_array($name, self::ATTRIBUTES, true) || $value === null || $value === false) {
                continue;
            }
            $attrs .= ' ' . $name . ($value === true ? '' : '="' . self::e((string) $value) . '"');
        }

        return '<scanbridge-scanner' . $attrs . '></scanbridge-scanner>';
    }

    private static function e(string $value): string
    {
        return htmlspecialchars($value, ENT_QUOTES | ENT_SUBSTITUTE | ENT_HTML5, 'UTF-8');
    }
}
