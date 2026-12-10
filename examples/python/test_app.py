from io import BytesIO
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest import TestCase
from unittest.mock import patch

from app import app


class UploadTest(TestCase):
    def setUp(self):
        directory = TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.storage = Path(directory.name)
        settings = patch.dict(app.config, TESTING=True, SCAN_STORAGE=self.storage)
        settings.start()
        self.addCleanup(settings.stop)
        self.client = app.test_client()

    def test_indexed_upload_uses_content_and_private_storage(self):
        pdf = b"%PDF-1.7\n"
        jpeg = b"\xff\xd8\xff"
        response = self.client.post("/api/upload", data={
            "document[0]": (BytesIO(pdf), "../scan.txt"),
            "document[1]": (BytesIO(jpeg), "scan.jpg"),
        })
        self.assertEqual(response.status_code, 200)
        files = response.json["files"]
        self.assertEqual([Path(item["name"]).suffix for item in files], [".pdf", ".jpg"])
        self.assertEqual((self.storage / files[0]["name"]).read_bytes(), pdf)
        self.assertEqual((self.storage / files[1]["name"]).read_bytes(), jpeg)
        self.assertEqual(self.client.get("/storage/" + files[0]["name"]).status_code, 404)

    def test_renamed_text_file_rejects_entire_batch(self):
        response = self.client.post("/api/upload", data={
            "document[0]": (BytesIO(b"%PDF-1.7\n"), "scan.pdf"),
            "document[1]": (BytesIO(b"not a PDF"), "fake.pdf"),
        })
        self.assertEqual(response.status_code, 415)
        self.assertEqual(response.json["error"]["code"], "UNSUPPORTED_TYPE")
        self.assertEqual(list(self.storage.iterdir()), [])

    def test_missing_document_and_size_limit(self):
        missing = self.client.post("/api/upload", data={
            "unrelated": (BytesIO(b"%PDF-1.7\n"), "scan.pdf"),
        })
        self.assertEqual(missing.status_code, 400)
        with patch("app.FILE_LIMIT", 8):
            too_large = self.client.post("/api/upload", data={
                "document": (BytesIO(b"%PDF-1.7\n"), "scan.pdf"),
            })
        self.assertEqual(too_large.status_code, 413)
        self.assertEqual(too_large.json["error"]["code"], "FILE_TOO_LARGE")
