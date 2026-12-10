# ScanBridge + Express

A page with the `<scanbridge-scanner>` component and an Express route that stores the scans.

```bash
npm install
npm start          # http://localhost:3000
```

You also need [NAPS2](https://www.naps2.com/download) and the [ScanBridge agent](../../docs/installation-windows.md#2-scanbridge-agent-each-users-computer)
on the computer the scanner is connected to.

- [`public/index.html`](public/index.html): the page. `upload-url="/api/upload"` is all the scanner needs.
- [`server.js`](server.js): receives the multipart upload (field `document`, or `document[0]`, `document[1]`, …),
  checks the file's content (PDF, JPEG, PNG or TIFF), and stores it under a random name in `storage/`.

The React and Vue examples use this server as their API, and it serves the [vanilla example](../vanilla) at `/vanilla/`.

Tested with Express 5, Node 23 and a CanoScan LiDE 300 (WIA) on Windows 10.
