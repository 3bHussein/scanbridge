# ScanBridge + React

A React (Vite) app that receives the scanned files in your own code and sends them to your API with `fetch`.

```bash
# the API: the Express example
cd ../express && npm install && npm start
# this app
npm install
npm run dev        # http://localhost:5173, /api is proxied to http://localhost:3000
```

You also need [NAPS2](https://www.naps2.com/download) and the [ScanBridge agent](../../docs/installation-windows.md#2-scanbridge-agent-each-users-computer)
on the computer the scanner is connected to.

- [`src/ScanBridgeScanner.tsx`](src/ScanBridgeScanner.tsx): a typed wrapper for the web component. Copy it into your app.
- [`src/App.tsx`](src/App.tsx): `simple` layout and a `saveLabel="Attach to claim"` button. `onSave` gets
  `File[]`; whatever it throws is shown to the user. Use `uploadUrl` instead to let the scanner upload by itself.

Tested with React 19, Vite 8 and a CanoScan LiDE 300 (WIA) on Windows 10.
