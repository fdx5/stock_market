"""The public poll must never use a configured store in tests."""
import sqlite3
from unittest.mock import patch

from fastapi import FastAPI
from fastapi.testclient import TestClient

from app.routers import design_vote


def test_design_vote():
    app = FastAPI()
    app.include_router(design_vote.router)
    origin = "https://kospimap.com"
    url = "/api/design-vote"
    uri = "file:design-vote-isolated?mode=memory&cache=shared"

    def connect():
        return sqlite3.connect(uri, uri=True)

    hold = connect()
    try:
        with patch.object(design_vote, "_connect", connect):
            first = TestClient(app, base_url=origin)
            second = TestClient(app, base_url=origin)

            def vote(client, value, site=origin):
                return client.post(url, headers={"Origin": site}, json={"choice": value})

            assert vote(first, "A").status_code == 403
            empty = first.get(url)
            assert empty.json()["selected"] is None
            assert "no-store" in empty.headers["cache-control"]
            assert vote(first, "A", "https://example.org").status_code == 403
            assert vote(first, "X").status_code == 422
            assert vote(first, "B").json()["selected"] == "B"
            assert vote(first, "A").json()["counts"] == {"A": 0, "B": 1, "C": 0}
            assert second.get(url).json()["selected"] is None
            assert vote(second, "C").json()["counts"] == {"A": 0, "B": 1, "C": 1}
            assert first.get(url).json()["selected"] == "B"
    finally:
        hold.close()
