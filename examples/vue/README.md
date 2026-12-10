# ScanBridge + Vue

A Vue 3 (Vite) app that receives the scanned files in your own code and sends them to your API with `fetch`.

```bash
# the API: the Express example
cd ../express && npm install && npm start
# this app
npm install
npm run dev        # http://localhost:5173, /api is proxied to http://localhost:3000
```

You also need [NAPS2](https://www.naps2.com/download) and the [ScanBridge agent](../../docs/installation-windows.md#2-scanbridge-agent-each-users-computer)
on the computer the scanner is connected to.

- [`vite.config.js`](vite.config.js): tells Vue that `scanbridge-scanner` is a web component (`isCustomElement`).
- [`src/main.js`](src/main.js): `import '@scanbridge/client/ui'` registers it.
- [`src/App.vue`](src/App.vue): sets `saveHandler` on the element and listens to `@scanbridge:saved`.

Tested with Vue 3.5, Vite 8 and a CanoScan LiDE 300 (WIA) on Windows 10.
