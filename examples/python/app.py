"""Run the local ScanBridge upload example with python app.py."""

import os
import re
from pathlib import Path
from uuid import uuid4

from flask import Flask, jsonify, request
from werkzeug.exceptions import BadRequest, RequestEntityTooLarge

FILE_LIMIT = 25 * 1024 * 1024
SIGNATURES = (
    (b"%PDF-", "pdf", "application/pdf"),
    (b"\xff\xd8\xff", "jpg", "image/jpeg"),
    (b"\x89PNG\r\n\x1a\n", "png", "image/png"),
    (b"II*\x00", "tiff", "image/tiff"),
    (b"MM\x00*", "tiff", "image/tiff"),
)

app = Flask(__name__)
app.config.update(
    MAX_CONTENT_LENGTH=64 * 1024 * 1024,
    MAX_FORM_PARTS=20,
    SCAN_STORAGE=Path(__file__).resolve().parent / "storage",
)


def upload_error(status, code, message):
    return jsonify(error={"code": code, "message": message}), status


@app.errorhandler(RequestEntityTooLarge)
def too_large(_error):
    return upload_error(413, "UPLOAD_LIMIT", "Use up to 20 parts and 64 MiB per request.")


@app.errorhandler(BadRequest)
def malformed_upload(_error):
    return upload_error(400, "BAD_UPLOAD", "The multipart request is malformed.")


@app.get("/")
def scanner():
    return """<!doctype html>
<html lang="en">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>ScanBridge Flask example</title>
<h1>ScanBridge Flask example</h1>
<scanbridge-scanner upload-url="/api/upload" style="height:640px"></scanbridge-scanner>
<script type="module" src="https://cdn.jsdelivr.net/gh/tahir242/scanbridge@v1.2.0/js/src/scanbridge-ui.js"></script>
</html>"""


@app.post("/api/upload")
def upload():
    if request.mimetype != "multipart/form-data":
        return upload_error(415, "BAD_CONTENT_TYPE", "Send a multipart/form-data request.")

    documents = [
        file for field, file in request.files.items(multi=True)
        if re.fullmatch(r"document(?:\[\d+\])?", field) and file.filename
    ]
    if not documents:
        return upload_error(400, "NO_FILE", "No document was uploaded.")

    validated = []
    for file in documents:
        file.stream.seek(0, os.SEEK_END)
        size = file.stream.tell()
        file.stream.seek(0)
        if size > FILE_LIMIT:
            return upload_error(413, "FILE_TOO_LARGE", "Each document must be at most 25 MiB.")
        header = file.stream.read(8)
        detected = next(
            ((extension, mime) for signature, extension, mime in SIGNATURES
             if header.startswith(signature)),
            None,
        )
        if detected is None:
            return upload_error(415, "UNSUPPORTED_TYPE", "Upload a PDF, JPEG, PNG or TIFF.")
        file.stream.seek(0)
        validated.append((file, size, *detected))

    storage = Path(app.config["SCAN_STORAGE"])
    written = []
    saved = []
    try:
        storage.mkdir(parents=True, exist_ok=True)
        for file, size, extension, mime in validated:
            path = storage / f"{uuid4().hex}.{extension}"
            with path.open("xb") as destination:
                written.append(path)
                file.save(destination)
            saved.append({
                "name": path.name,
                "originalName": file.filename,
                "mimeType": mime,
                "size": size,
            })
    except OSError:
        app.logger.exception("Could not store upload")
        for path in written:
            try:
                path.unlink(missing_ok=True)
            except OSError:
                app.logger.exception("Could not remove incomplete upload")
        return upload_error(500, "STORAGE_ERROR", "The upload could not be stored.")

    return jsonify(files=saved)


if __name__ == "__main__":
    app.run(host="127.0.0.1", port=3000)
