"""
SemesterVerse – Local Development Server
Serves static frontend files and delegates /api/* requests to api/index.py
so local behavior matches Vercel Serverless Functions identically.
"""

import http.server
import json
import os
import socketserver
from pathlib import Path

from api.index import (
    get_health_payload,
    handle_extract_material,
    handle_fetch_url,
    handle_generate_content,
)

BASE_DIR = Path(__file__).resolve().parent


class SemesterVerseHandler(http.server.SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=str(BASE_DIR), **kwargs)

    def send_json(self, code, payload):
        raw = json.dumps(payload).encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(raw)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(raw)

    def read_json(self):
        length = int(self.headers.get("Content-Length", "0"))
        if length <= 0:
            return {}
        return json.loads(self.rfile.read(length).decode("utf-8"))

    def do_GET(self):
        if self.path.startswith("/api/health"):
            self.send_json(200, get_health_payload())
            return
        super().do_GET()

    def do_POST(self):
        try:
            payload = self.read_json()
        except Exception:
            self.send_json(400, {"error": "Invalid JSON body"})
            return

        if self.path.startswith("/api/fetch-url"):
            code, res = handle_fetch_url(payload)
            self.send_json(code, res)
            return
        if self.path.startswith("/api/ai/extract-material") or self.path.startswith("/api/ai/extract-syllabus"):
            code, res = handle_extract_material(payload)
            self.send_json(code, res)
            return
        if self.path.startswith("/api/ai/generate-content"):
            code, res = handle_generate_content(payload)
            self.send_json(code, res)
            return
        self.send_json(404, {"error": "Unknown API endpoint"})


class ReusableTCPServer(socketserver.TCPServer):
    allow_reuse_address = True


if __name__ == "__main__":
    port = int(os.environ.get("PORT", "8000"))
    with ReusableTCPServer(("127.0.0.1", port), SemesterVerseHandler) as httpd:
        print(f"SemesterVerse server running at http://127.0.0.1:{port}/login.html")
        try:
            httpd.serve_forever()
        except KeyboardInterrupt:
            print("\nShutting down SemesterVerse server.")
