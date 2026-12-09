"""오늘의 브리핑 closing story: validation, attach, append-only store and schedule window.

Every test uses a brand-new temporary database, never the repository's or production's."""
import datetime as dt
import sys
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
from app.services import market_brief_story as story

KST = story.KST
REPORT = {"date": "2026-12-09", "market": "KOSPI", "target_type": "market",
          "top_up": [{"code": "004310", "name": "현대약품"}], "top_down": [], "active": [{"code": "000660", "name": "SK하이닉스"}]}


def raw(**over):
    base = {
        "headline": "FOMC 경계에 코스피 1.27% 하락", "dek": "반도체 대형주 매도.",
        "story": ["문단 1", "문단 2", "문단 3", "문단 4"],
        "drivers": [{"title": "FOMC 경계", "detail": "설명", "impact": "하락 요인",
                     "sources": [{"publisher": "한국경제", "title": "t", "url": "https://www.hankyung.com/a"}]},
                    {"title": "출처 없는 요인", "detail": "x", "impact": "상승 요인", "sources": []}],
        "flows": "수급", "sectors": [{"name": "제약/바이오", "view": "강세"}],
        "movers": [{"code": "000660", "name": "SK하이닉스", "reason": "반도체 약세"}, {"code": "999999", "name": "없는 종목", "reason": "x"}],
        "global": "해외", "technical": "위치", "tomorrow": [{"when": "10일", "event": "FOMC", "why": "금리"}],
        "watch": [{"signal": "신호", "read": "해석"}],
        "sources": [{"publisher": "연합뉴스", "title": "t2", "url": "https://www.yna.co.kr/b"}],
    }
    base.update(over)
    return base


@pytest.fixture
def fresh(monkeypatch, tmp_path):
    monkeypatch.setattr(story, "TURSO_DATABASE_URL", None)
    monkeypatch.setattr(story, "LOCAL_DB_PATH", tmp_path / "market_briefs.db")
    monkeypatch.setattr(story, "_conn", None)
    story._memo.clear()
    return story


def test_clean_keeps_sourced_drivers_and_known_movers(monkeypatch):
    import app.services.movers as movers
    monkeypatch.setattr(movers, "edition", lambda slot, market="kr": None)
    out = story.clean(raw(), REPORT)
    assert [d["title"] for d in out["drivers"]] == ["FOMC 경계"]
    assert [m["code"] for m in out["movers"]] == ["000660"]
    assert {s["url"] for s in out["sources"]} == {"https://www.yna.co.kr/b", "https://www.hankyung.com/a"}


def test_clean_refuses_unsourced_or_thin_story(monkeypatch):
    import app.services.movers as movers
    monkeypatch.setattr(movers, "edition", lambda slot, market="kr": None)
    with pytest.raises(ValueError):
        story.clean(raw(story=["하나", "둘"]), REPORT)
    with pytest.raises(ValueError):
        story.clean(raw(), REPORT, keep=lambda url: False)


def test_store_is_append_only_and_attach_adds_story(fresh, monkeypatch):
    assert fresh.save("2026-12-09", "KOSPI", {"headline": "첫 기사"}, "opus", "2026-12-09T16:30:00+09:00") is True
    assert fresh.save("2026-12-09", "KOSPI", {"headline": "다른 기사"}, "opus", "2026-12-09T16:40:00+09:00") is False
    fresh._memo.clear()
    assert fresh.get("2026-12-09", "KOSPI")["headline"] == "첫 기사"
    assert fresh.attach(dict(REPORT))["story"]["headline"] == "첫 기사"
    stock = {"date": "2026-12-09", "market": "SAMSUNG", "target_type": "stock"}
    assert "story" not in fresh.attach(stock)
    fresh.log_run("2026-12-09:KOSPI", "started", "test")
    assert [r["event"] for r in fresh.runs_for("2026-12-09:KOSPI")] == ["started"]


def test_tick_only_runs_on_trading_days_inside_the_window(fresh, monkeypatch):
    calls = []
    monkeypatch.setattr(story, "run", lambda day, market, trigger: calls.append((day, market)) or "failed")
    story.tick(dt.datetime(2026, 12, 9, 16, 0, tzinfo=KST))     # before 16:20
    story.tick(dt.datetime(2026, 12, 12, 17, 0, tzinfo=KST))    # Saturday
    assert calls == []
    story.tick(dt.datetime(2026, 12, 9, 17, 0, tzinfo=KST))
    assert calls == [("2026-12-09", "KOSPI"), ("2026-12-09", "KOSDAQ")]
