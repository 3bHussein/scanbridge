// Receives the scanned document from <scanbridge-scanner upload-url="/api/upload">.
import { randomUUID } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

export const runtime = 'nodejs';

// In a real app, keep stored documents outside any folder you serve publicly.
const STORAGE = process.env.SCAN_STORAGE || join(process.cwd(), 'storage');
const MAX_BYTES = 25 * 1024 * 1024;

// Recognise the file by its content, not by its name or the browser's claim.
const SIGNATURES: [string, string, number[]][] = [
  ['pdf', 'application/pdf', [0x25, 0x50, 0x44, 0x46]],
  ['jpg', 'image/jpeg', [0xff, 0xd8, 0xff]],
  ['png', 'image/png', [0x89, 0x50, 0x4e, 0x47]],
  ['tiff', 'image/tiff', [0x49, 0x49, 0x2a, 0x00]],
  ['tiff', 'image/tiff', [0x4d, 0x4d, 0x00, 0x2a]],
];

const error = (status: number, code: string, message: string) => Response.json({ error: { code, message } }, { status });

export async function POST(request: Request) {
  const form = await request.formData();
  // Field "document", or "document[0]", "document[1]", … when the user exports several files.
  const files = [...form.entries()]
    .filter(([key, value]) => (key === 'document' || /^document\[\d+\]$/.test(key)) && value instanceof File)
    .map(([, value]) => value as File);
  if (files.length === 0) return error(400, 'NO_FILE', 'No file was uploaded.');

  await mkdir(STORAGE, { recursive: true });
  const stored = [];
  for (const file of files) {
    if (file.size > MAX_BYTES) return error(413, 'TOO_LARGE', `${file.name} is larger than 25 MB.`);
    const bytes = new Uint8Array(await file.arrayBuffer());
    const type = SIGNATURES.find(([, , sig]) => sig.every((b, i) => bytes[i] === b));
    if (!type) return error(415, 'UNSUPPORTED_TYPE', `${file.name} is not a PDF or image.`);
    const name = `${randomUUID()}.${type[0]}`; // never trust the uploaded file name
    await writeFile(join(/*turbopackIgnore: true*/ STORAGE, name), bytes); // runtime path, not a bundled file
    stored.push({ name, originalName: file.name, mimeType: type[1], size: file.size });
  }
  // e.g. await db.document.createMany({ data: stored })
  return Response.json({ files: stored });
}
