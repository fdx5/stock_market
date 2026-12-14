"""Request the social workflow from the running web service at KST posting times."""

import logging
import os
import threading
import time
from datetime import datetime, time as clock_time, timedelta, timezone

import requests

from app.services.trading_calendar import is_trading_day


log = logging.getLogger(__name__)
KST = timezone(timedelta(hours=9))
WORKFLOW_API = "https://api.github.com/repos/fdx5/stock_market/actions/workflows/social-publish.yml"
RECEIPTS = "https://raw.githubusercontent.com/fdx5/stock_market/social-post-assets/receipts"
COOLDOWN = "https://raw.githubusercontent.com/fdx5/stock_market/social-post-assets/cooldown/buffer.json"
SECRET_NAME = "SOCIAL_PUBLISH_DISPATCH_TOKEN"
POLL_SECONDS = 15
# Each dispatched run spends Buffer API quota (Free plan: about 100 calls a day for our three
# channels over 30 days). Retries back off 5 → 10 → 20 → 40 minutes instead of every 5 minutes.
RETRY_SECONDS = 5 * 60
MAX_RETRY_SECONDS = 40 * 60


def due_slots(now: datetime):
    day = now.date()
    slots = [(clock_time(7, 15), "morning"), (clock_time(22, 15), "evening"),
             (clock_time(8), "world_morning"), (clock_time(17), "world_evening"), (clock_time(17), "global_mcap"),
             (clock_time(9), "dram_price")]
    if day.weekday() == 5:
        slots.append((clock_time(18), "weekly_market"))
    # NASDAQ-100 close heatmap at 07:00 KST after a US session (the date before).
    if is_trading_day(day - timedelta(days=1), "US"):
        slots.append((clock_time(7), "nasdaq_close"))
    # NASDAQ-100 movers: the US session is the date 12 hours before each KST post time.
    for at, edition in ((clock_time(14), "us_movers_night"), (clock_time(21, 10), "us_movers_pre"), (clock_time(0, 50), "us_movers_open"), (clock_time(6, 50), "us_movers_close")):
        session = (datetime.combine(day, at, KST) - timedelta(hours=12)).date()
        if is_trading_day(session, "US"):
            slots.append((at, edition))
    if is_trading_day(day, "KR"):
        slots += [(clock_time(12), "midday"), (clock_time(16), "close"), (clock_time(9, 30), "movers_open"),
                  (clock_time(12, 40), "movers_noon"), (clock_time(16, 15), "movers_close"),
                  (clock_time(12, 15), "hot_noon")]
    due = []
    for at, edition in slots:
        start = datetime.combine(day, at, KST)
        if start <= now < start + timedelta(minutes=90):
            due.append((day.isoformat(), edition))
    return due


def due_slot(now: datetime):
    slots = due_slots(now)
    return slots[0] if slots else None


def _confirmed(day: str, edition: str) -> bool:
    response = requests.get(f"{RECEIPTS}/{day}/{edition}.json", timeout=8)
    if response.status_code == 404:
        return False
    response.raise_for_status()
    receipt = response.json()
    return receipt.get("date") == day and receipt.get("edition") == edition and receipt.get("published") is True


def _cooling_down(now: datetime) -> bool:
    """A run hit Buffer's rate limit and recorded until when every run should hold off."""
    try:
        response = requests.get(COOLDOWN, timeout=8)
        if response.status_code == 404:
            return False
        response.raise_for_status()
        until = datetime.fromisoformat(response.json().get("until", ""))
    except (requests.RequestException, ValueError, TypeError):
        return False
    return now < until


def retry_delay(failures: int) -> int:
    return min(RETRY_SECONDS * 2 ** max(failures - 1, 0), MAX_RETRY_SECONDS)


def _dispatch(token: str, edition: str) -> bool:
    headers = {
        "Authorization": f"Bearer {token}",
        "Accept": "application/vnd.github+json",
        "X-GitHub-Api-Version": "2022-11-28",
    }
    response = requests.get(WORKFLOW_API + "/runs", headers=headers, params={"per_page": 8}, timeout=8)
    response.raise_for_status()
    active = {"queued", "in_progress", "pending", "waiting", "requested"}
    if any(run["status"] in active for run in response.json()["workflow_runs"]):
        return False
    response = requests.post(
        WORKFLOW_API + "/dispatches",
        headers=headers,
        json={"ref": "main", "inputs": {"mode": "publish-current", "edition": edition}},
        timeout=8,
    )
    response.raise_for_status()
    return response.status_code in {200, 204}


def _run(token: str) -> None:
    # Per-slot retry state; overlapping windows (16:00 close, 17:00 world) run independently.
    state = {}  # slot -> [next attempt, verified, dispatches so far]
    while True:
        now = datetime.now(KST)
        slots = due_slots(now)
        state = {slot: state.get(slot, [0.0, False, 0]) for slot in slots}
        for slot in slots:
            next_attempt, verified, sent = state[slot]
            if verified or time.monotonic() < next_attempt:
                continue
            state[slot][0] = time.monotonic() + retry_delay(sent + 1)
            day, edition = slot
            try:
                state[slot][1] = _confirmed(day, edition)
                if state[slot][1]:
                    log.info("Social publication %s %s confirmed on all channels", day, edition)
                elif _cooling_down(now):
                    log.info("Social publication %s %s waits for the Buffer rate-limit cooldown", day, edition)
                elif _dispatch(token, edition):
                    state[slot][2] = sent + 1
                    log.info("Requested social publication for %s %s", day, edition)
                else:
                    state[slot][0] = time.monotonic() + 2 * POLL_SECONDS
            except requests.HTTPError as exc:
                log.warning("Social publisher HTTP error for %s %s: %s", day, edition, exc.response.status_code)
            except (requests.RequestException, ValueError, KeyError) as exc:
                log.warning("Social publisher check failed for %s %s: %s", day, edition, type(exc).__name__)
        time.sleep(POLL_SECONDS)


def start_scheduler() -> None:
    token = os.getenv(SECRET_NAME, "").strip()
    if not token:
        log.info("Render social publication trigger is awaiting credentials")
        return
    threading.Thread(target=_run, args=(token,), name="social-publish-trigger", daemon=True).start()
    log.info("Render social publication trigger started")
