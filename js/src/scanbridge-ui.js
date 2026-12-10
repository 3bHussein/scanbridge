/**
 * <scanbridge-scanner> — drop-in scanning UI built on the ScanBridge browser SDK.
 *
 * <script type="module" src="/vendor/scanbridge/scanbridge-ui.js"></script>
 * <scanbridge-scanner upload-url="/upload.php" csrf-token="..."></scanbridge-scanner>
 *
 * Attributes: agent-url, upload-url, csrf-token, upload-field, target-input, attach-label,
 * format, dpi, source, bit-depth, driver, ocr, filename, theme (auto|light|dark), max-pages,
 * simple, save-label, offline-help, download-url.
 *
 * target-input="#selector" puts the finished document into that <input type=file> of your
 * form (no separate upload); the form then submits it like a file the user picked.
 *
 * simple: a guided layout for non-technical users. Output options (format, OCR, PDF/A, title,
 * file name) and Download are hidden; the document is always one PDF (OCR only when the ocr
 * attribute is set); resolution, page size and deskew sit under "More settings".
 *
 * save-label + element.saveHandler = async (files, { signal, onProgress }) => any adds a main
 * button that builds the document and hands the File objects to your code (to upload them
 * your own way, for example). The button shows progress, shows a thrown error as a toast,
 * and emits scanbridge:saved with { files, result }.
 *
 * offline-help: text shown under "Scanner agent not detected" (e.g. "Call IT on ext. 1234").
 *
 * download-url: where the "agent not detected" screen links for the agent installer (default: the
 * latest GitHub release; the Windows installer is linked directly).
 *
 * Events (bubbling, composed): scanbridge:ready, scanbridge:paired, scanbridge:scanned,
 * scanbridge:edited, scanbridge:exported, scanbridge:uploaded, scanbridge:attached, scanbridge:saved,
 * scanbridge:error.
 * Methods: getFiles() → File[], attach(), upload(), save(), reset().
 */
import { ScanBridgeClient, ScanBridgeError, uploadFiles, DEFAULT_AGENT_URL } from './scanbridge.js';

const ICONS = {
  scan: '<path d="M4 7V5a1 1 0 0 1 1-1h2M17 4h2a1 1 0 0 1 1 1v2M20 17v2a1 1 0 0 1-1 1h-2M7 20H5a1 1 0 0 1-1-1v-2M4 12h16"/>',
  import: '<path d="M12 3v12m0 0-4-4m4 4 4-4M5 21h14"/>',
  download: '<path d="M12 4v11m0 0-4-4m4 4 4-4M5 20h14"/>',
  upload: '<path d="M12 20V9m0 0-4 4m4-4 4 4M5 4h14"/>',
  rotl: '<path d="M4 4v5h5"/><path d="M4.6 9A8 8 0 1 1 6 17.5"/>',
  rotr: '<path d="M20 4v5h-5"/><path d="M19.4 9A8 8 0 1 0 18 17.5"/>',
  trash: '<path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3"/>',
  refresh: '<path d="M20 11a8 8 0 1 0-2.3 5.7M20 5v6h-6"/>',
  left: '<path d="m15 6-6 6 6 6"/>',
  right: '<path d="m9 6 6 6-6 6"/>',
  close: '<path d="M6 6l12 12M18 6 6 18"/>',
  edit: '<path d="M4 20h4L19 9a2.8 2.8 0 0 0-4-4L4 16v4Z"/><path d="m13.5 6.5 4 4"/>',
  crop: '<path d="M6 2v14a2 2 0 0 0 2 2h14"/><path d="M18 22V8a2 2 0 0 0-2-2H2"/>',
  flipH: '<path d="M12 3v18"/><path d="M8 7 3 12l5 5V7ZM16 7l5 5-5 5V7Z"/>',
  flipV: '<path d="M3 12h18"/><path d="M7 8l5-5 5 5H7ZM7 16l5 5 5-5H7Z"/>',
  undo: '<path d="M9 14 4 9l5-5"/><path d="M4 9h11a5 5 0 0 1 0 10h-3"/>',
  plug: '<path d="M9 7V3M15 7V3M7 7h10v4a5 5 0 0 1-10 0V7ZM12 16v5"/>',
};
const icon = (name) =>
  `<svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${ICONS[name]}</svg>`;
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

const STYLE = `
:host{--sb-bg:#fff;--sb-panel:#f6f7f9;--sb-border:#e2e5ea;--sb-text:#1b1f24;--sb-muted:#5d6672;--sb-accent:#2457d6;--sb-accent-text:#fff;--sb-danger:#c62f2f;--sb-ok:#1f8a4c;--sb-warn:#b26b00;--sb-radius:10px;--sb-font:system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;
  display:block;font-family:var(--sb-font);color:var(--sb-text);font-size:14px;line-height:1.45;container-type:inline-size}
:host([theme=dark]){--sb-bg:#16191e;--sb-panel:#1e2228;--sb-border:#2e343c;--sb-text:#e8ebef;--sb-muted:#9aa3ae;--sb-accent:#5b8cff;--sb-accent-text:#0b1020}
@media (prefers-color-scheme:dark){:host([theme=auto]){--sb-bg:#16191e;--sb-panel:#1e2228;--sb-border:#2e343c;--sb-text:#e8ebef;--sb-muted:#9aa3ae;--sb-accent:#5b8cff;--sb-accent-text:#0b1020}}
*{box-sizing:border-box}
svg{width:18px;height:18px;flex:none}
.app{background:var(--sb-bg);border:1px solid var(--sb-border);border-radius:var(--sb-radius);overflow:hidden;display:flex;flex-direction:column;min-height:520px;height:100%}
header{display:flex;align-items:center;gap:12px;padding:10px 16px;border-bottom:1px solid var(--sb-border)}
header .title{font-weight:600}
.pill{display:inline-flex;align-items:center;gap:6px;padding:3px 10px;border-radius:999px;font-size:12px;background:var(--sb-panel);color:var(--sb-muted)}
.pill i{width:8px;height:8px;border-radius:50%;background:var(--sb-muted)}
.pill.ok i{background:var(--sb-ok)}.pill.warn i{background:var(--sb-warn)}.pill.err i{background:var(--sb-danger)}
header .spacer{flex:1}
button{font:inherit;color:inherit;cursor:pointer;border:1px solid var(--sb-border);background:var(--sb-bg);border-radius:8px;padding:7px 12px;display:inline-flex;align-items:center;justify-content:center;gap:6px}
button:hover:not(:disabled){border-color:var(--sb-muted)}
button:disabled{opacity:.5;cursor:not-allowed}
button.primary{background:var(--sb-accent);border-color:var(--sb-accent);color:var(--sb-accent-text);font-weight:600}
button.primary:hover:not(:disabled){filter:brightness(1.07)}
button.ghost{border-color:transparent;background:transparent;padding:6px}
button.ghost:hover:not(:disabled){background:var(--sb-panel);border-color:transparent}
button.danger{color:var(--sb-danger)}
:focus-visible{outline:2px solid var(--sb-accent);outline-offset:2px}
.body{display:grid;grid-template-columns:270px 1fr;flex:1;min-height:0}
@container (max-width:720px){.body{grid-template-columns:1fr}aside{border-right:0!important;border-bottom:1px solid var(--sb-border)}}
aside{background:var(--sb-panel);border-right:1px solid var(--sb-border);padding:14px;display:flex;flex-direction:column;gap:12px;overflow:auto}
label.field{display:flex;flex-direction:column;gap:4px;font-size:12px;color:var(--sb-muted);font-weight:500}
select,input[type=text],input[type=password]{font:inherit;color:var(--sb-text);background:var(--sb-bg);border:1px solid var(--sb-border);border-radius:8px;padding:7px 9px;width:100%}
.row{display:flex;gap:6px;align-items:center}
.seg{display:grid;grid-auto-flow:column;grid-auto-columns:1fr;border:1px solid var(--sb-border);border-radius:8px;overflow:hidden;background:var(--sb-bg)}
.seg button{border:0;border-radius:0;padding:6px 4px;font-size:12.5px}
.seg button[aria-pressed=true]{background:var(--sb-accent);color:var(--sb-accent-text)}
.seg button+button{border-left:1px solid var(--sb-border)}
.check{display:flex;gap:8px;align-items:center;font-size:13px;cursor:pointer}
details{border-top:1px solid var(--sb-border);padding-top:10px}
summary{cursor:pointer;font-weight:600;font-size:13px;margin-bottom:8px}
details .stack{display:flex;flex-direction:column;gap:10px}
.big{padding:10px 12px;font-size:15px}
main{display:flex;flex-direction:column;min-width:0;position:relative}
.toolbar{display:flex;align-items:center;gap:8px;padding:10px 14px;border-bottom:1px solid var(--sb-border);font-size:13px;color:var(--sb-muted)}
.pages{flex:1;overflow:auto;padding:16px;display:grid;grid-template-columns:repeat(auto-fill,minmax(176px,1fr));gap:14px;align-content:start}
.pages.drag-over{outline:2px dashed var(--sb-accent);outline-offset:-8px;background:color-mix(in srgb,var(--sb-accent) 6%,transparent)}
.empty{grid-column:1/-1;display:flex;flex-direction:column;align-items:center;justify-content:center;text-align:center;gap:8px;color:var(--sb-muted);border:2px dashed var(--sb-border);border-radius:var(--sb-radius);padding:48px 16px;min-height:260px}
.empty svg{width:36px;height:36px}
.card{background:var(--sb-panel);border:1px solid var(--sb-border);border-radius:8px;padding:8px;display:flex;flex-direction:column;gap:6px;cursor:grab;transition:transform .12s}
.card.dragging{opacity:.4}.card.drop-before{box-shadow:-3px 0 0 var(--sb-accent)}
.thumb{position:relative;aspect-ratio:3/4;display:flex;align-items:center;justify-content:center;background:var(--sb-bg);border-radius:4px;overflow:hidden;cursor:zoom-in;border:0;padding:0;width:100%}
.thumb img{max-width:100%;max-height:100%;transition:transform .2s;box-shadow:0 1px 3px rgba(0,0,0,.15)}
.thumb img.r90,.thumb img.r270{max-width:133%;max-height:75%}
.card .meta{display:flex;align-items:center;justify-content:space-between;font-size:12px;color:var(--sb-muted);gap:4px}.card .num{font-weight:600;min-width:1.5em}
.card .tools{display:flex;gap:0}
.badge{position:absolute;top:4px;right:4px;font-size:10.5px;font-weight:600;padding:1px 6px;border-radius:999px;background:var(--sb-accent);color:var(--sb-accent-text)}
.card .tools button{padding:4px}
.card .tools svg{width:16px;height:16px}
footer{display:flex;gap:8px;justify-content:flex-end;align-items:center;padding:12px 14px;border-top:1px solid var(--sb-border)}
footer .note{margin-right:auto;font-size:12.5px;color:var(--sb-muted)}
.progress{position:absolute;inset:0 0 auto 0;z-index:3;background:var(--sb-bg);border-bottom:1px solid var(--sb-border);padding:10px 14px;display:flex;align-items:center;gap:12px}
.progress .bar{flex:1;height:6px;border-radius:3px;background:var(--sb-panel);overflow:hidden}
.progress .bar i{display:block;height:100%;width:30%;background:var(--sb-accent);border-radius:3px;transition:width .3s}
.progress .bar.indeterminate i{animation:sb-ind 1.2s ease-in-out infinite}
@keyframes sb-ind{0%{margin-left:-30%}100%{margin-left:100%}}
.progress .msg{font-size:13px;min-width:0;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;max-width:45%}
.center{flex:1;display:flex;flex-direction:column;align-items:center;justify-content:center;text-align:center;gap:14px;padding:40px 24px}
.center h2{margin:0;font-size:18px}
.center p{margin:0;color:var(--sb-muted);max-width:460px}
.center ol{text-align:left;color:var(--sb-muted);margin:0;padding-left:20px;max-width:460px}
.center a{color:var(--sb-accent)}
.code{font-size:26px;letter-spacing:.35em;text-align:center;width:220px!important;font-variant-numeric:tabular-nums}
.toast{position:absolute;left:50%;bottom:72px;transform:translateX(-50%);background:var(--sb-text);color:var(--sb-bg);padding:10px 14px;border-radius:8px;font-size:13px;max-width:min(90%,560px);display:flex;gap:10px;align-items:center;z-index:5;box-shadow:0 6px 24px rgba(0,0,0,.2)}
.toast.err{background:var(--sb-danger);color:#fff}
.toast button{color:inherit;border-color:transparent;background:transparent;padding:2px}
.modal{position:fixed;inset:0;background:rgba(10,12,16,.82);z-index:1000;display:flex;align-items:center;justify-content:center;padding:56px 64px}
.modal img{max-width:100%;max-height:100%;transition:transform .2s;background:#fff;box-shadow:0 8px 40px rgba(0,0,0,.5)}
.modal .bar{position:absolute;top:10px;left:0;right:0;display:flex;justify-content:center;gap:6px;color:#fff}
.modal .bar button{color:#fff;background:rgba(255,255,255,.12);border-color:transparent}
.modal .nav{position:absolute;top:50%;transform:translateY(-50%);color:#fff;background:rgba(255,255,255,.12);border-color:transparent;padding:10px}
.modal .prev{left:12px}.modal .next{right:12px}
.modal .count{position:absolute;bottom:14px;left:0;right:0;text-align:center;color:#ddd;font-size:13px}
.sr{position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0)}
.hint{font-size:12px;color:var(--sb-muted);margin:0}
.steps{list-style:none;margin:6px 0 0;padding:0;display:flex;flex-direction:column;gap:10px;text-align:left}
.steps li{display:flex;gap:10px;align-items:center;color:var(--sb-text)}
.steps b{flex:none;width:24px;height:24px;border-radius:50%;background:var(--sb-accent);color:var(--sb-accent-text);display:inline-flex;align-items:center;justify-content:center;font-size:12px}
:host([simple]) .big{padding:14px 12px;font-size:16px}
:host([simple]) footer button.primary{padding:10px 20px;font-size:15px}
`;

const RELEASES = 'https://github.com/tahir242/scanbridge/releases';
const DPI = [75, 100, 150, 200, 300, 400, 600, 1200];
const SIZES = [['', 'Scanner default'], ['a4', 'A4'], ['letter', 'Letter'], ['legal', 'Legal'], ['a5', 'A5'], ['a3', 'A3'], ['b5', 'B5'], ['b4', 'B4']];
const FORMATS = [['pdf', 'PDF'], ['jpg', 'JPEG'], ['png', 'PNG'], ['tiff', 'TIFF']];
const PDFA = [['', 'Standard PDF'], ['A1-b', 'PDF/A-1b'], ['A2-b', 'PDF/A-2b'], ['A3-b', 'PDF/A-3b'], ['A3-u', 'PDF/A-3u']];

export class ScanBridgeScanner extends HTMLElement {
  static get observedAttributes() {
    return ['agent-url', 'upload-url', 'csrf-token', 'theme'];
  }

  constructor() {
    super();
    this.attachShadow({ mode: 'open' });
    this.state = 'detecting';
    this.devices = [];
    this.caps = null;
    this.session = null;
    this.busy = null; // { message, current, total, abort }
    this.pairing = null;
    this.preview = -1;
    this.exportCache = null;
    this.settings = this._loadSettings();
  }

  connectedCallback() {
    if (!this.hasAttribute('theme')) this.setAttribute('theme', 'auto');
    this.client = new ScanBridgeClient({ agentUrl: this.getAttribute('agent-url') || DEFAULT_AGENT_URL });
    this.client.addEventListener('unpaired', () => this._setState('unpaired'));
    this._onKey = (e) => this._keydown(e);
    document.addEventListener('keydown', this._onKey);
    this.render();
    this.detect();
  }

  disconnectedCallback() {
    document.removeEventListener('keydown', this._onKey);
    clearTimeout(this._retry);
    this.session?.close();
  }

  attributeChangedCallback(name, oldV, newV) {
    if (name === 'agent-url' && this.client && oldV !== newV) {
      this.client = new ScanBridgeClient({ agentUrl: newV || DEFAULT_AGENT_URL });
      this.detect();
    }
  }

  // ------------------------------------------------------------------ state

  _loadSettings() {
    const attr = (n, d) => this.getAttribute(n) ?? d;
    let saved = {};
    try {
      saved = JSON.parse(localStorage.getItem('scanbridge.settings') || '{}');
    } catch {
      /* ignore */
    }
    return {
      device: null,
      source: attr('source', 'glass'),
      bitDepth: attr('bit-depth', 'color'),
      dpi: Number(attr('dpi', 300)),
      pageSize: '',
      deskew: false,
      format: attr('format', 'pdf'),
      ocr: Boolean(this.getAttribute('ocr')),
      ocrLang: this.getAttribute('ocr') || 'eng',
      pdfCompat: '',
      title: '',
      author: '',
      filename: attr('filename', 'scan-$(YYYY)$(MM)$(DD)-$(hh)$(mm)$(ss)'),
      ...saved,
    };
  }

  _saveSettings() {
    const { title, author, ...rest } = this.settings;
    try {
      localStorage.setItem('scanbridge.settings', JSON.stringify(rest));
    } catch {
      /* private mode */
    }
  }

  _setState(state) {
    this.state = state;
    this.render();
  }

  _emit(name, detail) {
    this.dispatchEvent(new CustomEvent(`scanbridge:${name}`, { detail, bubbles: true, composed: true }));
  }

  async detect() {
    clearTimeout(this._retry);
    const status = await this.client.status();
    this.status = status;
    if (!status.reachable) {
      // Chrome/Edge "Local Network Access": a page on a LAN or public address needs the
      // user's permission before it may call the agent on 127.0.0.1.
      this.networkPermission = await this._networkPermission();
      this._setState('offline');
      this._retry = setTimeout(() => this.detect(), 4000);
      return;
    }
    if (!status.paired) {
      this.client.storage.removeItem(this.client.storageKey);
      this._setState(this.pairing ? 'pairing' : 'unpaired');
      return;
    }
    try {
      this.caps = await this.client.capabilities();
      if (!this.session) this.session = await this.client.createSession();
      this._setState('ready');
      this._emit('ready', { status });
      this.loadDevices();
    } catch (e) {
      this._error(e);
    }
  }

  /** 'granted' | 'prompt' | 'denied' | null (browser without the Local Network Access permission). */
  async _networkPermission() {
    if (!navigator.permissions?.query) return null;
    for (const name of ['loopback-network', 'local-network-access', 'local-network']) {
      try {
        return (await navigator.permissions.query({ name })).state;
      } catch {
        /* this browser does not know the name */
      }
    }
    return null;
  }

  async loadDevices() {
    this.devicesLoading = true;
    this.render();
    const found = [];
    const drivers = [this.caps.defaultDriver, ...this.caps.drivers.filter((d) => d !== this.caps.defaultDriver)];
    const key = (d) => `${d.driver}|${d.name}`;
    const saved = this.settings.device;
    // Show devices as each driver answers: network discovery (eSCL) can take a while.
    const update = () => {
      found.sort((a, b) => drivers.indexOf(a.driver) - drivers.indexOf(b.driver));
      this.devices = [...found];
      if (!found.some((d) => key(d) === this.settings.device)) {
        this.settings.device = found.some((d) => key(d) === saved) ? saved : found[0] ? key(found[0]) : null;
      }
      if (!this.busy) this.render();
    };
    await Promise.all(
      drivers.map(async (d) => {
        try {
          found.push(...(await this.client.devices(d)));
          update();
        } catch {
          /* driver unavailable on this computer */
        }
      }),
    );
    this.devicesLoading = false;
    update();
  }

  // ------------------------------------------------------------------ actions

  async startPairing() {
    try {
      this.pairing = await this.client.requestPairing();
      this.pairingError = null;
      this._setState('pairing');
      this.shadowRoot.querySelector('.code')?.focus();
    } catch (e) {
      this._error(e);
    }
  }

  async confirmPairing(code) {
    try {
      await this.client.confirmPairing(this.pairing.pairingId, code.replace(/\D/g, ''));
      this.pairing = null;
      this._emit('paired', {});
      await this.detect();
    } catch (e) {
      this.pairingError = e.code === 'PAIRING_EXPIRED' ? 'The code expired. Request a new one.' : e.message;
      if (e.code === 'PAIRING_EXPIRED') this.pairing = null;
      this.render();
    }
  }

  _scanOptions() {
    const s = this.settings;
    const [driver, ...rest] = (s.device || '').split('|');
    const o = { source: s.source, bitDepth: s.bitDepth, dpi: s.dpi };
    if (driver) Object.assign(o, { driver, device: rest.join('|') });
    if (s.pageSize) o.pageSize = s.pageSize;
    if (s.deskew) o.deskew = true;
    return o;
  }

  /** async (files, { signal, onProgress }) => any; set by the page to enable the save-label button. */
  get saveHandler() {
    return this._saveHandler;
  }

  set saveHandler(fn) {
    this._saveHandler = typeof fn === 'function' ? fn : null;
    if (this.shadowRoot && this.client) this.render();
  }

  /** The simple layout hides the output options, so it never uses remembered ones. */
  get simple() {
    return this.hasAttribute('simple');
  }

  _outputSettings() {
    if (!this.simple) return this.settings;
    const ocr = this.getAttribute('ocr');
    return {
      ...this.settings,
      format: 'pdf',
      ocr: Boolean(ocr),
      ocrLang: ocr || 'eng',
      pdfCompat: '',
      title: '',
      author: '',
      filename: this.getAttribute('filename') || 'scan-$(YYYY)$(MM)$(DD)-$(hh)$(mm)$(ss)',
    };
  }

  _exportOptions() {
    const s = this._outputSettings();
    const o = { format: s.format, filename: s.filename || 'scan' };
    if (s.format === 'pdf') {
      o.ocr = s.ocr ? s.ocrLang || true : false;
      const pdf = {};
      if (s.pdfCompat) pdf.compat = s.pdfCompat;
      if (s.title) pdf.title = s.title;
      if (s.author) pdf.author = s.author;
      if (Object.keys(pdf).length) o.pdf = pdf;
    }
    if (s.format === 'jpg') o.jpegQuality = 90;
    return o;
  }

  async _task(message, fn) {
    const ctrl = new AbortController();
    this.busy = { message, current: null, total: null, abort: () => ctrl.abort() };
    this.render();
    try {
      return await fn(ctrl.signal, (e) => {
        if (!this.busy) return;
        this.busy.message = e.message || this.busy.message;
        // "Starting scan 1 of 1" says nothing about how far the scan is; keep the bar indeterminate.
        const measurable = e.total && e.type !== 'scan.start';
        this.busy.current = measurable ? e.current : null;
        this.busy.total = measurable ? e.total : null;
        this._renderProgress();
      });
    } catch (e) {
      if (e.name !== 'AbortError' && e.code !== 'CANCELLED') this._error(e);
      else this._toast('Cancelled.');
      return null;
    } finally {
      this.busy = null;
      this.render();
    }
  }

  async scan() {
    const max = Number(this.getAttribute('max-pages')) || Infinity;
    if (this.session.pages.length >= max) return this._toast(`At most ${max} pages.`, true);
    const ids = await this._task('Starting scan…', (signal, onProgress) => this.session.scan(this._scanOptions(), { signal, onProgress }));
    if (ids) {
      this.exportCache = null;
      this._emit('scanned', { pages: ids, total: this.session.pages.length });
      if (!ids.length) this._toast('No pages were scanned.');
    }
  }

  async importFiles(files) {
    const allowed = /\.(pdf|jpe?g|png|tiff?|bmp|gif)$/i;
    for (const file of files) {
      if (!allowed.test(file.name)) {
        this._toast(`${file.name}: unsupported file type.`, true);
        continue;
      }
      const max = this.caps?.limits?.maxUploadBytes;
      if (max && file.size > max) {
        this._toast(`${file.name} is larger than ${Math.round(max / 1048576)} MB.`, true);
        continue;
      }
      let password;
      for (let attempt = 0; attempt < 4; attempt++) {
        const result = await this._task(`Importing ${file.name}…`, async (signal, onProgress) => {
          try {
            return await this.session.import(file, { password, signal, onProgress });
          } catch (e) {
            // Encrypted PDFs import as zero pages without the right password.
            if (e.code === 'NO_PAGES' && /\.pdf$/i.test(file.name)) return { needsPassword: true };
            // Say which file failed when several are imported at once.
            if (e.code === 'IMPORT_FAILED' && !String(e.message).startsWith(file.name)) e.message = `${file.name}: ${e.message}`;
            throw e;
          }
        });
        if (!result?.needsPassword) break;
        password = prompt(`${attempt ? 'Wrong password. ' : ''}"${file.name}" is password protected. Enter its password:`);
        if (!password) break;
      }
    }
    this.exportCache = null;
  }

  async _export() {
    const opts = this._exportOptions();
    const key = this._exportKey(opts);
    if (this.exportCache?.key === key) return this.exportCache.result;
    const result = await this._task('Preparing document…', (signal, onProgress) => this.session.export(opts, { signal, onProgress }));
    if (result) {
      this.exportCache = { key, result };
      this._emit('exported', { files: result.files.map(({ name, mimeType, size }) => ({ name, mimeType, size })) });
    }
    return result;
  }

  /** Identifies the document the current pages and options produce (page edits included). */
  _exportKey(opts = this._exportOptions()) {
    return JSON.stringify([this.session.pages.map((p) => [p.id, p.rotation, p.version || 0]), opts]);
  }

  /**
   * Runs one save action (download, upload, attach) at a time. A second click while
   * one is running, from a double-click or an impatient user, gets the same promise
   * instead of starting a second export or upload.
   */
  _exclusive(fn) {
    if (this._saving) return this._saving;
    this._saving = (async () => {
      try {
        return await fn();
      } finally {
        this._saving = null;
      }
    })();
    return this._saving;
  }

  download() {
    return this._exclusive(async () => {
      const result = await this._export();
      if (!result) return;
      for (const f of result.files) await f.download();
    });
  }

  upload() {
    return this._exclusive(() => this._upload());
  }

  async _upload() {
    const url = this.getAttribute('upload-url');
    if (!url || !this.session?.pages.length) return null;
    // Saving the very same document again is almost always an accidental extra click.
    if (this._uploadedKey === this._exportKey() && !confirm('This document was already saved. Save another copy?')) return null;
    const result = await this._export();
    if (!result) return null;
    const key = this.exportCache?.key;
    return this._task('Uploading…', async (signal, onProgress) => {
      const response = await uploadFiles(url, result.files, {
        fieldName: this.getAttribute('upload-field') || 'document',
        csrfToken: this.getAttribute('csrf-token') || undefined,
        onProgress: ({ loaded, total }) => onProgress({ message: `Uploading… ${Math.round((loaded / total) * 100)}%`, current: loaded, total }),
      });
      this._uploadedKey = key;
      this._emit('uploaded', { response });
      this._toast('Uploaded successfully.');
      return response;
    });
  }

  /**
   * Builds the document and passes it to element.saveHandler (set by the page), showing
   * progress while it runs. Resolves with what the handler returned, or null.
   */
  save() {
    return this._exclusive(() => this._save());
  }

  async _save() {
    if (typeof this.saveHandler !== 'function' || !this.session?.pages.length) return null;
    // Saving the very same document again is almost always an accidental extra click.
    if (this._savedKey === this._exportKey() && !confirm('This document was already saved. Save another copy?')) return null;
    const result = await this._export();
    if (!result) return null;
    const key = this.exportCache?.key;
    let saved = false;
    let files = [];
    const value = await this._task('Saving…', async (signal, onProgress) => {
      files = await Promise.all(result.files.map((f) => f.file()));
      const r = await this.saveHandler(files, { signal, onProgress });
      saved = true;
      return r;
    });
    if (!saved) return null;
    this._savedKey = key;
    this._emit('saved', { files, result: value });
    this._toast('Saved.');
    return value ?? true;
  }

  /**
   * Builds the document from the current pages (one PDF with every page, unless the
   * format or split options produce several files) and returns it as File objects.
   */
  async getFiles() {
    if (!this.session?.pages.length) throw new ScanBridgeError('There are no pages yet.', { code: 'NO_PAGES' });
    const result = await this._export();
    if (!result) return [];
    return Promise.all(result.files.map((f) => f.file()));
  }

  /** The <input type=file> named by the target-input attribute (a CSS selector). */
  _targetInput() {
    const sel = this.getAttribute('target-input');
    if (!sel) return null;
    const root = this.getRootNode();
    let input = null;
    try {
      input = (root.querySelector ? root.querySelector(sel) : null) || document.querySelector(sel);
    } catch {
      /* invalid selector */
    }
    return input instanceof HTMLInputElement && input.type === 'file' ? input : null;
  }

  /** Puts the document into the form's file input (target-input) instead of uploading it. */
  attach() {
    return this._exclusive(() => this._attach());
  }

  async _attach() {
    const input = this._targetInput();
    if (!input) {
      this._toast(`No <input type="file"> matches target-input "${this.getAttribute('target-input') || ''}".`, true);
      return null;
    }
    let files;
    try {
      files = await this.getFiles();
    } catch (e) {
      this._error(e);
      return null;
    }
    if (!files.length) return null;
    if (files.length > 1 && !input.multiple) {
      this._toast(`The document has ${files.length} files, but the form field accepts one. Choose PDF without splitting, or add "multiple" to the input.`, true);
      return null;
    }
    if (typeof DataTransfer !== 'function') {
      this._toast('This browser cannot attach files to a form. Use Download, then choose the file.', true);
      return null;
    }
    const dt = new DataTransfer();
    for (const file of files) dt.items.add(file);
    input.files = dt.files;
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.dispatchEvent(new Event('change', { bubbles: true }));
    this._emit('attached', { files, input });
    this._toast(files.length === 1 ? `Attached ${files[0].name} to the form.` : `Attached ${files.length} files to the form.`);
    return files;
  }

  /** Removes every page without asking (for example after the document was saved). */
  async reset() {
    if (!this.session) return;
    await this.session.clear().catch((e) => this._error(e));
    this.exportCache = null;
    this._savedKey = this._uploadedKey = null;
    this.preview = -1;
    this.render();
  }

  /** Number of pages currently in the session. */
  /**
   * Where the offline screen sends people for the agent: the page's download-url (an http(s)
   * or same-site address, e.g. your own intranet copy), else the latest release, linking the
   * Windows installer directly. Mac and Linux builds differ by CPU, so they get the release page.
   */
  _agentDownload() {
    const custom = this.getAttribute('download-url');
    if (custom) {
      try {
        const url = new URL(custom, location.href);
        if (url.protocol === 'https:' || url.protocol === 'http:') return { href: url.href, label: 'Download the ScanBridge agent', direct: false };
      } catch {
        /* invalid: fall back to the release page */
      }
    }
    const platform = navigator.userAgentData?.platform || navigator.platform || navigator.userAgent || '';
    if (/win/i.test(platform)) {
      return { href: `${RELEASES}/latest/download/scanbridge-agent-windows-x64.exe`, label: 'Download the ScanBridge agent for Windows', direct: true, windows: true };
    }
    return { href: `${RELEASES}/latest`, label: 'Download the ScanBridge agent for your computer', direct: false };
  }

  get pageCount() {
    return this.session?.pages.length || 0;
  }

  async pageAction(action, index) {
    const pages = [...this.session.pages];
    const page = pages[index];
    if (!page) return;
    if (action === 'edit') return this.openEditor(index);
    try {
      if (action === 'rotl') await this.session.rotate(page.id, -90);
      if (action === 'rotr') await this.session.rotate(page.id, 90);
      if (action === 'delete') await this.session.remove(page.id);
      if (action === 'left' && index > 0) await this.session.move(index, index - 1);
      if (action === 'right' && index < pages.length - 1) await this.session.move(index, index + 1);
      this.exportCache = null;
      if (this.preview >= this.session.pages.length) this.preview = this.session.pages.length - 1;
      this.render();
      this.shadowRoot.querySelector(`[data-index="${Math.min(index, this.session.pages.length - 1)}"] [data-action="${action}"]`)?.focus();
    } catch (e) {
      this._error(e);
    }
  }

  /** Opens the page editor (crop, straighten, rotate, flip, brightness, contrast, colour). */
  async openEditor(index) {
    const page = this.session?.pages[index];
    if (!page || this.editor || this.busy) return;
    let blob;
    let PageEditor;
    try {
      [blob, { PageEditor }] = await Promise.all([this.session.pageBlob(page.id), import('./scanbridge-page-editor.js')]);
    } catch (e) {
      return this._error(e);
    }
    const close = () => {
      this.editor?.destroy();
      this.editor = null;
      this.render();
      this.shadowRoot.querySelector(`[data-index="${index}"] [data-action=edit]`)?.focus();
    };
    this.editor = new PageEditor({
      blob,
      page,
      pageNumber: index + 1,
      icon,
      onApply: async (edited, edits) => {
        await this.session.replacePage(page.id, edited);
        this.exportCache = null;
        this._emit('edited', { page: page.id, index, edits });
        close();
        this._toast(`Page ${index + 1} updated.`);
      },
      onRevert: async () => {
        await this.session.revertPage(page.id);
        this.exportCache = null;
        this._emit('edited', { page: page.id, index, edits: null });
        close();
        this._toast(`Page ${index + 1} restored.`);
      },
      onClose: close,
    });
    this.render();
    this.editor.start();
  }

  async clearPages() {
    if (!this.session.pages.length || !confirm('Remove all pages?')) return;
    await this.session.clear().catch((e) => this._error(e));
    this.exportCache = null;
    this.render();
  }

  async disconnect() {
    await this.session?.close();
    this.session = null;
    await this.client.unpair().catch(() => {});
    this.detect();
  }

  _error(e) {
    const message = e instanceof ScanBridgeError || e?.message ? e.message : 'Something went wrong.';
    this._emit('error', { code: e?.code || 'ERROR', message });
    if (e?.code === 'AGENT_UNREACHABLE') return this.detect();
    this._toast(message, true);
  }

  _toast(message, isError = false) {
    this.toastMsg = { message, isError };
    clearTimeout(this._toastTimer);
    this._toastTimer = setTimeout(() => {
      this.toastMsg = null;
      this.render();
    }, isError ? 9000 : 3500);
    this.render();
  }

  _keydown(e) {
    if (this.preview < 0 || this.editor) return;
    if (e.key === 'Escape') this.preview = -1;
    else if (e.key === 'ArrowRight') this.preview = Math.min(this.session.pages.length - 1, this.preview + 1);
    else if (e.key === 'ArrowLeft') this.preview = Math.max(0, this.preview - 1);
    else return;
    e.preventDefault();
    this.render();
  }

  // ------------------------------------------------------------------ render

  render() {
    const root = this.shadowRoot;
    const scroll = [...root.querySelectorAll('aside, .pages')].map((el) => [el.tagName + el.className, el.scrollTop]);
    root.innerHTML = `<style>${STYLE}</style><div class="app" part="app">${this._header()}${this._content()}</div>${this._modal()}`;
    if (this.editor) root.appendChild(this.editor.el);
    for (const [key, top] of scroll) {
      const el = [...root.querySelectorAll('aside, .pages')].find((e) => e.tagName + e.className.replace(' drag-over', '') === key.replace(' drag-over', ''));
      if (el) el.scrollTop = top;
    }
    this._bind();
    this._loadImages();
  }

  _header() {
    const st = this.status;
    let cls = 'warn';
    let text = 'Looking for scanner agent…';
    if (this.state === 'offline') [cls, text] = this.networkPermission === 'denied' ? ['err', 'Blocked by browser'] : ['err', 'Agent not running'];
    if (this.state === 'unpaired' || this.state === 'pairing') [cls, text] = ['warn', 'Not connected'];
    if (this.state === 'ready') {
      if (!st?.naps2?.found) [cls, text] = ['warn', this.simple ? 'Scanning software (NAPS2) missing' : 'Connected · NAPS2 missing'];
      else [cls, text] = ['ok', this.simple ? 'Scanner ready' : `Connected · NAPS2 ${esc(st.naps2.version || '')}`];
    }
    return `<header><span class="title">Scan documents</span><span class="pill ${cls}" role="status"><i></i>${text}</span><span class="spacer"></span>
      ${this.state === 'ready' ? `<button class="ghost" data-do="disconnect" title="Disconnect this website from the scanner agent">${icon('plug')}<span class="sr">Disconnect</span></button>` : ''}</header>`;
  }

  _content() {
    if (this.state === 'detecting') return `<div class="center"><p>Looking for the ScanBridge agent on this computer…</p></div>`;
    if (this.state === 'offline' && this.networkPermission === 'denied') {
      return `<div class="center"><h2>Your browser is blocking the scanner</h2>
        <p>This page needs permission to reach the scanner agent on this computer.</p>
        <ol><li>Click the icon at the left of the address bar (site information).</li>
        <li>Set <b>Local network access</b> (or <b>Apps on device</b>) to <b>Allow</b>.</li>
        <li>Reload this page.</li></ol>
        <p class="hint">${location.protocol === 'http:' ? 'If the setting is missing, the site may need HTTPS, or IT can allow it with the LocalNetworkAccessAllowedForUrls browser policy.' : 'If the setting is missing, ask IT to allow it with the LocalNetworkAccessAllowedForUrls browser policy.'}</p>
        <button data-do="retry">${icon('refresh')}Retry now</button></div>`;
    }
    if (this.state === 'offline' && this.networkPermission === 'prompt') {
      return `<div class="center"><h2>Allow access to the scanner</h2>
        <p>Your browser will ask whether this site may connect to devices on your network. Click <b>Allow</b>.</p>
        <button data-do="retry">${icon('refresh')}Retry now</button></div>`;
    }
    if (this.state === 'offline' && this.getAttribute('offline-help')) {
      return `<div class="center"><h2>Scanner agent not detected</h2>
        <p>The ScanBridge agent must be running on this computer to scan from this page.</p>
        <p><b>${esc(this.getAttribute('offline-help'))}</b></p>
        <p class="hint">This page reconnects automatically once the agent is running.</p>
        <button data-do="retry">${icon('refresh')}Retry now</button></div>`;
    }
    if (this.state === 'offline') {
      const dl = this._agentDownload();
      return `<div class="center"><h2>Scanner agent not detected</h2>
        <p>To scan from this page, the free ScanBridge agent must be running on this computer.</p>
        <ol><li>Install <a href="https://www.naps2.com/download" target="_blank" rel="noopener">NAPS2</a>.</li>
        <li><a href="${esc(dl.href)}" ${dl.direct ? 'download' : 'target="_blank" rel="noopener"'}>${esc(dl.label)}</a> and open the downloaded file. It sets itself up in a few seconds and starts with your computer from then on.${dl.windows ? ' If Windows SmartScreen warns, choose <i>More info → Run anyway</i>.' : ''}</li>
        <li>This page reconnects automatically.</li></ol>
        <button data-do="retry">${icon('refresh')}Retry now</button></div>`;
    }
    if (this.state === 'unpaired') {
      return `<div class="center"><h2>Connect this website to your scanner</h2>
        <p>The ScanBridge agent will show a 6-digit code on this computer. You enter it here once to allow <b>${esc(location.origin)}</b> to use your scanner.</p>
        <button class="primary big" data-do="pair">${icon('plug')}Connect scanner</button></div>`;
    }
    if (this.state === 'pairing') {
      return `<div class="center"><h2>Enter the pairing code</h2>
        <p>Look at the ScanBridge agent window on this computer and type the 6-digit code it shows.</p>
        <div class="row" data-form="pair" role="group" aria-label="Pairing"><input class="code" type="text" inputmode="numeric" autocomplete="one-time-code" maxlength="7" aria-label="Pairing code" required>
        <button class="primary" type="button" data-pair-confirm>Connect</button></div>
        ${this.pairingError ? `<p style="color:var(--sb-danger)" role="alert">${esc(this.pairingError)}</p>` : ''}
        <button class="ghost" data-do="pair">Request a new code</button></div>`;
    }
    return `<div class="body">${this._aside()}<main>${this._toolbar()}${this._pages()}${this.busy ? this._progress() : ''}${this._footer()}${this._toastHtml()}</main></div>`;
  }

  _seg(name, options) {
    return `<div class="seg" role="group" aria-label="${name}">${options
      .map(([v, l]) => `<button type="button" data-set="${name}" data-value="${v}" aria-pressed="${String(this.settings[name]) === String(v)}">${l}</button>`)
      .join('')}</div>`;
  }

  _aside() {
    const s = this.settings;
    const disabled = this.busy ? 'disabled' : '';
    const devOpts = this.devices.length
      ? this.devices.map((d) => `<option value="${esc(`${d.driver}|${d.name}`)}" ${s.device === `${d.driver}|${d.name}` ? 'selected' : ''}>${esc(d.name)} (${d.driver.toUpperCase()})</option>`).join('')
      : `<option value="">${this.devicesLoading ? 'Searching…' : 'No scanner found'}</option>`;
    const sel = (key, opts) => `<select data-set="${key}" ${disabled}>${opts.map(([v, l]) => `<option value="${v}" ${String(s[key]) === String(v) ? 'selected' : ''}>${l}</option>`).join('')}</select>`;
    const hasPages = this.session?.pages.length > 0;
    if (this.simple) {
      return `<aside>
      <label class="field">Scanner${this.devicesLoading && this.devices.length ? ' (searching for more…)' : ''}<span class="row"><select data-set="device" ${disabled}>${devOpts}</select>
        <button class="ghost" data-do="devices" title="Search again" ${disabled}>${icon('refresh')}<span class="sr">Refresh scanners</span></button></span></label>
      <label class="field">Where is the paper?${this._seg('source', [['glass', 'On the glass'], ['feeder', 'In the feeder'], ['duplex', 'Both sides']])}</label>
      <label class="field">Color${this._seg('bitDepth', [['color', 'Color'], ['gray', 'Gray'], ['bw', 'B&amp;W']])}</label>
      <button class="primary big" data-do="scan" ${disabled || (!this.devices.length ? 'disabled' : '')}>${icon('scan')}${hasPages ? 'Scan more pages' : 'Scan'}</button>
      <button data-do="import" ${disabled}>${icon('import')}Add a file from this computer…</button>
      <input type="file" hidden multiple accept=".pdf,.jpg,.jpeg,.png,.tif,.tiff,.bmp,.gif" data-input="files">
      <details><summary>More settings</summary><div class="stack">
        <div class="row"><label class="field" style="flex:1">Quality${sel('dpi', DPI.map((d) => [d, `${d} dpi`]))}</label>
        <label class="field" style="flex:1">Page size${sel('pageSize', SIZES)}</label></div>
        <label class="check"><input type="checkbox" data-set="deskew" ${s.deskew ? 'checked' : ''} ${disabled}> Straighten pages automatically</label>
        <p class="hint">Higher quality makes bigger files. 200 dpi suits most documents.</p>
      </div></details>
    </aside>`;
    }
    return `<aside>
      <label class="field">Scanner${this.devicesLoading && this.devices.length ? ' (searching for more…)' : ''}<span class="row"><select data-set="device" ${disabled}>${devOpts}</select>
        <button class="ghost" data-do="devices" title="Search again" ${disabled}>${icon('refresh')}<span class="sr">Refresh scanners</span></button></span></label>
      <label class="field">Paper source${this._seg('source', [['glass', 'Flatbed'], ['feeder', 'Feeder'], ['duplex', 'Duplex']])}</label>
      <label class="field">Color${this._seg('bitDepth', [['color', 'Color'], ['gray', 'Gray'], ['bw', 'B&amp;W']])}</label>
      <div class="row"><label class="field" style="flex:1">Resolution${sel('dpi', DPI.map((d) => [d, `${d} dpi`]))}</label>
      <label class="field" style="flex:1">Page size${sel('pageSize', SIZES)}</label></div>
      <label class="check"><input type="checkbox" data-set="deskew" ${s.deskew ? 'checked' : ''} ${disabled}> Straighten pages (deskew)</label>
      <button class="primary big" data-do="scan" ${disabled}>${icon('scan')}${hasPages ? 'Scan more pages' : 'Scan'}</button>
      <button data-do="import" ${disabled}>${icon('import')}Import PDF or images…</button>
      <input type="file" hidden multiple accept=".pdf,.jpg,.jpeg,.png,.tif,.tiff,.bmp,.gif" data-input="files">
      <details ${hasPages ? 'open' : ''}><summary>Output</summary><div class="stack">
        <label class="field">Format${sel('format', FORMATS)}</label>
        ${s.format === 'pdf' ? `
        <label class="check"><input type="checkbox" data-set="ocr" ${s.ocr ? 'checked' : ''}> Make text searchable (OCR)</label>
        ${s.ocr ? `<label class="field">OCR languages<input type="text" data-set="ocrLang" value="${esc(s.ocrLang)}" placeholder="eng+fra" spellcheck="false"></label><p class="hint">ISO 639-2 codes. Each language must be installed in NAPS2.</p>` : ''}
        <label class="field">Archive format${sel('pdfCompat', PDFA)}</label>
        <label class="field">Title<input type="text" data-set="title" value="${esc(s.title)}"></label>
        <label class="field">Author<input type="text" data-set="author" value="${esc(s.author)}"></label>` : ''}
        <label class="field">File name<input type="text" data-set="filename" value="${esc(s.filename)}" spellcheck="false"></label>
        <p class="hint">Placeholders: $(YYYY) $(MM) $(DD) $(hh) $(mm) $(ss) $(nnnn)</p>
      </div></details>
    </aside>`;
  }

  _toolbar() {
    const n = this.session?.pages.length || 0;
    return `<div class="toolbar"><span aria-live="polite">${n ? `${n} page${n === 1 ? '' : 's'} · drag to reorder` : 'No pages yet'}</span><span class="spacer" style="flex:1"></span>
      ${n ? `<button class="ghost danger" data-do="clear" ${this.busy ? 'disabled' : ''}>${icon('trash')}Clear all</button>` : ''}</div>`;
  }

  _pages() {
    const pages = this.session?.pages || [];
    if (!pages.length && this.simple) {
      const save = this.getAttribute('save-label') || (this.getAttribute('upload-url') ? 'Save to application' : this.getAttribute('attach-label') || 'Save');
      return `<div class="pages" data-drop><div class="empty">${icon('scan')}<b>Scan your document in 3 steps</b>
        <ol class="steps"><li><b>1</b><span>Put the paper on the scanner glass, or in the feeder.</span></li>
        <li><b>2</b><span>Press <strong>Scan</strong>. Press it again to add more pages.</span></li>
        <li><b>3</b><span>Check the pages, then press <strong>${esc(save)}</strong>.</span></li></ol>
        <span class="hint">You can also drop a PDF or photo here.</span></div></div>`;
    }
    if (!pages.length) {
      return `<div class="pages" data-drop><div class="empty">${icon('scan')}<b>Scan a page or drop files here</b><span>PDF, JPEG, PNG, TIFF, BMP and GIF are supported.</span></div></div>`;
    }
    return `<div class="pages" data-drop role="list">${pages
      .map(
        (p, i) => `<div class="card" role="listitem" draggable="true" data-index="${i}">
        <button class="thumb" data-preview="${i}" aria-label="Preview page ${i + 1}"><img alt="" data-page="${p.id}" class="r${p.rotation}" style="transform:rotate(${p.rotation}deg)">${p.edited ? '<span class="badge">Edited</span>' : ''}</button>
        <div class="meta"><span class="num" title="Page ${i + 1}">${i + 1}</span><span class="tools">
          <button class="ghost" data-action="left" data-i="${i}" title="Move left" ${i === 0 ? 'disabled' : ''}>${icon('left')}<span class="sr">Move page ${i + 1} left</span></button>
          <button class="ghost" data-action="rotl" data-i="${i}" title="Rotate left">${icon('rotl')}<span class="sr">Rotate page ${i + 1} left</span></button>
          <button class="ghost" data-action="rotr" data-i="${i}" title="Rotate right">${icon('rotr')}<span class="sr">Rotate page ${i + 1} right</span></button>
          <button class="ghost" data-action="edit" data-i="${i}" title="Edit: crop, straighten, brightness" ${this.busy ? 'disabled' : ''}>${icon('edit')}<span class="sr">Edit page ${i + 1}</span></button>
          <button class="ghost danger" data-action="delete" data-i="${i}" title="Delete">${icon('trash')}<span class="sr">Delete page ${i + 1}</span></button>
          <button class="ghost" data-action="right" data-i="${i}" title="Move right" ${i === pages.length - 1 ? 'disabled' : ''}>${icon('right')}<span class="sr">Move page ${i + 1} right</span></button>
        </span></div></div>`,
      )
      .join('')}</div>`;
  }

  _progress() {
    return `<div class="progress" role="status" aria-live="polite"><span class="msg"></span><div class="bar"><i></i></div><button data-do="cancel">Cancel</button></div>`;
  }

  _renderProgress() {
    const el = this.shadowRoot.querySelector('.progress');
    if (!el || !this.busy) return;
    const { message, current, total } = this.busy;
    el.querySelector('.msg').textContent = message;
    const bar = el.querySelector('.bar');
    const known = current != null && total;
    bar.classList.toggle('indeterminate', !known);
    bar.querySelector('i').style.width = known ? `${Math.min(100, Math.round((current / total) * 100))}%` : '30%';
  }

  _footer() {
    const n = this.session?.pages.length || 0;
    const uploadUrl = this.getAttribute('upload-url');
    const target = this.getAttribute('target-input');
    const saveLabel = this.getAttribute('save-label');
    const hasSave = saveLabel && typeof this.saveHandler === 'function';
    const dis = !n || this.busy ? 'disabled' : '';
    const out = this._outputSettings();
    const note = !n ? '' : this.simple
      ? `${n} page${n === 1 ? '' : 's'} will be saved as one PDF`
      : `Output: ${esc(out.format.toUpperCase())}${out.format === 'pdf' && out.ocr ? ' + OCR' : ''}`;
    const primary = hasSave ? 'save' : uploadUrl ? 'upload' : 'attach';
    return `<footer><span class="note">${note}</span>
      ${this.simple ? '' : `<button data-do="download" ${dis}>${icon('download')}Download</button>`}
      ${target ? `<button class="${primary === 'attach' ? 'primary' : ''}" data-do="attach" ${dis}>${icon('upload')}${esc(this.getAttribute('attach-label') || 'Attach to form')}</button>` : ''}
      ${uploadUrl ? `<button class="${primary === 'upload' ? 'primary' : ''}" data-do="upload" ${dis}>${icon('upload')}Save to application</button>` : ''}
      ${hasSave ? `<button class="primary" data-do="save" ${dis}>${icon('upload')}${esc(saveLabel)}</button>` : ''}</footer>`;
  }

  _toastHtml() {
    if (!this.toastMsg) return '';
    return `<div class="toast ${this.toastMsg.isError ? 'err' : ''}" role="${this.toastMsg.isError ? 'alert' : 'status'}"><span>${esc(this.toastMsg.message)}</span><button data-do="toast" aria-label="Dismiss">${icon('close')}</button></div>`;
  }

  _modal() {
    const pages = this.session?.pages || [];
    if (this.preview < 0 || !pages[this.preview]) return '';
    const p = pages[this.preview];
    return `<div class="modal" role="dialog" aria-modal="true" aria-label="Page ${this.preview + 1} preview" data-modal>
      <div class="bar"><button data-action="rotl" data-i="${this.preview}">${icon('rotl')}Rotate left</button><button data-action="rotr" data-i="${this.preview}">${icon('rotr')}Rotate right</button><button data-action="edit" data-i="${this.preview}">${icon('edit')}Edit</button>
      <button data-action="delete" data-i="${this.preview}">${icon('trash')}Delete</button><button data-do="close-preview">${icon('close')}Close</button></div>
      ${this.preview > 0 ? `<button class="nav prev" data-do="prev" aria-label="Previous page">${icon('left')}</button>` : ''}
      <img alt="Page ${this.preview + 1}" data-page="${p.id}" style="transform:rotate(${p.rotation}deg)">
      ${this.preview < pages.length - 1 ? `<button class="nav next" data-do="next" aria-label="Next page">${icon('right')}</button>` : ''}
      <div class="count">Page ${this.preview + 1} of ${pages.length}</div></div>`;
  }

  async _loadImages() {
    for (const img of this.shadowRoot.querySelectorAll('img[data-page]')) {
      try {
        img.src = await this.session.pageUrl(img.dataset.page);
      } catch {
        /* page removed meanwhile */
      }
    }
  }

  _bind() {
    const root = this.shadowRoot;
    this._renderProgress();
    // No <form> here: the component may sit inside the page's own <form>, where the
    // HTML parser drops nested forms. Enter and the button confirm instead.
    const pair = root.querySelector('[data-form=pair]');
    if (pair) {
      const codeInput = pair.querySelector('input');
      const confirmCode = () => this.confirmPairing(codeInput.value);
      pair.querySelector('[data-pair-confirm]').addEventListener('click', confirmCode);
      codeInput.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          confirmCode();
        }
      });
    }
    const actions = {
      retry: () => this.detect(),
      pair: () => this.startPairing(),
      scan: () => this.scan(),
      import: () => root.querySelector('[data-input=files]').click(),
      devices: () => this.loadDevices(),
      download: () => this.download(),
      upload: () => this.upload(),
      attach: () => this.attach(),
      save: () => this.save(),
      clear: () => this.clearPages(),
      cancel: () => this.busy?.abort(),
      disconnect: () => this.disconnect(),
      toast: () => {
        this.toastMsg = null;
        this.render();
      },
      'close-preview': () => {
        this.preview = -1;
        this.render();
      },
      prev: () => {
        this.preview -= 1;
        this.render();
      },
      next: () => {
        this.preview += 1;
        this.render();
      },
    };
    root.querySelectorAll('[data-do]').forEach((b) => b.addEventListener('click', () => actions[b.dataset.do]?.()));
    root.querySelectorAll('[data-action]').forEach((b) => b.addEventListener('click', (e) => {
      e.stopPropagation();
      this.pageAction(b.dataset.action, Number(b.dataset.i));
    }));
    root.querySelectorAll('[data-preview]').forEach((b) => b.addEventListener('click', () => {
      this.preview = Number(b.dataset.preview);
      this.render();
    }));
    root.querySelector('[data-modal]')?.addEventListener('click', (e) => {
      if (e.target.matches('[data-modal]')) {
        this.preview = -1;
        this.render();
      }
    });

    root.querySelectorAll('[data-set]').forEach((el) => {
      const key = el.dataset.set;
      const handler = () => {
        let v = el.type === 'checkbox' ? el.checked : el.dataset.value ?? el.value;
        if (key === 'dpi') v = Number(v);
        this.settings[key] = v;
        this.exportCache = null;
        this._saveSettings();
        if (el.tagName === 'BUTTON' || el.type === 'checkbox' || el.tagName === 'SELECT') this.render();
      };
      el.addEventListener(el.tagName === 'BUTTON' ? 'click' : el.type === 'text' ? 'input' : 'change', handler);
    });

    root.querySelector('[data-input=files]')?.addEventListener('change', (e) => {
      const files = [...e.target.files];
      e.target.value = '';
      this.importFiles(files);
    });

    // Drag & drop: files from the desktop, and page reordering.
    const drop = root.querySelector('[data-drop]');
    if (drop) {
      drop.addEventListener('dragover', (e) => {
        if (this.busy) return;
        e.preventDefault();
        if (e.dataTransfer.types.includes('Files')) drop.classList.add('drag-over');
        const card = e.target.closest('.card');
        root.querySelectorAll('.drop-before').forEach((c) => c !== card && c.classList.remove('drop-before'));
        if (card && this.dragIndex != null) card.classList.add('drop-before');
      });
      drop.addEventListener('dragleave', (e) => {
        if (!drop.contains(e.relatedTarget)) drop.classList.remove('drag-over');
      });
      drop.addEventListener('drop', (e) => {
        e.preventDefault();
        drop.classList.remove('drag-over');
        if (e.dataTransfer.files?.length) return this.importFiles([...e.dataTransfer.files]);
        const card = e.target.closest('.card');
        if (this.dragIndex == null) return;
        const to = card ? Number(card.dataset.index) : this.session.pages.length - 1;
        const from = this.dragIndex;
        this.dragIndex = null;
        if (from !== to) this.session.move(from, from < to ? to - 1 + (card ? 0 : 1) : to).then(() => {
          this.exportCache = null;
          this.render();
        }, (err) => this._error(err));
      });
    }
    root.querySelectorAll('.card').forEach((card) => {
      card.addEventListener('dragstart', (e) => {
        this.dragIndex = Number(card.dataset.index);
        card.classList.add('dragging');
        e.dataTransfer.effectAllowed = 'move';
        e.dataTransfer.setData('text/plain', card.dataset.index);
      });
      card.addEventListener('dragend', () => {
        this.dragIndex = null;
        card.classList.remove('dragging');
        root.querySelectorAll('.drop-before').forEach((c) => c.classList.remove('drop-before'));
      });
    });
  }
}

if (!customElements.get('scanbridge-scanner')) customElements.define('scanbridge-scanner', ScanBridgeScanner);

export * from './scanbridge.js';
