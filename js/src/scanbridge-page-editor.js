/**
 * Full-screen page editor used by <scanbridge-scanner>: crop, straighten (manual
 * deskew), rotate, flip, brightness, contrast, gamma, grayscale and black & white.
 *
 * It owns one DOM node (`editor.el`) that the host keeps mounted while editing,
 * so canvas and control state survive the host's re-renders.
 */
import { defaultEdits, normalizeEdits, renderEdits, loadImage, editImage, outputSize } from './scanbridge-edit.js';

const STYLE = `
.sbe{position:fixed;inset:0;z-index:1001;display:grid;grid-template-columns:1fr 300px;background:#0f1114;color:#e8ebef;font:14px/1.45 var(--sb-font,system-ui,sans-serif)}
@media (max-width:760px){.sbe{grid-template-columns:1fr;grid-template-rows:1fr auto}.sbe-panel{max-height:46vh}}
.sbe *{box-sizing:border-box}
.sbe [hidden]{display:none!important}
.sbe svg{width:18px;height:18px;flex:none}
.sbe-stage{position:relative;display:flex;align-items:center;justify-content:center;padding:28px;min-height:0;min-width:0;overflow:hidden}
.sbe-wrap{position:relative;line-height:0;box-shadow:0 8px 40px rgba(0,0,0,.6);touch-action:none}
.sbe-wrap canvas{display:block;background:#fff}
.sbe-grid{position:absolute;inset:0;pointer-events:none;background-image:linear-gradient(rgba(36,140,255,.55) 1px,transparent 1px),linear-gradient(90deg,rgba(36,140,255,.55) 1px,transparent 1px);background-size:calc(100%/8) calc(100%/8)}
.sbe-clip{position:absolute;inset:0;overflow:hidden;pointer-events:none}
.sbe-shade{position:absolute;box-shadow:0 0 0 9999px rgba(0,0,0,.55)}
.sbe-crop{position:absolute;outline:1px solid #fff;cursor:move}
.sbe-crop::before,.sbe-crop::after{content:"";position:absolute;pointer-events:none;border:0 solid rgba(255,255,255,.45)}
.sbe-crop::before{inset:0 33.33%;border-left-width:1px;border-right-width:1px}
.sbe-crop::after{inset:33.33% 0;border-top-width:1px;border-bottom-width:1px}
.sbe-crop i{position:absolute;width:18px;height:18px;margin:-9px 0 0 -9px;background:#fff;border:2px solid #2457d6;border-radius:3px;z-index:1}
.sbe-crop i[data-h=nw]{left:0;top:0;cursor:nwse-resize}.sbe-crop i[data-h=n]{left:50%;top:0;cursor:ns-resize}.sbe-crop i[data-h=ne]{left:100%;top:0;cursor:nesw-resize}
.sbe-crop i[data-h=e]{left:100%;top:50%;cursor:ew-resize}.sbe-crop i[data-h=se]{left:100%;top:100%;cursor:nwse-resize}.sbe-crop i[data-h=s]{left:50%;top:100%;cursor:ns-resize}
.sbe-crop i[data-h=sw]{left:0;top:100%;cursor:nesw-resize}.sbe-crop i[data-h=w]{left:0;top:50%;cursor:ew-resize}
.sbe-status{position:absolute;left:0;right:0;bottom:8px;text-align:center;font-size:12px;color:#9aa3ae}
.sbe-panel{background:#16191e;border-left:1px solid #2e343c;display:flex;flex-direction:column;min-height:0}
.sbe-panel h2{font-size:15px;margin:0;padding:14px 16px;border-bottom:1px solid #2e343c}
.sbe-scroll{flex:1;overflow:auto;padding:12px 16px;display:flex;flex-direction:column;gap:16px}
.sbe-sec{display:flex;flex-direction:column;gap:8px}
.sbe-sec>b{font-size:11px;text-transform:uppercase;letter-spacing:.06em;color:#9aa3ae}
.sbe-row{display:flex;gap:6px;flex-wrap:wrap;align-items:center}
.sbe button{font:inherit;color:inherit;cursor:pointer;border:1px solid #2e343c;background:#1e2228;border-radius:8px;padding:6px 10px;display:inline-flex;align-items:center;justify-content:center;gap:6px}
.sbe button:hover:not(:disabled){border-color:#9aa3ae}
.sbe button:disabled{opacity:.5;cursor:not-allowed}
.sbe button[aria-pressed=true]{background:#5b8cff;border-color:#5b8cff;color:#0b1020}
.sbe button.primary{background:#5b8cff;border-color:#5b8cff;color:#0b1020;font-weight:600}
.sbe button.link{border-color:transparent;background:transparent;padding:2px 4px;font-size:12px;color:#9aa3ae}
.sbe :focus-visible{outline:2px solid #5b8cff;outline-offset:2px}
.sbe label.sl{display:grid;grid-template-columns:1fr auto;gap:2px 8px;font-size:13px}
.sbe label.sl output{font-variant-numeric:tabular-nums;color:#9aa3ae;font-size:12px}
.sbe input[type=range]{grid-column:1/-1;width:100%;accent-color:#5b8cff}
.sbe-seg{display:grid;grid-auto-flow:column;grid-auto-columns:1fr;border:1px solid #2e343c;border-radius:8px;overflow:hidden}
.sbe-seg button{border:0;border-radius:0;padding:6px 4px;font-size:12.5px}
.sbe-seg button+button{border-left:1px solid #2e343c}
.sbe-foot{display:flex;gap:8px;padding:12px 16px;border-top:1px solid #2e343c;flex-wrap:wrap}
.sbe-foot .sp{flex:1}
.sbe-hint{font-size:12px;color:#9aa3ae;margin:0}
.sr{position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0)}
`;

const SLIDERS = [
  ['brightness', 'Brightness', -100, 100, 1, (v) => (v > 0 ? `+${v}` : `${v}`)],
  ['contrast', 'Contrast', -100, 100, 1, (v) => (v > 0 ? `+${v}` : `${v}`)],
  ['gamma', 'Gamma (mid-tones)', 0.2, 3, 0.05, (v) => Number(v).toFixed(2)],
];
const PREVIEW_MAX = 1600; // longest side of the preview image, in pixels

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

export class PageEditor {
  /**
   * @param {object} o
   * @param {Blob} o.blob            page image (full resolution)
   * @param {object} o.page          session page ({ id, rotation, edited })
   * @param {number} o.pageNumber
   * @param {(name: string) => string} o.icon  SVG icon markup
   * @param {(blob: Blob, edits: object) => Promise<void>} o.onApply
   * @param {() => Promise<void>} o.onRevert   undo all saved edits
   * @param {() => void} o.onClose
   */
  constructor({ blob, page, pageNumber, icon, onApply, onRevert, onClose }) {
    Object.assign(this, { blob, page, pageNumber, icon, onApply, onRevert, onClose });
    this.edits = { ...defaultEdits(), rotate: page.rotation || 0 };
    this.initial = { ...this.edits };
    this.cropMode = false;
    this.busy = false;
    this.el = document.createElement('div');
    this.el.className = 'sbe';
    this.el.setAttribute('role', 'dialog');
    this.el.setAttribute('aria-modal', 'true');
    this.el.setAttribute('aria-label', `Edit page ${pageNumber}`);
    this.el.innerHTML = this._html();
    this.canvas = this.el.querySelector('canvas');
    this.wrap = this.el.querySelector('[data-wrap]');
    this.cropEl = this.el.querySelector('[data-crop]');
    this.gridEl = this.el.querySelector('[data-grid]');
    this._bind();
    this._resize = new ResizeObserver(() => this._layout());
    this._resize.observe(this.el.querySelector('[data-stage]'));
  }

  async start() {
    this._status('Loading…');
    try {
      this.full = await loadImage(this.blob);
      const w = this.full.naturalWidth || this.full.width;
      const h = this.full.naturalHeight || this.full.height;
      this.size = { width: w, height: h };
      const scale = Math.min(1, PREVIEW_MAX / Math.max(w, h));
      // A small copy keeps slider feedback fast; the full image is only used on Apply.
      this.previewSource = renderEdits(this.full, defaultEdits(), { scale });
      this.ready = true;
      this._status('');
      this._sync();
      this.el.querySelector('[data-act=rotr]').focus();
    } catch {
      this._status('This page could not be opened for editing.');
    }
  }

  destroy() {
    this._resize.disconnect();
    this.full?.close?.();
    this.el.remove();
  }

  // ------------------------------------------------------------ markup

  _html() {
    const i = this.icon;
    const sliders = SLIDERS.map(([k, label, min, max, step]) => `<label class="sl"><span>${label}</span><output data-out="${k}"></output>
      <input type="range" data-k="${k}" min="${min}" max="${max}" step="${step}" aria-label="${label}"></label>`).join('');
    return `<style>${STYLE}</style>
      <div class="sbe-stage" data-stage>
        <div class="sbe-wrap" data-wrap><canvas></canvas><div class="sbe-grid" data-grid hidden></div>
          <div class="sbe-clip" data-shade-clip hidden><div class="sbe-shade" data-shade></div></div>
          <div class="sbe-crop" data-crop hidden>${['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w'].map((h) => `<i data-h="${h}"></i>`).join('')}</div></div>
        <div class="sbe-status" data-status aria-live="polite"></div>
      </div>
      <div class="sbe-panel">
        <h2>Edit page ${this.pageNumber}</h2>
        <div class="sbe-scroll">
          <div class="sbe-sec"><b>Orientation</b><div class="sbe-row">
            <button data-act="rotl" title="Rotate left">${i('rotl')}<span class="sr">Rotate left</span></button>
            <button data-act="rotr" title="Rotate right">${i('rotr')}<span class="sr">Rotate right</span></button>
            <button data-act="flipH" title="Flip horizontally" aria-pressed="false">${i('flipH')}<span class="sr">Flip horizontally</span></button>
            <button data-act="flipV" title="Flip vertically" aria-pressed="false">${i('flipV')}<span class="sr">Flip vertically</span></button></div>
            <label class="sl"><span>Straighten</span><output data-out="angle"></output>
              <input type="range" data-k="angle" min="-45" max="45" step="0.1" aria-label="Straighten angle in degrees"></label>
            <div class="sbe-row"><button class="link" data-nudge="-0.1">−0.1°</button><button class="link" data-nudge="0.1">+0.1°</button>
              <button class="link" data-act="grid" aria-pressed="false">Grid</button></div>
            <p class="sbe-hint">Line text up with the grid, then crop the white corners.</p>
          </div>
          <div class="sbe-sec"><b>Crop</b><div class="sbe-row">
            <button data-act="crop" aria-pressed="false">${i('crop')}Crop</button>
            <button class="link" data-act="crop-reset">Reset crop</button></div>
            <p class="sbe-hint" data-crop-size></p>
          </div>
          <div class="sbe-sec"><b>Adjust</b>${sliders}</div>
          <div class="sbe-sec"><b>Colour</b>
            <div class="sbe-seg" role="group" aria-label="Colour mode">
              <button data-mode="color">Original</button><button data-mode="gray">Grayscale</button><button data-mode="bw">Black &amp; white</button></div>
            <label class="sl" data-threshold-row><span>Threshold</span><output data-out="threshold"></output>
              <input type="range" data-k="threshold" min="1" max="254" step="1" aria-label="Black and white threshold"></label>
          </div>
        </div>
        <div class="sbe-foot">
          <button class="link" data-act="reset">Reset</button>
          ${this.page.edited ? `<button class="link" data-act="revert" title="Restore the page as it was scanned or imported">${i('undo')}Undo saved edits</button>` : ''}
          <span class="sp"></span>
          <button data-act="cancel">Cancel</button>
          <button class="primary" data-act="apply">Apply</button>
        </div>
      </div>`;
  }

  // ------------------------------------------------------------ state → view

  _status(text) {
    this.el.querySelector('[data-status]').textContent = text;
  }

  _sync() {
    const e = this.edits;
    for (const input of this.el.querySelectorAll('input[data-k]')) {
      const k = input.dataset.k;
      const v = k === 'threshold' ? e.threshold ?? 128 : e[k];
      if (document.activeElement !== input && this.el.getRootNode().activeElement !== input) input.value = v;
    }
    const fmt = { angle: (v) => `${Number(v).toFixed(1)}°`, threshold: (v) => String(v ?? 128) };
    for (const [k, , , , , f] of SLIDERS) fmt[k] = f;
    for (const out of this.el.querySelectorAll('[data-out]')) {
      const k = out.dataset.out;
      out.textContent = fmt[k](k === 'threshold' ? e.threshold ?? 128 : e[k]);
    }
    const mode = e.threshold !== null ? 'bw' : e.grayscale ? 'gray' : 'color';
    for (const b of this.el.querySelectorAll('[data-mode]')) b.setAttribute('aria-pressed', String(b.dataset.mode === mode));
    this.el.querySelector('[data-threshold-row]').hidden = mode !== 'bw';
    this.el.querySelector('[data-act=flipH]').setAttribute('aria-pressed', String(e.flipH));
    this.el.querySelector('[data-act=flipV]').setAttribute('aria-pressed', String(e.flipV));
    this.el.querySelector('[data-act=crop]').setAttribute('aria-pressed', String(this.cropMode));
    this.el.querySelector('[data-act=grid]').setAttribute('aria-pressed', String(Boolean(this.showGrid)));
    this.gridEl.hidden = !(this.showGrid || this.straightening);
    this.cropEl.hidden = !(this.cropMode || e.crop);
    this.el.querySelector('[data-shade-clip]').hidden = this.cropEl.hidden;
    this.cropEl.style.cursor = this.cropMode ? 'move' : 'default';
    for (const h of this.cropEl.querySelectorAll('i')) h.hidden = !this.cropMode;
    if (this.size) {
      const out = outputSize(this.size.width, this.size.height, e);
      this.el.querySelector('[data-crop-size]').textContent = `Result: ${out.width} × ${out.height} px`;
    }
    for (const b of this.el.querySelectorAll('.sbe-foot button, .sbe-scroll button')) b.disabled = this.busy || (!this.ready && b.dataset.act !== 'cancel');
    this._schedule();
  }

  _schedule() {
    if (this._frame || !this.ready) return;
    this._frame = requestAnimationFrame(() => {
      this._frame = null;
      this._draw();
    });
  }

  /** Draws the full rotated/flipped/toned preview; the crop is shown as an overlay. */
  _draw() {
    const rendered = renderEdits(this.previewSource, { ...this.edits, crop: null });
    if (this.canvas.width !== rendered.width || this.canvas.height !== rendered.height) {
      this.canvas.width = rendered.width;
      this.canvas.height = rendered.height;
    }
    this.canvas.getContext('2d').drawImage(rendered, 0, 0);
    this._layout();
  }

  _layout() {
    if (!this.canvas.width) return;
    const stage = this.el.querySelector('[data-stage]');
    const pad = 56;
    const s = Math.min((stage.clientWidth - pad) / this.canvas.width, (stage.clientHeight - pad) / this.canvas.height);
    this.canvas.style.width = `${Math.max(1, Math.floor(this.canvas.width * s))}px`;
    this.canvas.style.height = `${Math.max(1, Math.floor(this.canvas.height * s))}px`;
    const c = this.edits.crop || { x: 0, y: 0, width: 1, height: 1 };
    const box = { left: `${c.x * 100}%`, top: `${c.y * 100}%`, width: `${c.width * 100}%`, height: `${c.height * 100}%` };
    Object.assign(this.cropEl.style, box);
    Object.assign(this.el.querySelector('[data-shade]').style, box);
  }

  // ------------------------------------------------------------ actions

  _set(patch) {
    this.edits = normalizeEdits({ ...this.edits, ...patch });
    this._sync();
  }

  /** Turns the image a quarter turn as seen on screen, carrying the crop along. */
  _quarter(clockwise) {
    const e = this.edits;
    const mirrored = e.flipH !== e.flipV; // rotation is applied before the flip
    let crop = e.crop;
    if (crop) {
      crop = clockwise
        ? { x: 1 - crop.y - crop.height, y: crop.x, width: crop.height, height: crop.width }
        : { x: crop.y, y: 1 - crop.x - crop.width, width: crop.height, height: crop.width };
    }
    this._set({ rotate: e.rotate + ((clockwise !== mirrored) ? 90 : -90), crop });
  }

  _flip(axis) {
    const e = this.edits;
    const c = e.crop;
    const crop = c && (axis === 'h' ? { ...c, x: 1 - c.x - c.width } : { ...c, y: 1 - c.y - c.height });
    this._set(axis === 'h' ? { flipH: !e.flipH, crop } : { flipV: !e.flipV, crop });
  }

  async _apply() {
    if (this.busy) return;
    // Nothing changed: close without re-encoding the page.
    if (JSON.stringify(normalizeEdits(this.edits)) === JSON.stringify(normalizeEdits(this.initial))) return this.onClose();
    this.busy = true;
    this._status('Applying edits…');
    this._sync();
    try {
      const blob = await editImage(this.blob, this.edits);
      await this.onApply(blob, normalizeEdits(this.edits));
    } catch (err) {
      this.busy = false;
      this._status(err?.message || 'The edits could not be saved.');
      this._sync();
    }
  }

  async _revert() {
    if (this.busy) return;
    this.busy = true;
    this._status('Restoring the original page…');
    this._sync();
    try {
      await this.onRevert();
    } catch (err) {
      this.busy = false;
      this._status(err?.message || 'The page could not be restored.');
      this._sync();
    }
  }

  _bind() {
    const acts = {
      rotl: () => this._quarter(false),
      rotr: () => this._quarter(true),
      flipH: () => this._flip('h'),
      flipV: () => this._flip('v'),
      grid: () => {
        this.showGrid = !this.showGrid;
        this._sync();
      },
      crop: () => {
        this.cropMode = !this.cropMode;
        if (this.cropMode && !this.edits.crop) this.edits.crop = { x: 0.05, y: 0.05, width: 0.9, height: 0.9 };
        this._sync();
      },
      'crop-reset': () => this._set({ crop: null }),
      reset: () => {
        this.edits = { ...this.initial };
        this.cropMode = false;
        this._sync();
      },
      revert: () => this._revert(),
      cancel: () => !this.busy && this.onClose(),
      apply: () => this._apply(),
    };
    this.el.addEventListener('click', (ev) => {
      const b = ev.target.closest('button');
      if (!b || b.disabled) return;
      if (b.dataset.act) acts[b.dataset.act]?.();
      if (b.dataset.nudge) this._set({ angle: Math.round((this.edits.angle + Number(b.dataset.nudge)) * 10) / 10 });
      if (b.dataset.mode) {
        const m = b.dataset.mode;
        this._set({ grayscale: m === 'gray', threshold: m === 'bw' ? this.edits.threshold ?? 160 : null });
      }
    });
    this.el.addEventListener('input', (ev) => {
      const k = ev.target.dataset?.k;
      if (!k) return;
      this._set({ [k]: Number(ev.target.value) });
    });
    // Show the alignment grid while the straighten slider is in use.
    const angle = this.el.querySelector('input[data-k=angle]');
    const on = () => {
      this.straightening = true;
      this._sync();
    };
    const off = () => {
      this.straightening = false;
      this._sync();
    };
    angle.addEventListener('pointerdown', on);
    angle.addEventListener('pointerup', off);
    angle.addEventListener('focus', on);
    angle.addEventListener('blur', off);
    this.el.addEventListener('keydown', (ev) => {
      if (ev.key === 'Escape') {
        ev.stopPropagation();
        if (!this.busy) this.onClose();
      }
      if (ev.key === 'Tab') this._trapFocus(ev);
    });
    this._bindCrop();
  }

  _trapFocus(ev) {
    const items = [...this.el.querySelectorAll('button:not([disabled]),input:not([hidden])')].filter((x) => x.offsetParent !== null);
    if (!items.length) return;
    const active = this.el.getRootNode().activeElement;
    const first = items[0];
    const last = items[items.length - 1];
    if (ev.shiftKey && active === first) {
      ev.preventDefault();
      last.focus();
    } else if (!ev.shiftKey && active === last) {
      ev.preventDefault();
      first.focus();
    }
  }

  /** Dragging the crop box or one of its eight handles. */
  _bindCrop() {
    const MIN = 0.02;
    let drag = null;
    this.cropEl.addEventListener('pointerdown', (ev) => {
      if (!this.cropMode || this.busy) return;
      ev.preventDefault();
      this.cropEl.setPointerCapture(ev.pointerId);
      const rect = this.wrap.getBoundingClientRect();
      drag = { handle: ev.target.dataset.h || 'move', x: ev.clientX, y: ev.clientY, w: rect.width, h: rect.height, start: { ...(this.edits.crop || { x: 0, y: 0, width: 1, height: 1 }) } };
    });
    this.cropEl.addEventListener('pointermove', (ev) => {
      if (!drag) return;
      const dx = (ev.clientX - drag.x) / drag.w;
      const dy = (ev.clientY - drag.y) / drag.h;
      const s = drag.start;
      let { x, y, width, height } = s;
      const hd = drag.handle;
      if (hd === 'move') {
        x = clamp(s.x + dx, 0, 1 - s.width);
        y = clamp(s.y + dy, 0, 1 - s.height);
      } else {
        if (hd.includes('w')) {
          x = clamp(s.x + dx, 0, s.x + s.width - MIN);
          width = s.x + s.width - x;
        }
        if (hd.includes('e')) width = clamp(s.width + dx, MIN, 1 - s.x);
        if (hd.includes('n')) {
          y = clamp(s.y + dy, 0, s.y + s.height - MIN);
          height = s.y + s.height - y;
        }
        if (hd.includes('s')) height = clamp(s.height + dy, MIN, 1 - s.y);
      }
      this.edits.crop = { x, y, width, height };
      this._layout();
    });
    const end = () => {
      if (!drag) return;
      drag = null;
      this._set({ crop: this.edits.crop });
    };
    this.cropEl.addEventListener('pointerup', end);
    this.cropEl.addEventListener('pointercancel', end);
    // Arrow keys move the crop box when it has focus (Shift: resize).
    this.cropEl.tabIndex = 0;
    this.cropEl.setAttribute('aria-label', 'Crop area: arrow keys move it, Shift+arrow keys resize it');
    this.cropEl.addEventListener('keydown', (ev) => {
      if (!this.cropMode || !this.edits.crop) return;
      const d = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[ev.key];
      if (!d) return;
      ev.preventDefault();
      const c = { ...this.edits.crop };
      const step = 0.005;
      if (ev.shiftKey) {
        c.width = clamp(c.width + d[0] * step, MIN, 1 - c.x);
        c.height = clamp(c.height + d[1] * step, MIN, 1 - c.y);
      } else {
        c.x = clamp(c.x + d[0] * step, 0, 1 - c.width);
        c.y = clamp(c.y + d[1] * step, 0, 1 - c.height);
      }
      this._set({ crop: c });
    });
  }
}
