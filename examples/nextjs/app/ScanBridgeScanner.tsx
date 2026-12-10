'use client';

// A small React wrapper around the <scanbridge-scanner> web component.
// Copy this file into your app: it loads the component in the browser only (it needs the
// browser's customElements, so it cannot render on the server) and turns its DOM events into
// React props.
import { useEffect, useRef, type CSSProperties } from 'react';

type Detail = Record<string, unknown>;
export type ScannerElement = HTMLElement & {
  getFiles(): Promise<File[]>;
  upload(): Promise<unknown>;
  save(): Promise<unknown>;
  reset(): void;
  saveHandler?: (files: File[], ctx: { signal: AbortSignal; onProgress: (p: { loaded: number; total: number }) => void }) => Promise<unknown>;
};

export type ScanBridgeScannerProps = {
  /** POST the finished document here as multipart/form-data, field "document". */
  uploadUrl?: string;
  csrfToken?: string;
  format?: 'pdf' | 'jpg' | 'png' | 'tiff';
  dpi?: number;
  driver?: 'wia' | 'twain' | 'escl' | 'apple' | 'sane';
  /** Guided layout for non-technical users. */
  simple?: boolean;
  /** Label of a button that hands the files to onSave instead of uploading them itself. */
  saveLabel?: string;
  onSave?: ScannerElement['saveHandler'];
  onUploaded?: (detail: Detail) => void;
  onSaved?: (detail: Detail) => void;
  onError?: (detail: Detail) => void;
  className?: string;
  style?: CSSProperties;
};

export default function ScanBridgeScanner({ uploadUrl, csrfToken, format, dpi, driver, simple, saveLabel, onSave, onUploaded, onSaved, onError, className, style }: ScanBridgeScannerProps) {
  const ref = useRef<ScannerElement>(null);

  useEffect(() => {
    import('@scanbridge/client/ui'); // registers <scanbridge-scanner> once, in the browser
  }, []);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.saveHandler = onSave;
    const on = (name: string, fn?: (d: Detail) => void) => {
      const listener = (e: Event) => fn?.((e as CustomEvent<Detail>).detail);
      el.addEventListener(`scanbridge:${name}`, listener);
      return () => el.removeEventListener(`scanbridge:${name}`, listener);
    };
    const off = [on('uploaded', onUploaded), on('saved', onSaved), on('error', onError)];
    return () => off.forEach((f) => f());
  }, [onSave, onUploaded, onSaved, onError]);

  return (
    <scanbridge-scanner
      ref={ref}
      class={className}
      style={style}
      upload-url={uploadUrl}
      csrf-token={csrfToken}
      format={format}
      dpi={dpi}
      driver={driver}
      simple={simple ? '' : undefined}
      save-label={saveLabel}
    />
  );
}

declare module 'react' {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace JSX {
    interface IntrinsicElements {
      'scanbridge-scanner': React.DetailedHTMLProps<React.HTMLAttributes<ScannerElement>, ScannerElement> & {
        class?: string;
        [attribute: `${string}-${string}`]: string | number | undefined;
        format?: string;
        dpi?: number;
        driver?: string;
        simple?: string;
      };
    }
  }
}
