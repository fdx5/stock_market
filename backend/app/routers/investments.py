"""Browser-held portfolios. Prices need symbols only, never quantities or cost."""
import math
import time
from concurrent.futures import ThreadPoolExecutor, wait
from datetime import datetime, time as clock, timezone
from typing import Literal
from uuid import UUID

from fastapi import APIRouter, HTTPException, Request
from pydantic import BaseModel, ConfigDict, Field, model_validator

from app.data import stock_quote_fetcher, yahoo_bulk_quote, us_live_quotes, exchange_fetcher
from app.services import investment_history as history, trading_calendar as cal
from app.services.cache import cache

router = APIRouter()
_workers = ThreadPoolExecutor(max_workers=8, thread_name_prefix="portfolio")


class Strict(BaseModel):
    model_config = ConfigDict(extra="forbid")


class Symbol(Strict):
    market: Literal["KR", "US"]
    code: str = Field(pattern=r"^[0-9A-Z][0-9A-Z.-]{0,9}$")

    @model_validator(mode="after")
    def valid(self):
        if self.market == "KR":
            if len(self.code) != 6 or not self.code[0].isdigit() or not self.code.isalnum():
                raise ValueError("KR code")
        elif not self.code[0].isalpha() or not self.code[-1].isalnum() or ".." in self.code:
            raise ValueError("US symbol")
        return self


class Symbols(Strict):
    items: list[Symbol] = Field(max_length=100)
    fx: bool = False

    @model_validator(mode="after")
    def require_request(self):
        if not self.items and not self.fx:
            raise ValueError("Provide symbols or request an exchange rate")
        return self


def sessions(now):
    kr = now.astimezone(cal.KST)
    k = kr.time()
    phase = "closed"
    if cal.is_trading_day(kr.date(), "KR"):
        if clock(8) <= k < clock(8, 50):
            phase = "pre"
        elif clock(9) <= k < clock(15, 30):
            phase = "regular"
        elif clock(15, 30) <= k < clock(20):
            phase = "post"
    return {"KR": phase, "US": cal.us_session_at(now)}


def positive(v):
    return isinstance(v, (int, float)) and math.isfinite(v) and v > 0


def normalize(market, raw):
    if not raw or (market == "US" and raw.get("currency", "USD") != "USD"):
        return None
    price, stamp = raw.get("close"), raw.get("quote_time")
    prev = raw.get("previous_close") if raw.get("previous_confirmed", True) else None
    phase = raw.get("session") or "regular"
    if market == "US":
        ext, at = raw.get("extended_price"), raw.get("extended_time")
        if positive(ext) and positive(at) and at > (stamp or 0):
            if phase in ("pre", "overnight"):
                prev = price
            price, stamp = ext, at
        else:
            phase = "regular"
    elif not raw.get("extended_headline"):
        phase = "regular"
    if not positive(price) or not positive(stamp) or stamp > time.time() + 120:
        return None
    return {"price": price, "previous": prev if positive(prev) else None,
            "at": int(stamp), "phase": phase, "source": raw.get("quote_source")}


def _batch(market, codes):
    rows = {}
    if market == "KR":
        rows = stock_quote_fetcher.get_stock_quotes_bulk(codes)
    else:
        rows = yahoo_bulk_quote.get_quotes(codes)
        if rows:
            us_live_quotes.remember(rows)
        missing = [code for code in codes if code not in rows]
        if missing:
            # Bounded asynchronous recovery, shared with the market maps.
            us_live_quotes.recover_missing(missing)
            rows.update(us_live_quotes.latest(missing))
    return {market + ":" + code: value for code, row in rows.items()
            if code in codes and (value := normalize(market, row))}


def _prices(market, codes):
    return cache.get_or_set("portfolio:v1:" + market + ":" + ",".join(codes), 5,
                            lambda: _batch(market, codes), allow_stale=False)


def _fx():
    def fetch():
        row = exchange_fetcher.get_usd_krw()
        if not row or not positive(row.get("rate")):
            return None
        return {"rate": row["rate"], "at": int(time.time())}
    return cache.get_or_set("portfolio:fx", 30, fetch, allow_stale=False)


@router.post("/quotes")
def quotes(payload: Symbols):
    markets = {s.market for s in payload.items}
    jobs = {m: _workers.submit(_prices, m, sorted({s.code for s in payload.items if s.market == m}))
            for m in markets}
    if "US" in markets or payload.fx:
        jobs["fx"] = _workers.submit(_fx)
    wait(jobs.values(), timeout=8)
    result = {"quotes": {}, "fx": None, "sessions": sessions(datetime.now(timezone.utc)),
              "checked": int(time.time())}
    for k, job in jobs.items():
        if not job.done():
            job.cancel()
            continue
        if job.exception() is not None:
            continue
        if k == "fx":
            result["fx"] = job.result()
        else:
            result["quotes"].update(job.result())
    return result


class Observation(Symbol):
    avg: str = Field(max_length=21, pattern=r"^(0|[1-9][0-9]{0,11})(\.[0-9]{1,8})?$")
    pct: float | None = Field(ge=-100, le=1e22, allow_inf_nan=False)
    at: int | None = Field(ge=0, le=4102444800)


class Event(Strict):
    event_id: UUID
    owner: UUID
    session: UUID
    action: Literal["visit", "add", "edit", "remove", "import", "export", "snapshot"]
    device: Literal["mobile", "desktop"]
    source: Literal["direct", "internal", "search", "social", "referral", "other"]
    automated: bool
    counts: list[int] = Field(min_length=4, max_length=4)
    consent: bool = False
    details: list[Observation] = Field(default_factory=list, max_length=100)


@router.post("/event")
def record(payload: Event, request: Request):
    if min(payload.counts) < 0 or sum(payload.counts) > 100:
        raise HTTPException(422, "counts")
    if payload.details and (not payload.consent or payload.action != "snapshot" or
                            len(payload.details) != sum(payload.counts)):
        raise HTTPException(422, "snapshot")
    if payload.action == "snapshot" and not payload.details:
        raise HTTPException(422, "empty")
    try:
        return history.record(payload, request.headers.get("user-agent", ""))
    except Exception:
        raise HTTPException(503, "Usage storage unavailable") from None
