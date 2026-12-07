import http.server
import threading

import requests
import requests.api

from app.services import connection_reuse


class _Handler(http.server.BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"
    connections: set = set()

    def do_GET(self):  # noqa: N802
        _Handler.connections.add(self.client_address)
        body = (self.headers.get("Cookie") or "-").encode()
        self.send_response(200)
        if self.path == "/set":
            self.send_header("Set-Cookie", "k=v; Path=/")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def log_message(self, *args):
        pass


def test_bare_requests_reuse_connections_but_not_cookies(monkeypatch):
    server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), _Handler)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    monkeypatch.setattr(connection_reuse, "_adapter", None)
    monkeypatch.setattr(requests.api, "request", requests.api.request)
    try:
        connection_reuse.install()
        base = f"http://127.0.0.1:{server.server_address[1]}"
        _Handler.connections.clear()
        assert requests.get(base + "/set", timeout=5).status_code == 200
        for _ in range(4):
            # A cookie set by an earlier call is not sent by a later one, as before.
            assert requests.get(base + "/", timeout=5).text == "-"
        assert len(_Handler.connections) == 1
    finally:
        server.shutdown()
