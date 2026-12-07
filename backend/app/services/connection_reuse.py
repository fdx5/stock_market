"""Keeps TCP/TLS connections open across the module-level `requests.get/post` calls.

About 115 call sites use `requests.get(...)` directly. Each of those builds a fresh
Session, opens a new TCP connection and a new TLS handshake, and closes it after
one response. At ~12 outbound calls a second (12-07) the handshakes alone were
most of what Render bills as service-initiated traffic (~106MB/h, which counts only
bytes this server sends): a ClientHello, key exchange and ACKs per call, against a
few hundred bytes of actual request.

`requests.api.request` is replaced by the same thing it did before — a fresh Session
per call, so cookies, redirects and headers behave exactly as they did — except that
the Session is given one shared HTTPAdapter, whose connection pool keeps idle
connections to each host and hands them to the next call. The session is not closed
afterwards (closing it would close the shared pool); there is nothing else to free.
"""
from __future__ import annotations

import requests
import requests.api
from requests.adapters import HTTPAdapter

# Hosts kept in the pool, and idle connections kept per host. Beyond that a request
# still succeeds; its connection is simply not kept (pool_block=False), as before.
POOL_HOSTS = 64
POOL_PER_HOST = 16

_adapter: HTTPAdapter | None = None
_original_request = requests.api.request


def _request(method, url, **kwargs):
    session = requests.Session()
    session.mount("https://", _adapter)
    session.mount("http://", _adapter)
    return session.request(method=method, url=url, **kwargs)


def install() -> None:
    global _adapter
    if _adapter is not None:
        return
    _adapter = HTTPAdapter(pool_connections=POOL_HOSTS, pool_maxsize=POOL_PER_HOST)
    requests.api.request = _request
