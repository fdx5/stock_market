"""Theme pages are built only from indexed editions, and only when there is enough of them."""
from app.services import mover_themes, movers


def entry(code, day, pct, theme="로봇", label="16:00"):
    return {"code": code, "name": f"종목{code}", "market": "kr", "slot": f"{day}T{label}+09:00", "edition": day, "slot_label": label,
            "slot_name": "", "path": f"/movers/{day}/{label.replace(':', '')}", "change_pct": pct, "reason": "이유 <b>", "theme": theme,
            "limit": "", "direction": "up", "news": [{"title": "기사", "url": "https://example.com/1"}]}


def test_theme_needs_enough_stocks_and_days(monkeypatch):
    rows = [entry(str(i), "2026-12-01", 5.0 + i) for i in range(4)]
    monkeypatch.setattr(movers, "all_entries", lambda *_a, **_k: rows)
    assert mover_themes.theme("robot") is None and mover_themes.catalog() == []
    rows += [entry("0", "2026-12-02", 9.0, "휴머노이드로봇"), entry("0", "2026-12-02", 3.0, label="09:20")]
    data = mover_themes.theme("robot")
    assert [d["day"] for d in data["days"]] == ["2026-12-02", "2026-12-01"]
    assert [s["change_pct"] for s in data["days"][0]["stocks"]] == [9.0]
    assert data["stocks"][0]["code"] == "0" and data["stocks"][0]["days"] == 2
    page = mover_themes.render_content(data)
    assert "이유 &lt;b&gt;" in page and 'href="/stock/0"' in page
    assert mover_themes.sitemap() == [("/themes/robot", "2026-12-02")]
    assert mover_themes.theme("unknown") is None
