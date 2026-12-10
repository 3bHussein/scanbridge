// ScanBridge + Express: a page with the scanner, and an upload route that stores the scans.
//
//   npm install
//   npm start            → http://localhost:3000
//
// The scanning itself happens in the browser, through the ScanBridge agent on the user's
// computer. This server only receives the finished file, like any other file upload.
import express from 'express';
import multer from 'multer';
import { randomUUID } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
// In a real app, keep stored documents outside any folder you serve publicly.
const storage = process.env.SCAN_STORAGE || join(here, 'storage');
const port = Number(process.env.PORT || 3000);
mkdirSync(storage, { recursive: true });

const app = express();

// The <scanbridge-scanner> component, served from the installed npm package.
app.use('/scanbridge', express.static(join(here, 'node_modules/@scanbridge/client/src')));
app.use(express.static(join(here, 'public')));
// The vanilla JavaScript example (../vanilla), at http://localhost:3000/vanilla/
app.use('/vanilla', express.static(join(here, '../vanilla')));

// Files arrive as multipart/form-data in the field "document" ("document[0]", "document[1]", …
// when the user exports several files). Keep them in memory, check them, then store them.
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 25 * 1024 * 1024, files: 20 } });

// Recognise the file by its content, not by its name or the browser's claim.
const SIGNATURES = [
  ['pdf', 'application/pdf', [0x25, 0x50, 0x44, 0x46]],
  ['jpg', 'image/jpeg', [0xff, 0xd8, 0xff]],
  ['png', 'image/png', [0x89, 0x50, 0x4e, 0x47]],
  ['tiff', 'image/tiff', [0x49, 0x49, 0x2a, 0x00]],
  ['tiff', 'image/tiff', [0x4d, 0x4d, 0x00, 0x2a]],
];
const detect = (buf) => SIGNATURES.find(([, , sig]) => sig.every((b, i) => buf[i] === b));

app.post('/api/upload', upload.any(), (req, res) => {
  const files = (req.files || []).filter((f) => f.fieldname === 'document' || /^document\[\d+\]$/.test(f.fieldname));
  if (files.length === 0) return res.status(400).json({ error: { code: 'NO_FILE', message: 'No file was uploaded.' } });

  const stored = [];
  for (const file of files) {
    const type = detect(file.buffer);
    if (!type) return res.status(415).json({ error: { code: 'UNSUPPORTED_TYPE', message: `${file.originalname} is not a PDF or image.` } });
    const name = `${randomUUID()}.${type[0]}`; // never trust the uploaded file name
    writeFileSync(join(storage, name), file.buffer);
    stored.push({ name, originalName: file.originalname, mimeType: type[1], size: file.size });
  }
  // e.g. INSERT INTO documents (path, mime, size) VALUES (...)
  console.log('stored', stored.map((f) => `${f.name} (${f.size} bytes)`).join(', '));
  res.json({ files: stored });
});

// Multer errors (too large, too many files) as JSON, which the component shows as a message.
app.use((err, req, res, next) => {
  if (err instanceof multer.MulterError) return res.status(413).json({ error: { code: err.code, message: err.message } });
  next(err);
});

app.listen(port, '127.0.0.1', () => console.log(`ScanBridge Express example on http://localhost:${port}`));
