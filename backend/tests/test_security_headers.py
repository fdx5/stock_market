"""In-memory ASGI checks. Never import the application or initialize a database."""
import asyncio
import unittest
from importlib.util import module_from_spec, spec_from_file_location
from pathlib import Path

spec = spec_from_file_location("security_headers", Path(__file__).parents[1] / "app/security_headers.py")
policy = module_from_spec(spec)
spec.loader.exec_module(policy)


def simulate(path="/market-bubbles", media=b"text/html; charset=utf-8", extra=(),
             scheme="https", host=b"kospimap.com", enabled=True, render_tls=False):
    messages = []

    async def record(message):
        messages.append(message)

    async def sample(scope, receive, send):
        await send({"type": "http.response.start", "status": 200,
                    "headers": [(b"content-type", media), *extra]})
        await send({"type": "http.response.body", "body": b"a", "more_body": True})
        await send({"type": "http.response.body", "body": b"b"})

    app = policy.SecurityHeaders(sample, render_tls=render_tls) if enabled else sample
    asyncio.run(app({"type": "http", "path": path, "scheme": scheme,
                     "headers": [(b"host", host)]}, None, record))
    return messages


def headers(*args, **kwargs):
    return dict(simulate(*args, **kwargs)[0]["headers"])


class ResponseTests(unittest.TestCase):
    def test_document(self):
        h = headers()
        self.assertEqual(h[b"x-content-type-options"], b"nosniff")
        self.assertEqual(h[b"x-frame-options"], b"SAMEORIGIN")
        self.assertEqual(h[b"referrer-policy"], b"strict-origin-when-cross-origin")
        self.assertIn(b"camera=()", h[b"permissions-policy"])
        self.assertIn(b"frame-ancestors 'self'", h[b"content-security-policy"])

    def test_widget(self):
        h = headers("/embed/market/kospi")
        self.assertNotIn(b"x-frame-options", h)
        self.assertEqual(h[b"content-security-policy"], b"base-uri 'self'; object-src 'none'")

    def test_transport(self):
        key = b"strict-transport-security"
        self.assertEqual(headers()[key], b"max-age=31536000")
        self.assertNotIn(key, headers(scheme="http"))
        self.assertNotIn(key, headers(host=b"localhost:5377"))

    def test_render_tls_termination(self):
        key = b"strict-transport-security"
        self.assertEqual(headers(scheme="http", render_tls=True)[key], b"max-age=31536000")
        self.assertNotIn(key, headers(scheme="http", render_tls=True, host=b"localhost"))

    def test_private_cache(self):
        for path in ("/admin", "/api/admin/example", "/api/support", "/api/my-heatmap/"):
            h = headers(path, extra=[(b"cache-control", b"public")])
            self.assertEqual(h[b"cache-control"], b"private, no-store")

    def test_cookie_response(self):
        h = headers(extra=[(b"set-cookie", b"")])
        self.assertEqual(h[b"cache-control"], b"private, no-store")

    def test_public_cache(self):
        h = headers("/img/a.webp", b"image/webp", [(b"cache-control", b"public, max-age=600")])
        self.assertEqual(h[b"cache-control"], b"public, max-age=600")
        self.assertNotIn(b"content-security-policy", h)

    def test_route_policy_preserved(self):
        custom = [(b"content-security-policy", b"default-src 'none'"), (b"referrer-policy", b"no-referrer")]
        h = simulate(extra=custom)[0]["headers"]
        for key, value in custom:
            self.assertEqual([v for k, v in h if k == key], [value])

    def test_stream_preserved(self):
        self.assertEqual(simulate()[1:], simulate(enabled=False)[1:])


if __name__ == "__main__":
    unittest.main()
