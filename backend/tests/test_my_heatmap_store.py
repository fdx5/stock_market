"""/my-heatmap usage records on a brand-new temporary DB only."""
import uuid

from fastapi import FastAPI
from fastapi.testclient import TestClient

from app.routers import my_heatmap as router_module
from app.services import my_heatmap_store as store
from app.services import page_view_store as pvs

CHROME = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36"


def _temp_db(monkeypatch, tmp_path):
    monkeypatch.setattr(pvs, "TURSO_DATABASE_URL", "", raising=False)
    monkeypatch.setattr(pvs, "LOCAL_DB_PATH", tmp_path / "pv.db")
    monkeypatch.setattr(pvs, "_conn", None)
    monkeypatch.setattr(store, "_ready_conn", None)
    monkeypatch.setattr(store, "_cache", {})
    monkeypatch.setattr(store, "_stock_names", lambda: {"005930": "삼성전자", "AAPL": "애플"})
    monkeypatch.setattr(router_module, "_last_sync", {})


def _client():
    app = FastAPI()
    app.include_router(router_module.router, prefix="/api/my-heatmap")
    return TestClient(app)


def test_visit_classification_keeps_evidence(monkeypatch, tmp_path):
    _temp_db(monkeypatch, tmp_path)
    client = _client()
    sid = str(uuid.uuid4())
    base = {"session_id": sid, "owner_id": str(uuid.uuid4())}
    assert client.post("/api/my-heatmap/visit", json={**base, "from_path": "/map", "attribution": {
        "utm_source": "threads", "utm_medium": "social", "utm_campaign": "close-20261210", "landing_path": "/map"}},
        headers={"user-agent": CHROME}).json()["ok"]
    client.post("/api/my-heatmap/visit", json={**base, "referrer": "https://www.google.com/"},
                headers={"user-agent": "Mozilla/5.0 (compatible; Googlebot/2.1)"})
    client.post("/api/my-heatmap/visit", json={**base, "automated": True}, headers={"user-agent": CHROME})
    client.post("/api/my-heatmap/visit", json={**base, "navigation": "reload"},
                headers={"user-agent": "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 Chrome/88.0 Safari/537.36"})

    stats = store.admin_stats(7)
    classes = {c["class"]: c["views"] for c in stats["classes"]}
    assert classes == {"human": 1, "automation": 1, "declared_bot": 1, "suspected": 1}
    rows = {r["class"]: r for r in stats["recent"]}
    assert rows["human"]["arrival"] == "internal" and rows["human"]["from_path"] == "/map"
    assert rows["human"]["source_kind"] in ("sns_auto", "sns_tagged") and rows["human"]["source_platform"] == "threads"
    assert any("Googlebot" in e for e in rows["declared_bot"]["evidence"])
    assert any("webdriver" in e for e in rows["automation"]["evidence"])
    assert any("구형 Chrome" in e for e in rows["suspected"]["evidence"])
    # Summary figures count people only.
    assert [a["arrival"] for a in stats["arrivals"]] == ["internal"]


def test_sync_is_append_only_and_tracks_holdings(monkeypatch, tmp_path):
    _temp_db(monkeypatch, tmp_path)
    monkeypatch.setattr(router_module, "SYNC_MIN_INTERVAL", 0.0)
    client = _client()
    owner, sid = str(uuid.uuid4()), str(uuid.uuid4())

    def sync(heatmaps):
        return client.post("/api/my-heatmap/sync", json={"session_id": sid, "owner_id": owner, "heatmaps": heatmaps},
                           headers={"user-agent": CHROME}).json()

    kr = {"id": "hm_a", "name": "반도체", "index": "kospi", "codes": ["005930", "005930", "bad", "000660"]}
    us = {"id": "hm_b", "name": "빅테크", "index": "nasdaq100", "codes": ["AAPL", "msft"]}
    assert sync([kr, us])["ok"]
    sync([kr, us])  # unchanged → nothing appended
    sync([{**kr, "codes": ["005930"]}])  # update one, delete the other

    def rows(conn):
        return conn.execute("SELECT heatmap_id, action, codes FROM my_heatmap_snapshots ORDER BY id").fetchall()
    assert store._with(rows) == [("hm_a", "create", "005930,000660"), ("hm_b", "create", "AAPL,MSFT"),
                                 ("hm_a", "update", "005930"), ("hm_b", "delete", "")]
    stats = store.admin_stats(7)
    assert stats["holdings"] == {"devices": 1, "heatmaps": 1, "stocks": 1, "deleted_in_period": 1}
    assert stats["top_stocks"][0] == {"market": "kr", "code": "005930", "name": "삼성전자", "devices": 1}
    assert stats["heatmaps"][0]["codes"] == [{"code": "005930", "name": "삼성전자"}]


def test_sync_rejects_bad_payloads(monkeypatch, tmp_path):
    _temp_db(monkeypatch, tmp_path)
    client = _client()
    good = {"session_id": str(uuid.uuid4()), "owner_id": str(uuid.uuid4())}
    assert client.post("/api/my-heatmap/sync", json={**good, "heatmaps": [
        {"id": "x", "name": "a", "index": "nyse", "codes": []}]}).status_code == 422
    assert client.post("/api/my-heatmap/sync", json={**good, "owner_id": "me", "heatmaps": []}).status_code == 422
    assert client.post("/api/my-heatmap/visit", json={"session_id": "abc"}).status_code == 422
