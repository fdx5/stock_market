"""The NASDAQ Composite's 500 largest listings, for the /nasdaq-map treemap. Read-only.

Slickcharts publishes the Nasdaq-100 and the S&P 500 but not the Composite — some
3,300 common stocks. Nasdaq's own stock screener answers every NASDAQ-listed security
in one request, with market cap and sector, which is everything a roster needs. Prices
on the map never come from it: like the other US maps, the live quote is overlaid from
the batched Yahoo endpoint, so a tile here and the same stock's tile on /sp500-map can't
disagree.

The screener also lists preferred shares, warrants, units, notes and every share class
of a company separately (GOOGL and GOOG each report Alphabet's whole market cap). Those
are dropped or collapsed, or Alphabet would take two tiles of a company's size each.

If the screener is unreachable (it sits behind a CDN that may refuse a data-centre IP),
the roster falls back to the snapshot bundled in nasdaq_composite_roster.json — the
composition of the top 500 moves slowly, and the prices never come from it anyway.
"""
from __future__ import annotations

import json
import logging
import re
from pathlib import Path

import requests

from app.data import us_live_quotes, yahoo_bulk_quote
from app.data.us_index_fetcher import _NON_SP500_SECTORS, _get_sp500_sectors, _merge_quote
from app.services.cache import cache

logger = logging.getLogger(__name__)

SCREENER_URL = "https://api.nasdaq.com/api/screener/stocks"
ROSTER_FILE = Path(__file__).with_name("nasdaq_composite_roster.json")
ROSTER_SIZE = 500
TTL_ROSTER_SECONDS = 6 * 3600
TTL_QUOTES_SECONDS = 4
_HEADERS = {
    "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36",
    "Accept": "application/json, text/plain, */*",
    "Origin": "https://www.nasdaq.com",
    "Referer": "https://www.nasdaq.com/",
}

# Nasdaq's own sector names, mapped onto the GICS names every other US surface on the
# site uses. Used only when the S&P 500 map has no sector for the name.
_SECTOR = {
    "Technology": "Information Technology",
    "Telecommunications": "Communication Services",
    "Finance": "Financials",
    "Basic Materials": "Materials",
    "Health Care": "Health Care",
    "Consumer Discretionary": "Consumer Discretionary",
    "Consumer Staples": "Consumer Staples",
    "Industrials": "Industrials",
    "Energy": "Energy",
    "Utilities": "Utilities",
    "Real Estate": "Real Estate",
}

_NOT_COMMON = re.compile(r"%|\bPreferred\b|\bWarrants?\b|\bUnits?\b|\bRights?\b|\bNotes? due\b|\bDebentures?\b|\bSubordinated\b", re.I)
_CLASS_TAIL = re.compile(
    r"\s*[,-]?\s*(Class [A-Z]\b.*|Series [A-Z]\b.*|Common Stock.*|Common Shares.*|Ordinary Shares?.*|"
    r"American Depositary.*|Capital Stock.*|Subordinate Voting.*|Depositary Shares?.*|New York Registry.*)$",
    re.I,
)


def clean_name(name: str) -> str:
    name = re.sub(r"\s+", " ", str(name or "")).strip()
    short = _CLASS_TAIL.sub("", name).strip(" ,-")
    return short or name


def _company_key(name: str) -> str:
    return re.sub(r"[^a-z0-9]", "", re.sub(r"\b(inc|corp|corporation|ltd|plc|holdings?|co|n\.?v|s\.?a)\b\.?", "", clean_name(name).lower()))


def _number(value) -> float:
    try:
        return float(str(value).replace("$", "").replace(",", "").replace("%", "").strip() or 0)
    except (TypeError, ValueError):
        return 0.0


def select_roster(rows: list[dict], size: int = ROSTER_SIZE) -> list[dict]:
    """Common stocks only, one listing per company, largest first."""
    picked: list[dict] = []
    seen_codes: set[str] = set()
    seen_companies: set[str] = set()
    # Alphabet is always the GOOGL tile, also on a day class C is worth a little more.
    if any(str(row.get("symbol") or "").strip().upper() == "GOOGL" and _number(row.get("marketCap")) > 0 for row in rows):
        rows = [row for row in rows if str(row.get("symbol") or "").strip().upper() != "GOOG"]
    for row in sorted(rows, key=lambda r: _number(r.get("marketCap")), reverse=True):
        code = str(row.get("symbol") or "").strip().upper()
        name = str(row.get("name") or "").strip()
        cap = _number(row.get("marketCap"))
        if not code or not name or cap <= 0 or not re.fullmatch(r"[A-Z][A-Z0-9.]{0,9}", code):
            continue
        if _NOT_COMMON.search(name) or code in seen_codes:
            continue
        company = _company_key(name)
        if company and company in seen_companies:
            continue
        seen_codes.add(code)
        if company:
            seen_companies.add(company)
        picked.append({"code": code, "name": clean_name(name), "cap": cap, "nasdaq_sector": str(row.get("sector") or ""),
                       # The screener's own regular-session print: a fallback only,
                       # for a name the live overlay has not answered for yet.
                       "close": _number(row.get("lastsale")), "change": _number(row.get("netchange")),
                       "change_pct": _number(row.get("pctchange"))})
        if len(picked) >= size:
            break
    return picked


def _fetch_screener() -> list[dict]:
    resp = requests.get(SCREENER_URL, params={"tableonly": "true", "exchange": "NASDAQ", "limit": "10000", "download": "true"},
                        headers=_HEADERS, timeout=12)
    resp.raise_for_status()
    rows = ((resp.json() or {}).get("data") or {}).get("rows") or []
    roster = select_roster(rows)
    if len(roster) < ROSTER_SIZE * 0.9:
        raise RuntimeError(f"NASDAQ screener answered {len(roster)} usable rows")
    return roster


def _bundled() -> list[dict]:
    return json.loads(ROSTER_FILE.read_text(encoding="utf-8"))


def _with_weights(roster: list[dict]) -> list[dict]:
    sectors = _get_sp500_sectors_safe()
    total = sum(item["cap"] for item in roster) or 1.0
    out = []
    for item in roster:
        sector = sectors.get(item["code"]) or _NON_SP500_SECTORS.get(item["code"]) or _SECTOR.get(item.get("nasdaq_sector") or "", "Other")
        out.append({
            "code": item["code"], "name": item["name"],
            # Share of the 500's combined capitalization, in percent — the same unit
            # the other US maps' index weights use, so the treemap sizes them alike.
            "marcap": item["cap"] / total * 100,
            "marcap_usd": item["cap"],
            "close": item.get("close") or 0.0, "change": item.get("change") or 0.0,
            "change_pct": item.get("change_pct") or 0.0,
            "sector": sector,
        })
    return out


def _get_sp500_sectors_safe() -> dict[str, str]:
    try:
        return _get_sp500_sectors()
    except Exception:
        return {}


def _load_roster() -> list[dict]:
    try:
        roster = _fetch_screener()
    except Exception as exc:
        logger.warning("NASDAQ screener unavailable, using the bundled roster: %s", exc)
        roster = _bundled()
    return _with_weights(roster)


def roster() -> list[dict]:
    return cache.get_or_set("nasdaq_composite:roster:v1", TTL_ROSTER_SECONDS, _load_roster, allow_stale=True)


def get_nasdaq_composite_constituents(limit: int = ROSTER_SIZE, fresh: bool = False) -> list[dict]:
    """The top `limit` names with a live (or extended-hours) quote on each.

    Only the names asked for are quoted: the home scanner wants 60 of them every 20
    seconds, and quoting all 500 for it would triple the Yahoo calls for nothing.
    """
    names = roster()[:max(1, min(limit, ROSTER_SIZE))]
    codes = [item["code"] for item in names]
    bucket = 60 if len(codes) <= 60 else len(codes)
    quotes = cache.get_or_set(
        f"us_quotes:nasdaq_composite:{bucket}",
        TTL_QUOTES_SECONDS,
        lambda: yahoo_bulk_quote.get_quotes([item["code"] for item in roster()[:bucket]]),
        allow_stale=False,
    )
    us_live_quotes.remember(quotes)
    us_live_quotes.recover_missing([code for code in codes if code not in quotes])
    latest = us_live_quotes.latest(codes)
    return [_merge_quote(item, latest.get(item["code"])) for item in names]
