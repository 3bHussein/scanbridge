'use client';

import { useState } from 'react';
import ScanBridgeScanner from './ScanBridgeScanner';

type Stored = { name: string; size: number };

export default function Page() {
  const [saved, setSaved] = useState<Stored[]>([]);

  return (
    <main style={{ fontFamily: 'system-ui, sans-serif', maxWidth: 1100, margin: '2rem auto', padding: '0 1rem' }}>
      <h1>Scan a document</h1>
      <p>
        Scan, edit the pages, then press <b>Save to application</b>. The PDF is posted to <code>/api/upload</code>, a
        Next.js route handler.
      </p>

      <ScanBridgeScanner
        uploadUrl="/api/upload"
        format="pdf"
        dpi={200}
        style={{ height: 640 }}
        onUploaded={(detail) => setSaved(((detail.response as { files?: Stored[] })?.files) ?? [])}
      />

      {saved.length > 0 && (
        <p role="status" style={{ color: '#1f8a4c' }}>
          Saved on the server: {saved.map((f) => `${f.name} (${f.size} bytes)`).join(', ')}
        </p>
      )}
    </main>
  );
}
