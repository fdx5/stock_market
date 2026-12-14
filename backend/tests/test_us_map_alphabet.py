"""Every US heatmap draws Alphabet once, as GOOGL."""
import copy

from app.data import nasdaq_composite
from app.services import us_market_map as maps


def _rows():
    def row(code, weight, sector="Communication Services", change=1.0):
        return {"code": code, "name": code, "marcap": weight, "close": 100.0, "change_pct": change, "sector": sector}
    return [row("MSFT", 4.99, "Information Technology"), row("GOOGL", 2.64), row("GOOG", 2.47, change=2.0), row("META", 2.0)]


def test_classes_merge_into_googl_without_touching_the_cached_rows():
    rows = _rows()
    before = copy.deepcopy(rows)
    out = maps.one_alphabet_tile(rows)
    assert [it["code"] for it in out] == ["MSFT", "GOOGL", "META"]
    assert out[1]["marcap"] == 2.64 + 2.47 and out[1]["change_pct"] == 1.0
    assert rows == before


def test_one_class_alone_is_left_as_it_is():
    rows = [it for it in _rows() if it["code"] != "GOOG"]
    assert maps.one_alphabet_tile(rows) is rows


def test_map_endpoints_show_one_tile_and_lists_keep_both(monkeypatch):
    monkeypatch.setattr(maps, "get_sp500_constituents", lambda fresh=False: _rows())
    monkeypatch.setattr(maps, "get_nasdaq100_constituents", lambda fresh=False: _rows())
    monkeypatch.setattr(maps, "recent_listing_tiles", lambda *a, **k: [])
    monkeypatch.setattr(maps, "_skhynix_tile", lambda *a, **k: None)
    for build in (maps.get_sp500_map_with_skhynix, maps.get_nasdaq100_map_with_skhynix):
        assert [it["code"] for it in build()] == ["MSFT", "GOOGL", "META"]
        assert [it["code"] for it in build(3)] == ["MSFT", "GOOGL", "META"]
    assert "GOOG" in [it["code"] for it in maps.get_sp500_map()]
    assert [it["code"] for it in maps.get_us_sector_map("META")["items"]] == ["GOOGL", "META"]
    assert [it["code"] for it in maps.get_us_sector_map("GOOG")["items"]] == ["GOOG", "META"]


def test_composite_roster_picks_googl_even_when_class_c_is_larger():
    rows = [{"symbol": "GOOG", "name": "Alphabet Inc. Class C Capital Stock", "marketCap": "3300"},
            {"symbol": "GOOGL", "name": "Alphabet Inc. Class A Common Stock", "marketCap": "3200"}]
    assert [it["code"] for it in nasdaq_composite.select_roster(rows)] == ["GOOGL"]
