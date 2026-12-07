"""KRX regular-session prices, kept apart from every after-hours print.

Naver's realtime feed (polling.finance.naver.com) reports one `closePrice` per stock.
From 16:00 KST that field becomes the KRX after-hours single-price print (시간외 단일가),
and every daily series Naver publishes (fchart, siseJson, the trend table's
`closingPrice`) is the KRX+NXT integrated close, which is NXT's last 20:00 trade.
Neither is the official close other sites quote: on 2026-12-02 Samsung Electronics
closed at 195,500 (+1.19%) on KRX, while this site printed 192,000 (-0.62%) — the NXT
evening price — as that day's close, so a rising day read as a falling one.

This module supplies the official numbers:

* `regular_closes(day, codes)` — that day's KRX 15:30 close per code. Daum Finance's
  quote endpoint carries it as `regularTradePrice` (100 codes a request); a close seen
  in Naver's own feed before 16:00 is remembered too, so a Daum outage still leaves
  every name the server watched through the close.
* `daily_history(code, years)` — KRX-only daily OHLCV (Daum's day table), the frame the
  price chart, the 일별 시세 table, indicators and the forecast batch are built on.

Only public price data is requested; nothing about visitors is sent.
"""

from __future__ import annotations

import datetime as dt
import logging
import threading
import time
from collections import OrderedDict
from concurrent.futures import ThreadPoolExecutor
from zoneinfo import ZoneInfo

import pandas as pd
import requests

log = logging.getLogger(__name__)
KST = ZoneInfo("Asia/Seoul")
DAUM = "https://finance.daum.net"
HEADERS = {
    "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36",
    "Referer": "https://finance.daum.net/",
}
CHUNK = 100
FAIL_BACKOFF_SECONDS = 600
HISTORY_PAGE = 500

_lock = threading.Lock()
_closes: dict[str, dict[str, float]] = {}  # "YYYY-MM-DD" -> code -> KRX close
_failed_at = 0.0


def _symbol(code: str) -> str:
    return f"A{code}"


def remember(day: str, code: str, close: float) -> None:
    """Record a KRX close seen before the after-hours session moved the feed."""
    if close and close > 0:
        with _lock:
            _closes.setdefault(day, {})[code] = float(close)
            for stale in [d for d in _closes if d < day][:-3]:
                _closes.pop(stale, None)


def _daum_quotes(codes: list[str]) -> list[dict]:
    response = requests.get(f"{DAUM}/api/quotes", params={"symbolCodes": ",".join(_symbol(c) for c in codes)},
                            headers=HEADERS, timeout=6)
    response.raise_for_status()
    rows = response.json()
    if not isinstance(rows, list):
        raise ValueError("unexpected Daum quote payload")
    return rows


def regular_closes(day: str, codes: list[str]) -> dict[str, float]:
    """KRX 15:30 closes of `day` for `codes`; codes it cannot confirm are left out."""
    global _failed_at
    with _lock:
        known = dict(_closes.get(day) or {})
    missing = [c for c in dict.fromkeys(codes) if c not in known]
    if missing and time.time() - _failed_at > FAIL_BACKOFF_SECONDS:
        chunks = [missing[i:i + CHUNK] for i in range(0, len(missing), CHUNK)]
        try:
            with ThreadPoolExecutor(max_workers=min(4, len(chunks))) as pool:
                for rows in pool.map(_daum_quotes, chunks):
                    for row in rows:
                        code = str(row.get("symbolCode") or "")[1:]
                        price = row.get("regularTradePrice") or (
                            row.get("tradePrice") if row.get("marketStatus") not in ("AFTER_MARKET", "PRE_MARKET") else None)
                        if code and price and str(row.get("date") or "")[:10] == day:
                            remember(day, code, float(price))
                        elif (code and str(row.get("date") or "")[:10] > day and not row.get("accTradeVolume")
                              and row.get("prevClosingPrice")):
                            # From 07:00 Daum rolls to the new day before any KRX trade;
                            # its previous close is then `day`'s official close.
                            remember(day, code, float(row["prevClosingPrice"]))
        except Exception as exc:  # noqa: BLE001 - fall back to what Naver showed before 16:00
            _failed_at = time.time()
            log.warning("krx_regular: Daum quotes unavailable (%s)", type(exc).__name__)
        with _lock:
            known = dict(_closes.get(day) or {})
    return {c: known[c] for c in codes if c in known}


# Past daily bars do not change, so a code's history is fetched in full once and
# then topped up with only its newest rows. Daum's day table is verbose (~0.5KB a
# row): a full year was ~140KB per call, and the boards, maps and charts asked for
# hundreds of codes every 15 minutes — the largest share of this server's outbound
# traffic. A top-up is TAIL_ROWS rows (~5KB). The stored frame is raw (unadjusted),
# so back-adjustment still runs over the merged series exactly as before.
TAIL_ROWS = 10
HISTORY_FULL_REFRESH_SECONDS = 24 * 3600
HISTORY_CACHE_MAX = 1000
_history: "OrderedDict[str, tuple[int, float, pd.DataFrame]]" = OrderedDict()  # code -> (rows covered, fetched at, raw frame)
_history_lock = threading.Lock()


def _fetch_raw(code: str, need: int) -> pd.DataFrame:
    """The newest `need` raw daily rows (date/open/high/low/close/volume/base), oldest first."""
    per_page = min(need, HISTORY_PAGE)
    pages = max(1, -(-need // per_page))
    rows: list[dict] = []
    for page in range(1, pages + 1):
        response = requests.get(
            f"{DAUM}/api/quote/{_symbol(code)}/days",
            params={"symbolCode": _symbol(code), "page": page, "perPage": per_page, "pagination": "true"},
            headers={**HEADERS, "Referer": f"{DAUM}/quotes/{_symbol(code)}"}, timeout=8)
        response.raise_for_status()
        payload = response.json()
        batch = payload.get("data") or []
        rows.extend(batch)
        if len(batch) < per_page or page >= int(payload.get("totalPages") or page):
            break
    frame = pd.DataFrame([
        {"date": str(r["date"])[:10], "open": float(r.get("openingPrice") or r["tradePrice"]),
         "high": float(r.get("highPrice") or r["tradePrice"]), "low": float(r.get("lowPrice") or r["tradePrice"]),
         "close": float(r["tradePrice"]), "volume": int(r.get("accTradeVolume") or 0),
         # The reference price; older rows omit it but still carry the change from it.
         "base": float(r.get("prevClosingPrice") or (float(r["tradePrice"]) - float(r["changePrice"])
                                                      if r.get("changePrice") is not None else 0))}
        for r in rows if r.get("tradePrice")
    ])
    if frame.empty:
        return frame
    return frame.drop_duplicates("date").sort_values("date").reset_index(drop=True)


def _raw_history(code: str, need: int) -> pd.DataFrame:
    now = time.time()
    with _history_lock:
        entry = _history.get(code)
    if entry is not None and entry[0] >= need and now - entry[1] < HISTORY_FULL_REFRESH_SECONDS:
        covered, fetched_at, cached = entry
        tail = _fetch_raw(code, TAIL_ROWS)
        # Merge only when the top-up overlaps what is stored; a longer gap than
        # TAIL_ROWS sessions falls through to a full fetch.
        if not tail.empty and not cached.empty and tail["date"].iloc[0] <= cached["date"].iloc[-1]:
            merged = pd.concat([cached[cached["date"] < tail["date"].iloc[0]], tail], ignore_index=True)
            merged = merged.tail(covered).reset_index(drop=True)
            with _history_lock:
                _history[code] = (covered, fetched_at, merged)
                _history.move_to_end(code)
            return merged
    covered = max(need, entry[0] if entry is not None else 0)
    frame = _fetch_raw(code, covered)
    if not frame.empty:
        with _history_lock:
            _history[code] = (covered, now, frame)
            _history.move_to_end(code)
            while len(_history) > HISTORY_CACHE_MAX:
                _history.popitem(last=False)
    return frame


def daily_history(code: str, years: int) -> pd.DataFrame:
    """KRX-only daily bars (date/open/high/low/close/volume), oldest first."""
    asked = int(years * 250) + 20
    # Whole pages, as the table has always been read: a 3-year chart asked for 770
    # rows and drew all 1,000 that its two 500-row pages returned.
    per_page = min(asked, HISTORY_PAGE)
    need = per_page * max(1, -(-asked // per_page))
    frame = _raw_history(code, need)
    if frame.empty:
        raise ValueError(f"no KRX daily rows for {code}")
    # Back-adjusting the longer stored series and then cutting it is the same as
    # adjusting the cut: a bar's factor depends only on the bars after it.
    frame = _adjusted(frame).tail(need).reset_index(drop=True)
    today = dt.datetime.now(KST).date().isoformat()
    # The newest row is today's live session while KRX is open; the chart wants it.
    with _lock:
        close = (_closes.get(today) or {}).get(code)
    if close and frame.iloc[-1]["date"] == today:
        frame.loc[frame.index[-1], "close"] = close
    return frame[["date", "open", "high", "low", "close", "volume"]]


def _adjusted(frame: pd.DataFrame) -> pd.DataFrame:
    """Back-adjust for splits, bonus issues and rights (수정주가), as Naver's chart is.

    Daum's day table is raw. On the day a corporate action takes effect KRX sets that
    day's reference price (`prevClosingPrice`) to the adjusted previous close, so
    reference / previous raw close is the factor every earlier bar is scaled by. A
    plain trading day has a factor of exactly 1 (cash dividends do not move it)."""
    closes, bases = frame["close"].tolist(), frame["base"].tolist()
    factor = [1.0] * len(frame)
    running = 1.0
    for i in range(len(frame) - 1, 0, -1):
        prev, base = closes[i - 1], bases[i]
        if prev > 0 and base > 0 and abs(base / prev - 1) > 0.002:
            running *= base / prev
        factor[i - 1] = running
    out = frame.copy()
    for column in ("open", "high", "low", "close"):
        out[column] = [round(v * f, 2) for v, f in zip(out[column], factor)]
    out["volume"] = [int(round(v / f)) if f else v for v, f in zip(out["volume"], factor)]
    return out
