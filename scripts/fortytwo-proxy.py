#!/usr/bin/env python3
"""Local OpenAI-compatible adapter for FortyTwo.
Tirion sends a `reasoning` object; FortyTwo accepts only `reasoning_effort`.
This proxy strips/translates that field and forwards to api.fortytwo.network.
Auth header is passed through untouched (Muse surrogate); nothing is logged
except method/path/status. No bodies, no credentials in logs.
"""
import json, os, sys, urllib.request, urllib.error
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

UPSTREAM = "https://api.fortytwo.network"

class H(BaseHTTPRequestHandler):
    def log_message(self, *a): pass
    def _handle(self, method):
        length = int(self.headers.get("Content-Length") or 0)
        raw = self.rfile.read(length) if length else b""
        if raw and self.path.endswith("/chat/completions"):
            try:
                body = json.loads(raw)
                r = body.pop("reasoning", None)
                if isinstance(r, dict) and r.get("effort") and "reasoning_effort" not in body:
                    body["reasoning_effort"] = r["effort"]
                # FortyTwo rejects some OpenAI-only fields outright
                for k in ("reasoning_summary",):
                    body.pop(k, None)
                raw = json.dumps(body).encode()
            except Exception:
                pass
        headers = {"Content-Type": "application/json"}
        auth = self.headers.get("Authorization")
        if auth: headers["Authorization"] = auth
        req = urllib.request.Request(UPSTREAM + self.path, data=raw if method=="POST" else None,
                                     headers=headers, method=method)
        try:
            with urllib.request.urlopen(req, timeout=600) as resp:
                self.send_response(resp.status)
                self.send_header("Content-Type", resp.headers.get("Content-Type","application/json"))
                self.send_header("Connection", "close")
                self.end_headers()
                while True:
                    chunk = resp.read1(65536) if hasattr(resp, "read1") else resp.read(65536)
                    if not chunk: break
                    self.wfile.write(chunk); self.wfile.flush()
                print(method, self.path, resp.status, flush=True)
        except urllib.error.HTTPError as e:
            data = e.read()
            self.send_response(e.code)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(data)))
            self.end_headers(); self.wfile.write(data)
            print(method, self.path, e.code, data[:300], flush=True)
        except Exception as e:
            msg = json.dumps({"error":{"message":str(e)}}).encode()
            self.send_response(502); self.send_header("Content-Length",str(len(msg))); self.end_headers(); self.wfile.write(msg)
            print(method, self.path, "ERR", e, flush=True)
    def do_GET(self): self._handle("GET")
    def do_POST(self): self._handle("POST")

if __name__ == "__main__":
    port = int(sys.argv[1]) if len(sys.argv)>1 else 8791
    ThreadingHTTPServer(("127.0.0.1", port), H).serve_forever()
