"""Counts the bytes this server moves on its own outbound HTTP calls, per host.

Render bills "service-initiated" traffic (every call the server makes: market data,
Turso, news, SNS) separately from the responses it sends visitors, and reports it
only as one total. This puts a host name on it. Every `requests` call goes through
HTTPAdapter.send, so one wrapper there sees them all, Turso included.

Counting only: the response is handed back untouched. Wire bytes are what the
response's Content-Length (compressed size) when sent, otherwise what the socket
read; a chunked gzip body without either is counted decompressed (an overstatement).
"""
from __future__ import annotations

import logging
import threading
import time
from urllib.parse import parse_qs, urlsplit

import requests.adapters

log = logging.getLogger("egress_meter")
_lock = threading.Lock()
_by_host: dict[str, list[int]] = {}  # host -> [calls, bytes_out, bytes_in]
_started = time.time()
_installed = False
_new_connections = [0]  # TCP(+TLS) connections opened by urllib3
REPORT_SECONDS = 600


def _note(host: str, sent: int, received: int) -> None:
    with _lock:
        entry = _by_host.setdefault(host, [0, 0, 0])
        entry[0] += 1
        entry[1] += sent
        entry[2] += received


def _key(url: str) -> str:
    """Host plus the first three path segments, and range/interval when given, so a
    host's calls split by endpoint (Yahoo's chart vs quote, 1d vs 1y) without one
    key per symbol."""
    parts = urlsplit(url)
    segments = [s for s in parts.path.split("/") if s][:3]
    key = (parts.hostname or "?") + ("/" + "/".join(segments) if segments else "")
    query = parse_qs(parts.query)
    extra = ",".join(f"{k}={query[k][0]}" for k in ("range", "interval", "perPage") if k in query)
    return key + (f"?{extra}" if extra else "")


def _body_len(body) -> int:
    if body is None:
        return 0
    if isinstance(body, (bytes, bytearray, str)):
        return len(body)
    return 0


def install() -> None:
    global _installed
    if _installed:
        return
    _installed = True
    original = requests.adapters.HTTPAdapter.send

    def send(self, request, stream=False, **kwargs):
        response = original(self, request, stream=stream, **kwargs)
        try:
            host = _key(request.url)
            sent = _body_len(request.body) + len(request.url) + 300
            received = 0
            # Content-Length is the size on the wire (compressed when the body is);
            # len(content) is after decompression and overstated gzip hosts ~4x.
            length = int(response.headers.get("Content-Length") or 0)
            if length or stream:
                received = length
            else:
                body = response.content  # requests reads it anyway when not streaming
                try:
                    received = int(response.raw.tell()) or len(body or b"")
                except Exception:
                    received = len(body or b"")
            received += 300
            _note(host, sent, received)
        except Exception:
            pass
        return response

    requests.adapters.HTTPAdapter.send = send

    import urllib3.connectionpool as pools

    for cls in (pools.HTTPConnectionPool, pools.HTTPSConnectionPool):
        opener = cls._new_conn

        def counted(self, _opener=opener):
            with _lock:
                _new_connections[0] += 1
            return _opener(self)

        cls._new_conn = counted
    threading.Thread(target=_report_loop, name="egress-meter", daemon=True).start()


def snapshot(top: int = 25) -> dict:
    with _lock:
        rows = sorted(_by_host.items(), key=lambda kv: kv[1][1] + kv[1][2], reverse=True)
    hours = max((time.time() - _started) / 3600, 1 / 60)
    return {
        "since_hours": round(hours, 2),
        "total_mb": round(sum(v[1] + v[2] for _, v in rows) / 1e6, 1),
        "calls": sum(v[0] for _, v in rows),
        "new_connections": _new_connections[0],
        "hosts": [
            {"host": h, "calls": v[0], "out_mb": round(v[1] / 1e6, 2), "in_mb": round(v[2] / 1e6, 2),
             "mb_per_hour": round((v[1] + v[2]) / 1e6 / hours, 1)}
            for h, v in rows[:top]
        ],
    }


def _report_loop() -> None:
    while True:
        time.sleep(REPORT_SECONDS)
        try:
            snap = snapshot(25)
            # print, not the logger: the app's own loggers are not shown in Render's log view.
            print("egress_meter", snap["since_hours"], "h", snap["total_mb"], "MB",
                  snap["calls"], "calls", snap["new_connections"], "new_connections:",
                  "; ".join(f"{r['host']} {r['calls']}x out {r['out_mb']} in {r['in_mb']} MB"
                            for r in snap["hosts"]), flush=True)
        except Exception:
            pass
