import { useCallback, useState } from 'react';
import ScanBridgeScanner from './ScanBridgeScanner';

type Stored = { name: string; size: number };

export default function App() {
  const [documents, setDocuments] = useState<Stored[]>([]);

  // The scanner hands the finished files to your code: send them however your app does,
  // here with fetch to /api/upload. A thrown error is shown to the user in the scanner.
  const send = useCallback(async (files: File[], { signal }: { signal: AbortSignal }) => {
    const body = new FormData();
    files.forEach((file, i) => body.append(files.length > 1 ? `document[${i}]` : 'document', file));
    const res = await fetch('/api/upload', { method: 'POST', body, signal });
    const data = await res.json();
    if (!res.ok) throw new Error(data?.error?.message ?? `Upload failed (${res.status})`);
    setDocuments((list) => [...list, ...data.files]);
    return data;
  }, []);

  return (
    <main style={{ fontFamily: 'system-ui, sans-serif', maxWidth: 1100, margin: '2rem auto', padding: '0 1rem' }}>
      <h1>Attach scanned documents</h1>
      <ScanBridgeScanner
        simple
        saveLabel="Attach to claim"
        onSave={send}
        style={{ height: 600 }}
      />
      <h2>Attached</h2>
      {documents.length === 0 ? (
        <p>Nothing yet.</p>
      ) : (
        <ul>
          {documents.map((d) => (
            <li key={d.name}>
              {d.name} ({Math.round(d.size / 1024)} KB)
            </li>
          ))}
        </ul>
      )}
    </main>
  );
}
