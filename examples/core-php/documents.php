<?php

/**
 * Document processing without a scanner: merge, convert, slice, split, OCR, PDF/A, encryption.
 *
 *   php examples/core-php/documents.php a.pdf b.jpg
 */

declare(strict_types=1);

require __DIR__ . '/../../vendor/autoload.php';

use ScanBridge\Options\ScanOptions;
use ScanBridge\Scanner;

$files = array_slice($argv, 1);
if ($files === []) {
    exit("Usage: php documents.php <file> [file...]\n");
}
$out = __DIR__ . '/output';
$scanner = Scanner::connect(['transport' => 'local']);

// 1. Merge everything into one PDF with metadata.
$scanner->merge($files, ['pdf' => ['title' => 'Merged', 'author' => 'ScanBridge']])
    ->save("{$out}/merged-\$(YYYY)\$(MM)\$(DD).pdf", overwrite: true);

// 2. First page of the first file as a PNG (slice notation).
$scanner->convert($files[0] . '[0]', 'png')->save("{$out}/first-page.png", overwrite: true);

// 3. Last page, rotated, as a smaller JPEG.
$scanner->convert($files[0] . '[-1]', 'jpg', ['rotate' => 90, 'jpegQuality' => 60])->save("{$out}/last-page.jpg", overwrite: true);

// 4. One PDF per page.
$scanner->split($files[0], true)->save("{$out}/page-\$(nn).pdf", overwrite: true);

// 5. Searchable PDF/A-2b with encryption (OCR needs: NAPS2.Console --install ocr-eng).
$options = ScanOptions::make()
    ->pdf()
    ->ocr('eng')
    ->pdfA('A2-b')
    ->encrypt(['ownerPassword' => 'change-me', 'allowDocumentModification' => false]);
try {
    $scanner->import($files, $options)->save("{$out}/archive.pdf", overwrite: true);
} catch (\ScanBridge\Exception\Naps2Exception $e) {
    if ($e->errorCode() !== 'OCR_LANGUAGE_MISSING') {
        throw $e;
    }
    echo "Skipping OCR example: {$e->getMessage()}\n";
}

// 6. Multi-page TIFF with fax compression, pages reversed.
$scanner->merge($files, ['format' => 'tiff', 'tiffComp' => 'ccitt4', 'reverse' => true, 'bitDepth' => 'bw'])
    ->save("{$out}/fax.tiff", overwrite: true);

echo "Done. See {$out}\n";
