# ScanBridge with Flask

This example serves the scanner component and stores completed uploads on a loopback-only Flask server. Scanning happens in the browser using the local ScanBridge agent.

From this directory, create and activate a Python virtual environment, then run:

```bash
python -m pip install -r requirements.txt
python app.py
```

Open http://127.0.0.1:3000/. Scan a page or import a PDF in the component, then send it to the server. Check that a randomly named file appears under `storage/`. To test the upload endpoint without the scanner or the component:

```bash
curl -F 'document=@sample.pdf' http://127.0.0.1:3000/api/upload
curl -F 'document=@notes.txt;filename=renamed.pdf;type=application/pdf' \
  http://127.0.0.1:3000/api/upload
```

The second request should return HTTP 415. The endpoint also accepts indexed fields such as `document[0]` and `document[1]`. Each file is limited to 25 MiB, with a 64 MiB total request cap and at most 20 multipart parts.

Keep stored scans outside public static directories. This is a local example. File signatures identify the format and do not validate the entire file. Production deployments need application authentication and a document-validation policy.

Run the upload regression checks locally with `python -m unittest -v`.
