<?php

/**
 * "Upload" button that opens ScanBridge in a dialog, for an existing Core PHP form.
 *
 *   Mode A: the scanned document goes into the form's own <input type="file">
 *           (target-input) and is submitted with the rest of the form to save.php.
 *   Mode B: the scanned document is uploaded straight away to scan-upload.php
 *           (upload-url); the form only keeps the returned file name.
 *
 * Copy js/src/*.js to a public folder and point $assets at it.
 * Every user's computer needs NAPS2 and the ScanBridge agent (see README).
 */

declare(strict_types=1);

require __DIR__ . '/../../../vendor/autoload.php';

use ScanBridge\Html\Widget;
use ScanBridge\Http\Csrf;

$assets = '/assets/scanbridge';
$csrf = Csrf::token();
?>
<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Upload with a scanner</title>
  <style>
    body { font: 15px/1.5 system-ui, sans-serif; max-width: 760px; margin: 40px auto; padding: 0 16px; }
    fieldset { border: 1px solid #d6d9de; border-radius: 10px; padding: 16px 18px; margin: 0 0 24px; }
    label { display: block; margin: 10px 0 4px; font-weight: 600; }
    .row { display: flex; gap: 8px; align-items: center; flex-wrap: wrap; }
    button, input[type=submit] { font: inherit; padding: 7px 14px; border-radius: 8px; border: 1px solid #b9bfc8; background: #fff; cursor: pointer; }
    button.primary, input.primary { background: #2457d6; border-color: #2457d6; color: #fff; }
    #chosen, #uploaded { color: #3b6; }
  </style>
</head>
<body>
<h1>Upload with a scanner</h1>

<!-- Mode A: fill the form's file input, submit the form as usual -->
<form action="save.php" method="post" enctype="multipart/form-data">
  <fieldset>
    <legend>A. Scan into the form</legend>
    <input type="hidden" name="_token" value="<?= htmlspecialchars($csrf) ?>">
    <label for="title">Title</label>
    <input id="title" name="title" required>
    <label for="attachment">Document</label>
    <div class="row">
      <input id="attachment" type="file" name="attachment" accept=".pdf,image/*" required>
      <?= Widget::dialog([
          'id' => 'scan-a',
          'assets' => $assets,
          'target-input' => '#attachment',  // put the PDF into this input
          'attach-label' => 'Use this document',
          'format' => 'pdf',
          'dpi' => 300,
      ], 'Scan instead…') ?>
    </div>
    <p id="chosen"></p>
    <input class="primary" type="submit" value="Save">
  </fieldset>
</form>

<!-- Mode B: upload right away, keep the server's file name in the form -->
<form action="save.php" method="post">
  <fieldset>
    <legend>B. Upload immediately</legend>
    <input type="hidden" name="_token" value="<?= htmlspecialchars($csrf) ?>">
    <input type="hidden" name="scanned_file" id="scanned_file">
    <div class="row">
      <?= Widget::dialog([
          'id' => 'scan-b',
          'assets' => $assets,
          'upload-url' => 'scan-upload.php',
          'csrf-token' => $csrf,
          'format' => 'pdf',
          // 'ocr' => 'eng',  // searchable PDF; needs: NAPS2.Console --install ocr-eng
      ], 'Upload', ['class' => 'primary']) ?>
      <span id="uploaded"></span>
    </div>
  </fieldset>
</form>

<script>
  // Mode A: the input fires "change" like a manual choice.
  document.getElementById('attachment').addEventListener('change', (e) => {
    const f = e.target.files[0];
    document.getElementById('chosen').textContent = f ? `Ready to save: ${f.name} (${Math.round(f.size / 1024)} KB)` : '';
  });
  // Mode B: the upload response from scan-upload.php.
  document.getElementById('scan-b').addEventListener('scanbridge:uploaded', (e) => {
    const file = e.detail.response.files[0];
    document.getElementById('scanned_file').value = file.name;
    document.getElementById('uploaded').textContent = `Uploaded ${file.name}`;
  });
</script>
</body>
</html>
