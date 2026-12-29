"""Public design study. One immutable choice per anonymous browser cookie."""
import hashlib
import os
from pathlib import Path
import re
import secrets
import time
from typing import Literal

from fastapi import APIRouter, HTTPException, Request, Response
from fastapi.responses import FileResponse
from pydantic import BaseModel

from app.services import libsql_gate, turso

router = APIRouter()
_GATE = libsql_gate.Gate("design_vote")
_COOKIE = "__Host-design-v3"
_SCHEMA = """
CREATE TABLE IF NOT EXISTS design_ballots_v3 (
    browser_digest TEXT PRIMARY KEY NOT NULL,
    choice TEXT NOT NULL CHECK (choice IN ('A','B','C'))
)
"""
_PAGE = Path(__file__).resolve().parents[1] / "static/design-vote/index.html"
# Short-lived, process-local burst limiter. No address is stored with a ballot.
_salt = secrets.token_bytes(32)
_window = -1
_rates: dict[bytes, int] = {}


@router.get("/design-vote", include_in_schema=False)
def design_vote_page():
    return FileResponse(_PAGE, headers={
        "X-Robots-Tag": "noindex, noarchive",
        "X-Frame-Options": "SAMEORIGIN",
        "Cache-Control": "no-store",
    })


class Ballot(BaseModel):
    choice: Literal["A", "B", "C"]


def _connect():
    url = os.getenv("TURSO_DATABASE_URL")
    if not url:
        # Never accept a ballot into a disposable production filesystem.
        raise HTTPException(503, "투표 저장소 연결을 확인하고 있습니다.")
    return turso.connect(database=url, auth_token=os.getenv("TURSO_AUTH_TOKEN"))


def _limit(request: Request):
    global _window
    now = int(time.monotonic() / 60)
    if now != _window:
        _rates.clear()
        _window = now
    address = request.client.host if request.client else "unknown"
    key = hashlib.blake2s(address.encode(), key=_salt, digest_size=12).digest()
    if _rates.get(key, 0) >= 30:
        raise HTTPException(429, "잠시 뒤 다시 시도해 주세요.")
    _rates[key] = _rates.get(key, 0) + 1


def _poll(request: Request, response: Response, ballot: Ballot | None = None):
    response.headers["Cache-Control"] = "private, no-store"
    response.headers["Vary"] = "Cookie"
    browser = request.cookies.get(_COOKIE, "")
    if not re.fullmatch("[0-9a-f]{64}", browser):
        if ballot is not None:
            raise HTTPException(403, "쿠키를 허용한 뒤 투표 화면을 다시 열어 주세요.")
        browser = secrets.token_hex(32)
        response.set_cookie(_COOKIE, browser, max_age=31536000, path="/",
                            secure=True, httponly=True, samesite="lax")
    digest = hashlib.sha256(browser.encode()).hexdigest()
    with _GATE.hold():
        if ballot is not None:
            _limit(request)
        conn = _connect()
        try:
            conn.execute(_SCHEMA)
            if ballot is not None:
                conn.execute(
                    "INSERT INTO design_ballots_v3 (browser_digest, choice) "
                    "VALUES (?, ?) ON CONFLICT(browser_digest) DO NOTHING",
                    (digest, ballot.choice),
                )
                conn.commit()
            rows = conn.execute(
                "SELECT choice, COUNT(*), MAX(CASE WHEN browser_digest = ? THEN 1 ELSE 0 END) "
                "FROM design_ballots_v3 GROUP BY choice", (digest,),
            ).fetchall()
        finally:
            conn.close()
    counts = dict.fromkeys("ABC", 0)
    selected = None
    for choice, count, mine in rows:
        counts[choice] = count
        if mine:
            selected = choice
    return {"counts": counts, "selected": selected}


@router.get("/api/design-vote")
def totals(request: Request, response: Response):
    return _poll(request, response)


@router.post("/api/design-vote")
def submit(ballot: Ballot, request: Request, response: Response):
    if request.headers.get("origin") not in {"https://kospimap.com", "https://www.kospimap.com"}:
        raise HTTPException(403, "코스피맵 투표 페이지를 이용해 주세요.")
    return _poll(request, response, ballot)
