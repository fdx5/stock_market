"""Response defaults without reading request bodies, credentials or response streams."""

_PRIVATE = ("/admin", "/api/admin", "/api/auth", "/api/member", "/api/my-heatmap", "/api/my-invest", "/api/support")
_HOSTS = {b"kospimap.com", b"www.kospimap.com"}


class SecurityHeaders:
    def __init__(self, app, *, render_tls=False):
        self.app = app
        self.render_tls = render_tls

    async def __call__(self, scope, receive, send):
        if scope["type"] != "http":
            return await self.app(scope, receive, send)

        async def with_defaults(message):
            if message["type"] == "http.response.start":
                headers = list(message.get("headers", ()))
                existing = {key.lower() for key, _ in headers}

                def default(name, value):
                    if name not in existing:
                        headers.append((name, value))

                path = scope["path"]
                default(b"x-content-type-options", b"nosniff")
                default(b"referrer-policy", b"strict-origin-when-cross-origin")
                default(b"permissions-policy", b"camera=(), microphone=(), usb=(), geolocation=(self)")
                host = next((v for k, v in scope.get("headers", ()) if k.lower() == b"host"), b"")
                # Render terminates TLS and redirects HTTP on custom domains.
                # The internal ASGI hop can be HTTP. Do not trust client proxy headers.
                if (self.render_tls or scope.get("scheme") == "https") and host.lower().split(b":", 1)[0] in _HOSTS:
                    default(b"strict-transport-security", b"max-age=31536000")

                media = next((v for k, v in headers if k.lower() == b"content-type"), b"")
                if media.split(b";", 1)[0].strip().lower() in (b"text/html", b"application/xhtml+xml"):
                    policy = b"base-uri 'self'; object-src 'none'"
                    # Only the public market widget is intended for third-party frames.
                    if not path.startswith("/embed/market/"):
                        default(b"x-frame-options", b"SAMEORIGIN")
                        policy += b"; frame-ancestors 'self'"
                    default(b"content-security-policy", policy)

                if b"set-cookie" in existing or any(path == p or path.startswith(p + "/") for p in _PRIVATE):
                    headers = [(k, v) for k, v in headers if k.lower() != b"cache-control"]
                    headers.append((b"cache-control", b"private, no-store"))
                message = {**message, "headers": headers}
            await send(message)

        return await self.app(scope, receive, with_defaults)
