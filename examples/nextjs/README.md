# ScanBridge + Next.js

A Next.js (App Router) page with the scanner, and a route handler that stores the scans.

```bash
npm install
npm run dev        # http://localhost:3000
```

You also need [NAPS2](https://www.naps2.com/download) and the [ScanBridge agent](../../docs/installation-windows.md#2-scanbridge-agent-each-users-computer)
on the computer the scanner is connected to.

- [`app/ScanBridgeScanner.tsx`](app/ScanBridgeScanner.tsx): a typed React wrapper you can copy into your app. It loads
  the web component in the browser only (it cannot render on the server) and turns its events into props
  (`onUploaded`, `onSaved`, `onError`, `onSave`).
- [`app/page.tsx`](app/page.tsx): `<ScanBridgeScanner uploadUrl="/api/upload" />`.
- [`app/api/upload/route.ts`](app/api/upload/route.ts): reads `request.formData()`, checks the file's content and
  stores it under a random name in `storage/`.

`next.config.mjs` only sets `turbopack.root` because this example links `@scanbridge/client` from `../../js`.

Tested with Next.js 16 (`next build` + `next start`), React 19 and a CanoScan LiDE 300 (WIA) on Windows 10.
