// ScanBridge with plain ES modules: no framework, no npm, no build step.
// Registers <scanbridge-scanner>. Pin the version you tested with (or self-host the js/src folder).
import 'https://cdn.jsdelivr.net/gh/tahir242/scanbridge@v1.2.0/js/src/scanbridge-ui.js';

const form = document.querySelector('#claim');
const fileInput = document.querySelector('#receipt');
const dialog = document.querySelector('#scan-dialog');
const scanner = dialog.querySelector('scanbridge-scanner');
const result = document.querySelector('#result');

const showFileName = () => {
  const file = fileInput.files[0];
  document.querySelector('#receipt-name').textContent = file ? `${file.name} (${Math.round(file.size / 1024)} KB)` : '';
};

// Open and close the scanner.
document.querySelector('#open-scanner').addEventListener('click', () => dialog.showModal());
dialog.querySelector('.close').addEventListener('click', () => dialog.close());

// "Use this scan" put the PDF into #receipt: close the dialog and show it like a picked file.
scanner.addEventListener('scanbridge:attached', () => {
  dialog.close();
  showFileName();
});
fileInput.addEventListener('change', showFileName);

// Submit with fetch so the page can show the server's answer. The scanned PDF is just a
// file in the form, so FormData includes it like any other upload.
form.addEventListener('submit', async (event) => {
  event.preventDefault();
  result.textContent = 'Sending…';
  try {
    const response = await fetch(form.action, { method: 'POST', body: new FormData(form), headers: { Accept: 'application/json' } });
    const data = await response.json();
    if (!response.ok) throw new Error(data?.error?.message ?? `Upload failed (${response.status})`);
    result.textContent = `Claim submitted. Stored as ${data.files.map((f) => f.name).join(', ')}.`;
    form.reset();
    showFileName();
    scanner.reset();
  } catch (error) {
    result.textContent = error.message;
  }
});
