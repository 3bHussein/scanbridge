# ScanBridge + vanilla JavaScript

A plain HTML form with a **Scan it instead…** button. No framework, no npm, no build step: three static files
and ES modules.

- [`index.html`](index.html): a normal form with `<input type="file" name="document">`, and the scanner in a native
  `<dialog>`. `target-input="#receipt"` makes the scanner's **Use this scan** button put the finished PDF into
  that file input.
- [`app.js`](app.js): `import`s the component from the jsDelivr CDN, opens and closes the dialog, and submits the
  form with `fetch` + `FormData`. The scanned PDF is just a file in the form.

Copy the files into any site. The form posts to `/api/upload`; point `action` at your own upload endpoint.

## Try it

The [Express example](../express) serves this folder at `/vanilla/` and provides `/api/upload`:

```bash
cd ../express && npm install && npm start
# open http://localhost:3000/vanilla/
```

You also need [NAPS2](https://www.naps2.com/download) and the [ScanBridge agent](../../docs/installation-windows.md#2-scanbridge-agent-each-users-computer)
on the computer the scanner is connected to.

Tested in Chrome with a CanoScan LiDE 300 (WIA) on Windows 10.
