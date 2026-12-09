<?php

declare(strict_types=1);

require __DIR__ . '/bootstrap.php';

use ScanBridge\Html\Widget;
use ScanBridge\Http\Csrf;

$token = Csrf::token();
$files = is_dir(DEMO_STORAGE) ? array_values(array_filter(scandir(DEMO_STORAGE, SCANDIR_SORT_DESCENDING) ?: [], static fn ($f) => $f[0] !== '.')) : [];
$e = static fn (string $s): string => htmlspecialchars($s, ENT_QUOTES, 'UTF-8');
?>
<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>ScanBridge demo</title>
<style>
  body { margin: 0; font-family: system-ui, -apple-system, "Segoe UI", Roboto, sans-serif; background: #eef0f3; color: #1b1f24; }
  .wrap { max-width: 1200px; margin: 0 auto; padding: 28px 20px 60px; }
  h1 { font-size: 22px; margin: 0 0 4px; }
  p.lead { margin: 0 0 20px; color: #5d6672; }
  scanbridge-scanner { height: 640px; }
  scanbridge-scanner::part(app) { height: 100%; }
  section { margin-top: 28px; background: #fff; border: 1px solid #e2e5ea; border-radius: 10px; padding: 16px 20px; }
  section h2 { font-size: 15px; margin: 0 0 10px; }
  ul { margin: 0; padding-left: 18px; }
  li { margin: 4px 0; }
  code { background: #f3f4f6; padding: 1px 5px; border-radius: 4px; }
  #log { font: 12px ui-monospace, monospace; color: #5d6672; white-space: pre-wrap; max-height: 160px; overflow: auto; margin: 0; }
</style>
</head>
<body>
<div class="wrap">
  <h1>ScanBridge demo</h1>
  <p class="lead">Scan with any NAPS2-supported scanner from the browser, edit pages, then save the result to this PHP app.</p>

  <?= Widget::render(['assets' => '../js/src', 'upload-url' => 'upload.php', 'csrf-token' => $token, 'format' => 'pdf']) ?>

  <section>
    <h2>Documents saved by this app</h2>
    <ul id="files">
      <?php foreach (array_slice($files, 0, 20) as $f): ?>
        <li><a href="file.php?name=<?= $e(rawurlencode($f)) ?>"><?= $e($f) ?></a></li>
      <?php endforeach; ?>
      <?php if ($files === []): ?><li id="none">Nothing yet. Scan something and click “Save to application”.</li><?php endif; ?>
    </ul>
  </section>

  <section>
    <h2>Events</h2>
    <pre id="log"></pre>
  </section>
</div>
<script type="module">
  const scanner = document.getElementById('scanbridge');
  const log = (name, detail) => {
    const el = document.getElementById('log');
    el.textContent = `${new Date().toLocaleTimeString()}  ${name}  ${JSON.stringify(detail)}\n` + el.textContent;
  };
  for (const name of ['ready', 'paired', 'scanned', 'exported', 'uploaded', 'error']) {
    scanner.addEventListener(`scanbridge:${name}`, (e) => log(name, e.detail));
  }
  scanner.addEventListener('scanbridge:uploaded', (e) => {
    document.getElementById('none')?.remove();
    for (const f of e.detail.response.files) {
      const li = document.createElement('li');
      const a = document.createElement('a');
      a.href = 'file.php?name=' + encodeURIComponent(f.name);
      a.textContent = f.name;
      li.append(a);
      document.getElementById('files').prepend(li);
    }
  });
</script>
</body>
</html>
