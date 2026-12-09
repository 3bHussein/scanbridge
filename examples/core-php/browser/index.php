<?php

/**
 * Minimal browser scanning page for a Core PHP app.
 * Copy js/src to a public folder (here: /assets/scanbridge) and point 'assets' at it.
 * A complete, styled version lives in demo/.
 */

declare(strict_types=1);

require __DIR__ . '/../../../vendor/autoload.php';

use ScanBridge\Html\Widget;
use ScanBridge\Http\Csrf;
?>
<!DOCTYPE html>
<html lang="en">
<head><meta charset="utf-8"><title>Scan</title></head>
<body>
<?= Widget::render([
    'assets' => '/assets/scanbridge',
    'upload-url' => 'upload.php',
    'csrf-token' => Csrf::token(),
    'format' => 'pdf',
    'ocr' => 'eng',
]) ?>
<script type="module">
  document.getElementById('scanbridge').addEventListener('scanbridge:uploaded', (e) => {
    alert('Saved: ' + e.detail.response.files.map((f) => f.name).join(', '));
  });
</script>
</body>
</html>
