"""Reject discontinued 3D property services before API, CDN and SPA routing."""
import posixpath
import re

from starlette.responses import PlainTextResponse
from starlette.types import ASGIApp, Receive, Scope, Send

_ROOTS = ("/realestate-map", "/drone-explore", "/walk", "/drive",
          "/api/realestate", "/api/drone", "/api/vworld", "/geo/realestate",
          "/making/drone-view.html", "/making/3d-view.html")
_OLD_ASSET = re.compile(
    r"/assets/(?:[^/]+/)*(?:droneexplorepage|realestatemappage|complexhologram|"
    r"drone[a-z]*worker|walkpage|drivegamepage)-"
)


class RetiredRoutes:
    def __init__(self, app: ASGIApp):
        self.app = app

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] in ("http", "websocket"):
            path = posixpath.normpath("/" + scope["path"].lstrip("/")).lower()
            if any(path == root or path.startswith(root + "/") for root in _ROOTS) or _OLD_ASSET.match(path):
                if scope["type"] == "websocket":
                    await send({"type": "websocket.close", "code": 1008})
                    return
                response = PlainTextResponse(
                    "서비스가 종료되었습니다.", status_code=410,
                    headers={"Cache-Control": "no-store", "X-Robots-Tag": "noindex"},
                )
                await response(scope, receive, send)
                return
        await self.app(scope, receive, send)
