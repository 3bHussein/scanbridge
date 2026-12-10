# JavaScript SDK and UI

Two ES modules with no dependencies: `scanbridge.js` (the client) and `scanbridge-ui.js` (the web component).
They work in current Chrome, Edge, Firefox and Safari.

## Drop-in UI

```html
<script type="module" src="/vendor/scanbridge/scanbridge-ui.js"></script>
<scanbridge-scanner upload-url="/upload.php" csrf-token="…" format="pdf" dpi="300" ocr="eng"></scanbridge-scanner>
```

| Attribute | Default | |
|---|---|---|
| `agent-url` | `http://127.0.0.1:17821` | Agent address. |
| `upload-url` | none | Upload target; without it, only *Download* is offered. |
| `upload-field` | `document` | Multipart field name. |
| `target-input` | none | CSS selector of an `<input type="file">` in your form. Adds an *Attach to form* button that puts the document into that input instead of uploading it. |
| `attach-label` | `Attach to form` | Text of that button. |
| `csrf-token` | none | Sent as `X-CSRF-Token`. |
| `format` | `pdf` | `pdf`, `jpg`, `png`, `tiff`. |
| `dpi`, `source`, `bit-depth` | `300`, `glass`, `color` | Initial settings. |
| `ocr` | off | Language codes such as `eng`, which turn OCR on. |
| `filename` | `scan-$(YYYY)$(MM)$(DD)-$(hh)$(mm)$(ss)` | Output name. |
| `max-pages` | unlimited | Maximum pages in the session. |
| `theme` | `auto` | `light`, `dark`, `auto`. |
| `simple` | off | Guided layout for non-technical users: numbered steps, plain labels ("On the glass", "In the feeder"), resolution/page size/deskew under *More settings*, no output options and no *Download*. Always one PDF (OCR only if `ocr` is set). |
| `save-label` | none | Text of a main button that passes the document to `element.saveHandler` (see below). |
| `offline-help` | none | Your own instructions when the agent is not running (e.g. "Call IT on ext. 1234"), instead of the install steps. |
| `download-url` | latest release | Where the install steps link for the agent, for example your own intranet copy. Without it, Windows users get the latest installer directly and others the releases page. Opening the downloaded file installs the agent ([details](installation-windows.md#2-scanbridge-agent-each-users-computer)). |

### Saving with your own code

Set `save-label` and assign `saveHandler` to upload the document your own way (your existing
endpoint, extra form fields, thumbnails…). The component builds the PDF, shows progress while your
function runs, shows a thrown error as a toast, and emits `scanbridge:saved` (`detail.files`, `detail.result`).

```js
scanner.setAttribute('save-label', 'Save to patient file');
scanner.saveHandler = async (files, { signal, onProgress }) => {
  const form = new FormData();
  form.append('file', files[0]);
  const res = await fetch('/documents', { method: 'POST', body: form, signal });
  if (!res.ok) throw new Error('The server refused the document.');
  return res.json();
};
scanner.addEventListener('scanbridge:saved', () => scanner.reset());
```

`scanner.pageCount` tells you whether there are unsaved pages (for example before closing a dialog).

The UI covers:
- **Connection:** agent detection, pairing and disconnect.
- **Settings:** device list (filled as each driver answers), source, DPI, page size, colour, deskew, format, OCR, PDF/A, title and author. Settings are remembered in `localStorage`.
- **Scanning:** live progress and cancel.
- **Pages:** thumbnails, a full-size preview, rotate, delete, reorder (drag or buttons) and append scans. Drag-and-drop or *Import* adds PDFs and images; for an encrypted PDF the UI asks for the password.
- **Page editor** (pencil button): crop with handles, straighten with a grid (manual deskew, ±45° in 0.1° steps), rotate, flip, brightness, contrast, gamma, grayscale, black & white with threshold, and *Undo saved edits*.
- **Output:** one PDF with every page (or one file per page for image formats). You can download it, upload it to `upload-url`, or attach it to a form field (`target-input`).

To open the scanner from your own *Upload* button in a dialog, see [embedding.md](embedding.md).

Element methods: `getFiles()` (the document as `File[]`), `attach()`, `upload()` (resolves with your JSON response), `reset()` (removes all pages).
Only one of Download, `attach()` and `upload()` runs at a time: a second call while one is running (a double-click) returns the same promise. Uploading a document that was already uploaded unchanged asks the user first.

Events (bubbling, `composed`): `scanbridge:attached` (`detail.files`, `detail.input`), `scanbridge:ready`, `scanbridge:paired`, `scanbridge:scanned`, `scanbridge:edited` (`detail.page`, `detail.edits`), `scanbridge:exported`,
`scanbridge:uploaded` (`detail.response`), `scanbridge:error` (`detail.code`, `detail.message`).

## Frameworks

`<scanbridge-scanner>` is a standard custom element. Register it once, in the browser, with
`import '@scanbridge/client/ui'` (or a `<script type="module">` tag), then use the tag like any HTML element.
Working, tested examples:

| Stack | Example | Notes |
|---|---|---|
| React | [examples/react](../examples/react) | [`ScanBridgeScanner.tsx`](../examples/react/src/ScanBridgeScanner.tsx) is a typed wrapper: attributes become props, events become `onUploaded`, `onSaved`, `onError`, and `onSave` sets `saveHandler`. |
| Next.js | [examples/nextjs](../examples/nextjs) | The same wrapper as a client component. It imports the element inside `useEffect` because custom elements cannot render on the server. Upload route: `app/api/upload/route.ts`. |
| Vue 3 | [examples/vue](../examples/vue) | Set `compilerOptions.isCustomElement` for the tag; listen with `@scanbridge:saved`; set `saveHandler` on the template ref. |
| Vanilla JS | [examples/vanilla](../examples/vanilla) | No npm or build: imports the element from the CDN. A normal form, the scanner in a `<dialog>`, `target-input` fills the form's file input. |
| Express | [examples/express](../examples/express) | Upload route with multer. Also the API for the React, Vue and vanilla examples. |

Upload contract for any backend: `POST` to `upload-url` as `multipart/form-data`, the file in the field `document`
(`document[0]`, `document[1]`, … for several files; rename it with `upload-field`), with `Accept: application/json`. With `csrf-token`, the token is
sent as the `_token` field and the `X-CSRF-Token` header. Reply `2xx` with JSON on success; on failure reply with
`{ "error": { "message": "…" } }` and the scanner shows that message. Check the file's content server-side and
store it under a name you generate.

## Client

```js
import { ScanBridgeClient, uploadFiles } from '/vendor/scanbridge/scanbridge.js';

const client = new ScanBridgeClient();            // { agentUrl, storage, clientName, token }
const status = await client.status();             // never throws: { reachable, paired, version, platform, naps2: { found, version } }
if (!client.isPaired()) {
  const { pairingId } = await client.requestPairing();
  await client.confirmPairing(pairingId, prompt('Code shown by the ScanBridge agent'));
}

const devices = await client.devices('wia');
const result = await client.scan({ device: devices[0].name, dpi: 300, format: 'pdf', ocr: 'eng' }, {
  onProgress: (e) => console.log(e.type, e.message, e.current, e.total),
  signal: abortController.signal,                  // aborting cancels the job on the agent
});
const file = await result.files[0].file();        // File, or .blob(), or .download()
await uploadFiles('/upload.php', [file], { csrfToken, onProgress: (p) => console.log(p) });
```

`client.run({ files, options })` imports, merges or converts browser `File`s with NAPS2.

### Sessions (page editing)

```js
const session = await client.createSession();
await session.scan({ dpi: 200 });                  // appends pages
await session.import(file, { password, slice: '[0:3]' });   // NAPS2 slice notation, 0-based: [0], [:2], [2:], [-1]
await session.rotate(session.pages[0].id, 90);
await session.move(2, 0);
await session.remove(session.pages[1].id);
await session.editPage(session.pages[0].id, { angle: -1.5, brightness: 10, crop: { x: 0.05, y: 0.05, width: 0.9, height: 0.9 } });
await session.revertPage(session.pages[0].id);          // undo all edits of a page
const thumb = await session.pageUrl(session.pages[0].id);   // object URL
const result = await session.export({ format: 'pdf', ocr: 'eng', pdf: { title: 'Contract' } });
await session.close();
```

### Errors

Methods throw `ScanBridgeError` with `code`, `status` and `errors` (validation details). Common codes:
`AGENT_UNREACHABLE`, `UNAUTHORIZED` (not paired, or the token was revoked), `PAIRING_FAILED`, `PAIRING_EXPIRED`,
`INVALID_OPTIONS`, `POLICY_VIOLATION`, `DEVICE_NOT_FOUND`, `SOURCE_UNSUPPORTED`, `NO_PAGES`, `CANCELLED`, `TIMEOUT`, `RATE_LIMITED`. Revoking a token raises an `unpaired` event on the client.

Progress event types: `job.queued`, `job.started`, `scan.start`, `scan.page`, `scan.done`, `import.file`,
`export.page`, `export.rotate`, `export.saved`, `job.completed`, `job.failed`, `job.cancelled`.
