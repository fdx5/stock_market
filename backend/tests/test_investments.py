"""No production connections. Use an isolated, new in-memory SQLite store."""
import base64
import os
import sqlite3
import sys
from datetime import datetime
from pathlib import Path
from uuid import uuid4

import pytest
from cryptography.hazmat.primitives.ciphers.aead import AESGCM
from pydantic import ValidationError

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
from app.routers import investments as api
from app.services import investment_history as store


def test_sessions():
    for at, phase in (("08:01","pre"),("08:52","closed"),("09:30","regular"),("17:30","post"),("20:01","closed")):
        assert api.sessions(datetime.fromisoformat("2026-12-30T"+at+":00+09:00"))["KR"] == phase
    assert api.sessions(datetime.fromisoformat("2027-01-02T11:10:00+09:00"))["KR"] == "closed"
    assert api.sessions(datetime.fromisoformat("2026-12-30T10:30:00-05:00"))["US"] == "regular"


def test_quotes():
    q = dict(close=100,previous_close=90,quote_time=100,extended_time=110,extended_price=120,session="post")
    assert api.normalize("US",dict(q,previous_confirmed=False))["previous"] is None
    assert api.normalize("US",q)["price"] == 120
    assert api.normalize("US",q)["previous"] == 90
    assert api.normalize("US",dict(q,session="pre"))["previous"] == 100
    assert api.normalize("US",dict(q,extended_time=80))["price"] == 100
    assert api.normalize("US",dict(q,currency="EUR")) is None
    assert api.normalize("KR",dict(q,close=0)) is None
    assert api.normalize("KR",dict(q,extended_headline=True))["price"] == 100


def test_rejects_unrelated_data():
    for code in ["?", "A/B", "A..B", "A&b", "11"]:
        with pytest.raises(ValidationError):
            api.Symbol(market="US",code=code)
    with pytest.raises(ValidationError):
        api.Symbol(market="KR",code="005930",qty="4")
    assert api.Symbol(market="KR",code="0126Z0")


def test_anonymous_history(monkeypatch):
    db = sqlite3.connect(":memory:")
    monkeypatch.setattr(store.page_view_store, "_with_connection", lambda f:f(db))
    monkeypatch.setattr(store,"_ready",None)
    monkeypatch.setattr(store.my_heatmap_store,"classify_client",lambda ua,bot:("automation" if bot else "human", []))
    monkeypatch.setenv("INVESTMENT_HISTORY_KEY",os.urandom(32).hex())
    a=dict(event_id=uuid4(),owner=uuid4(),session=uuid4(),action="visit",counts=[1,0,0,0],
           automated=False,source="internal",device="desktop")
    visit=api.Event(**a)
    for _ in range(2):
        store.record(visit,"")
    store.record(api.Event(**dict(a,event_id=uuid4(),automated=True)),"")
    e=api.Event(**dict(a,event_id=uuid4(),action="snapshot",consent=True,
                       details=[dict(code="005930",market="KR",avg="123456.75",pct=2.17,at=123456789)]))
    assert store.record(e,"")["ok"]
    row=db.execute("SELECT owner,protected_data FROM investment_events WHERE action='snapshot'").fetchone()
    assert row[0]!=str(a["owner"]) and "123456.75" not in row[1]
    blob=base64.urlsafe_b64decode(row[1][3:])
    decoded=AESGCM(store._key()).decrypt(blob[:12],blob[12:],(str(e.event_id)+":"+row[0]).encode())
    assert b"123456.75" in decoded and b"2.17" in decoded
    stats=store.stats(7)
    assert stats["visits"]==[1,1,1,1] and len(stats["traffic"])==2
    assert stats["mix"][0]==1 and len(stats["recent"])==2 and "123456.75" not in str(stats)
    monkeypatch.delenv("INVESTMENT_HISTORY_KEY")
    monkeypatch.delenv("AUDIENCE_HMAC_KEY",raising=False)
    assert not store.record(e,"")["ok"]

def test_fx_without_symbols(monkeypatch):
    with pytest.raises(ValidationError):
        api.Symbols(items=[])
    with pytest.raises(ValidationError):
        api.Symbols(items=[], fx=True, cash="100")
    monkeypatch.setattr(api, "_fx", lambda: {"rate": 1350.25, "at": 123})
    reply = api.quotes(api.Symbols(items=[], fx=True))
    assert reply["quotes"] == {} and reply["fx"]["rate"] == 1350.25
