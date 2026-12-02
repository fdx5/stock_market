"""Movers captions: one stock, why it moved, its own page, within each network's length."""
import datetime as dt
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[2]))
from scripts import movers_social as ms, social_publish as sp  # noqa: E402

DAY = dt.date(2026, 12, 2)


def stock(code, name, pct, turnover, reason, theme="전선"):
    return {"code": code, "name": name, "change_pct": pct, "turnover_100m": turnover, "reason": reason, "theme": theme,
            "direction": "up" if pct > 0 else "down"}


DATA = {"headline": "전선주 강세", "social_hook": "훅", "hashtags": ["전선주"], "themes": [], "stocks": [
    stock("0053F0", "티앤이코리아", 30.0, 9000, "뚜렷한 뉴스 없이 30% 올랐다. 거래대금은 491억원이다.", "급등"),
    stock("006340", "대원전선", 28.89, 2463, "대원전선은 전력선과 통신선을 생산하는 코스피 상장 전선업체다. 미국 하원의 BAAJA 법안 통과로 "
          "미국 전력 인프라 투자 확대 기대가 커지면서 전선주 대장주 격으로 매수세가 몰렸다. 거래대금은 2463억원이다."),
    stock("024840", "KBI메탈", 29.85, 467, "KBI메탈은 전선을 만드는 기업이다. 전선 관련주가 강세를 보였다."),
    stock("114090", "GKL", -9.1, 300, "규제로 급락했다.", "카지노")]}


def test_lead_is_the_most_traded_stock_with_a_reason():
    out = ms.captions(DAY, "movers_noon", DATA, sp.caption_fits)
    for service, text in out.items():
        assert text.startswith("대원전선 +28.89%, 왜 올랐나\n") and sp.caption_fits(service, text)
        assert "/stock/006340?" in text and f"utm_campaign=movers_noon-20261202" in text
        assert "BAAJA" in text and "생산하는" not in text and "거래대금" not in text


def test_codes_without_a_stock_page_link_to_the_list():
    assert "/movers/2026-12-02/1230?" in ms.stock_link("threads", DAY, "movers_noon", DATA["stocks"][0])


def test_marker_finds_the_same_edition_under_another_first_line(monkeypatch):
    node = {"id": "1", "text": "다른 종목 +1%, 왜 올랐나\nhttps://kospimap.com/stock/1?utm_campaign=movers_noon-20261202", "status": "sent"}
    monkeypatch.setattr(sp, "buffer", lambda *a, **k: {"posts": {"edges": [{"node": node}]}})
    assert sp.post_status("c", "첫 줄", "utm_campaign=movers_noon-20261202")["id"] == "1"
    assert sp.post_status("c", "첫 줄", "utm_campaign=movers_close-20261202") is None
