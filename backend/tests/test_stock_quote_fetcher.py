from __future__ import annotations

import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from app.data import stock_quote_fetcher as fetcher  # noqa: E402
from app.data.stock_quote_fetcher import _quote_from_data  # noqa: E402


def _payload(status: str = "PREOPEN") -> dict:
    return {
        "itemCode": "005930",
        "stockName": "삼성전자",
        "marketStatus": status,
        "closePriceRaw": "250500",
        "compareToPreviousClosePriceRaw": "0",
        "fluctuationsRatioRaw": "0.00",
        "marketValueFullRaw": "1495426000000000",
        "accumulatedTradingVolumeRaw": "",
        "accumulatedTradingValueRaw": "",
        "openPriceRaw": "0",
        "highPriceRaw": "0",
        "lowPriceRaw": "0",
        "overMarketPriceInfo": {
            "tradingSessionType": "PRE_MARKET",
            "overPrice": "255,000",
            "compareToPreviousClosePrice": "4,500",
            "fluctuationsRatio": "1.80",
            "accumulatedTradingVolumeRaw": "1318174",
            "accumulatedTradingValueRaw": "335277000000",
        },
    }


def test_pre_market_headline_is_the_nxt_print_before_krx_opens():
    quote = _quote_from_data(_payload())

    # 08:00-08:50 Naver's regular row is reset to a flat previous close; the NXT
    # pre-market print is the live price, against that previous close.
    assert quote["close"] == 255000 and quote["change"] == 4500 and quote["change_pct"] == 1.8
    assert quote["session"] == "pre" and quote["quote_source"] == "naver_nxt"
    assert quote["regular_close"] == 250500 and quote["extended_headline"] is True
    assert quote["extended_price"] == 255000 and quote["extended_change_pct"] == 1.8
    assert quote["volume"] == 1_318_174 and quote["turnover"] == 335_277_000_000


def test_regular_market_does_not_mix_in_nxt_fields():
    payload = _payload("OPEN")
    payload["accumulatedTradingVolumeRaw"] = "777"
    payload["accumulatedTradingValueRaw"] = "888000"

    quote = _quote_from_data(payload)

    assert quote["close"] == 250500
    assert quote["volume"] == 777
    assert quote["turnover"] == 888000


def test_after_market_headline_is_nxt_with_the_krx_close_kept_apart():
    payload = _payload("CLOSE")
    payload["localTradedAt"] = "2026-11-04T15:30:00+09:00"
    payload["accumulatedTradingValueRaw"] = "9912345"
    payload["compareToPreviousClosePriceRaw"] = "5000"
    payload["fluctuationsRatioRaw"] = "2.04"
    payload["overMarketPriceInfo"].update({
        "tradingSessionType": "AFTER_MARKET", "overMarketStatus": "CLOSE",
        "localTradedAt": "2026-11-04T20:00:00+09:00", "overPrice": "248,000",
    })
    quote = _quote_from_data(payload)
    # Headline: NXT 248,000 against the previous KRX close 245,500 (the whole day).
    assert quote["regular_turnover"] == 9912345
    assert quote["turnover"] == 335277000000
    assert quote["regular_quote_time"] == fetcher.datetime.fromisoformat(payload["localTradedAt"]).timestamp()
    assert quote["close"] == 248000 and quote["change_pct"] == 1.02
    assert quote["regular_close"] == 250500 and quote["regular_change_pct"] == 2.04
    assert quote["quote_source"] == "naver_nxt" and quote["session"] == "post"
    assert quote["extended_price"] == 248000 and quote["extended_change_pct"] == -1.0
    assert quote["extended_time"] == fetcher.datetime.fromisoformat("2026-11-04T20:00:00+09:00").timestamp()


def test_krx_single_price_after_16_is_corrected_to_the_official_close(monkeypatch):
    payload = _payload("OPEN")
    payload.update(closePriceRaw="200500", compareToPreviousClosePriceRaw="5000", fluctuationsRatioRaw="2.56",
                   localTradedAt="2026-12-03T16:17:06+09:00", marketSessionType="afterMarket",
                   marketValueFullRaw="1172178860904000")
    payload["overMarketPriceInfo"] = None
    monkeypatch.setattr(fetcher.krx_regular, "regular_closes", lambda day, codes: {"005930": 201000.0})
    quote = fetcher._parse_rows([payload])["005930"]
    # Headline: the after-hours single price against the previous close; the
    # official 15:30 close is kept as the regular session.
    assert (quote["close"], quote["change"], quote["change_pct"]) == (200500.0, 5000.0, 2.56)
    assert (quote["regular_close"], quote["regular_change_pct"]) == (201000.0, 2.81)
    assert quote["extended_venue"] == "KRX" and quote["extended_price"] == 200500
    assert quote["extended_change_pct"] == -0.25
    assert quote["regular_turnover"] is None and quote["regular_quote_time"] is None


def test_bad_row_does_not_discard_the_rest_of_a_quote_batch(monkeypatch):
    class Response:
        def raise_for_status(self): pass
        def json(self): return {"datas": [{"itemCode": "BAD"}, _payload()]}
    monkeypatch.setattr(fetcher.requests, "get", lambda *args, **kwargs: Response())
    result = fetcher._fetch_quotes_chunk(["BAD", "005930"])
    assert list(result) == ["005930"]
    assert result["005930"]["close"] == 255000


def test_overnight_preopen_keeps_previous_nxt_close(monkeypatch):
    """07:40 KST: NXT block reset to PREOPEN at the KRX close; headline is NXT's 20:00 print."""
    from app.data import stock_quote_fetcher as f
    monkeypatch.setattr(f.krx_regular, "regular_closes", lambda day, codes: {"005930": 188800.0})
    row = {
        "itemCode": "005930", "stockName": "삼성전자",
        "closePriceRaw": "190900", "compareToPreviousClosePriceRaw": "-10100",
        "fluctuationsRatioRaw": "-5.02", "marketValueFullRaw": "1116000000000000",
        "accumulatedTradingVolumeRaw": "26062392", "marketStatus": "CLOSE",
        "marketSessionType": "afterMarket", "localTradedAt": "2026-12-04T20:00:00+09:00",
        "overMarketPriceInfo": {"tradingSessionType": "", "overMarketStatus": "PREOPEN",
                                "overPrice": "188,800",
                                "localTradedAt": "2026-12-07T07:40:31+09:00"},
    }
    q = f._parse_rows([row])["005930"]
    assert q["close"] == 190900.0
    assert q["change_pct"] == -5.02
    assert q["regular_close"] == 188800.0
    assert q["extended_venue"] == "NXT"
    assert q["extended_headline"] is True
    assert q["volume"] == 26062392


def test_equal_after_hours_price_never_supplies_a_regular_timestamp():
    data = _payload("CLOSE")
    data.update(localTradedAt="2026-12-30T20:00:00+09:00", marketSessionType="afterMarket",
                accumulatedTradingValueRaw="1800", integratedPriceInfo={"accumulatedTradingValueRaw": "2130"})
    data["overMarketPriceInfo"].update(tradingSessionType="AFTER_MARKET", accumulatedTradingValueRaw="330")
    q = _quote_from_data(data, official_close=250500)
    assert q["regular_trade_date"] == "2026-12-30"
    assert q["regular_quote_time"] is None and q["regular_turnover"] is None
    assert q["integrated_turnover"] == 2130 and q["turnover"] == 330
    del data["integratedPriceInfo"]
    assert _quote_from_data(data)["integrated_turnover"] is None
    data["overMarketPriceInfo"] = None
    assert _quote_from_data(data)["integrated_turnover"] == 1800
