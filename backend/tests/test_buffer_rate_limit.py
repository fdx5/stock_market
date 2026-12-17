"""Buffer API quota: content before quota, one history read for all channels, 429 cooldown."""
import datetime as dt
import io
import sys
from pathlib import Path
from urllib.error import HTTPError

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[2]))
from scripts import social_publish as sp  # noqa: E402

DAY = dt.date(2026, 12, 8)
CHANNELS = {"twitter": "cx", "threads": "ct", "bluesky": "cb"}


@pytest.fixture
def assets(monkeypatch):
    """The assets branch as a dict; no network."""
    store = {}
    monkeypatch.setattr(sp, "read_asset", lambda path: (store.get(path), "sha" if path in store else None))
    monkeypatch.setattr(sp, "write_asset", lambda path, record, message: store.__setitem__(path, record))
    monkeypatch.setattr(sp, "completed_delivery", lambda day, receipt: False)
    monkeypatch.setattr(sp, "record_delivery", lambda day, receipt, posts=None: store.__setitem__(f"r/{receipt}", posts))
    monkeypatch.setattr(sp, "_PROFILES", None)
    monkeypatch.setattr(sp.time, "sleep", lambda s: None)
    monkeypatch.delenv("BUFFER_COOLDOWN_UNTIL", raising=False)
    monkeypatch.setenv("BUFFER_PUBLISH_API_KEY", "k")
    return store


class FakeBuffer:
    """Counts calls; createPost makes the post appear as sent in the next history read."""

    def __init__(self):
        self.calls, self.sent = [], []

    def __call__(self, query, variables=None, partial=False):
        self.calls.append(query.split("(")[0].strip(" {"))
        if "channels(" in query:
            return {"channels": [{"id": cid, "name": sp.PROFILES[svc], "service": svc,
                                  "isDisconnected": False, "isLocked": False} for svc, cid in CHANNELS.items()]}
        if "createPost" in query:
            if "input" in variables:
                self.sent.append(variables["input"])
                return {"createPost": {"__typename": "PostActionSuccess"}}
            out = {}
            for name, post in variables.items():  # aliased mutations p0, p1, ... in one request
                self.sent.append(post)
                out["p" + name[1:]] = {"__typename": "PostActionSuccess"}
            return out
        edges = [{"node": {"id": str(i), "text": p["text"], "status": "sent", "externalLink": "u",
                           "channelId": p["channelId"]}} for i, p in enumerate(self.sent)]
        return {"posts": {"edges": edges}}


def test_source_not_ready_costs_no_buffer_call(monkeypatch, assets):
    monkeypatch.setattr(sp, "buffer", lambda *a, **k: pytest.fail("Buffer must not be called"))

    def not_ready(day, edition, preview):
        raise HTTPError("u", 404, "Not Found", {}, None)

    monkeypatch.setattr(sp, "prepare", not_ready)
    with pytest.raises(HTTPError):
        sp.deliver(DAY, "evening")
    assert not any(k.startswith("attempts/") for k in assets)  # no try used up while waiting


def test_one_edition_costs_two_calls(monkeypatch, assets):
    fake = FakeBuffer()
    monkeypatch.setattr(sp, "buffer", fake)
    monkeypatch.setattr(sp, "WEB_FALLBACK_UNTIL", sp.dt.datetime(2026, 1, 1, tzinfo=sp.KST))
    monkeypatch.setattr(sp, "prepare", lambda day, edition, preview: ("12/08 국내 증시 마감\n본문 https://kospimap.com/map", []))
    monkeypatch.setattr(sp.learning, "fetch_model", lambda: {})
    sp.deliver(DAY, "close")
    assert len(fake.sent) == 3
    # channels once (then cached a day); a first try reads no history; one request carries all
    # three posts; one confirming read after
    assert fake.calls == ["channels", "mutation", "posts"], fake.calls
    assert assets["r/close"].keys() == CHANNELS.keys()
    fake.calls.clear()
    monkeypatch.setattr(sp, "_PROFILES", None)
    sp.connected_profiles()
    assert fake.calls == []  # the cached channel ids are reused by the next run


CLOSE_TEXT = "12/08 국내 증시 마감\n본문 https://kospimap.com/map"


def test_retry_reads_history_and_skips_posted_channels(monkeypatch, assets):
    fake = FakeBuffer()
    monkeypatch.setattr(sp, "buffer", fake)
    monkeypatch.setattr(sp, "WEB_FALLBACK_UNTIL", sp.dt.datetime(2026, 1, 1, tzinfo=sp.KST))
    monkeypatch.setattr(sp, "prepare", lambda day, edition, preview: (CLOSE_TEXT, []))
    monkeypatch.setattr(sp.learning, "fetch_model", lambda: {})
    first = next(iter(CHANNELS.items()))
    fake.sent.append({"text": "12/08 국내 증시 마감\nx", "channelId": first[1]})
    assets[f"attempts/{DAY}/close.json"] = {"tries": 1}
    sp.deliver(DAY, "close")
    assert fake.calls[:3] == ["channels", "posts", "mutation"], fake.calls
    assert len(fake.sent) == 3  # the posted channel was not sent again


def test_combined_request_refused_falls_back_to_one_per_post(monkeypatch, assets):
    fake = FakeBuffer()

    def strict(query, variables=None, partial=False):
        if "p0:" in query:
            fake.calls.append("refused")
            raise RuntimeError("Buffer GraphQL request failed")
        return fake(query, variables, partial)

    monkeypatch.setattr(sp, "buffer", strict)
    monkeypatch.setattr(sp, "WEB_FALLBACK_UNTIL", sp.dt.datetime(2026, 1, 1, tzinfo=sp.KST))
    monkeypatch.setattr(sp, "prepare", lambda day, edition, preview: (CLOSE_TEXT, []))
    monkeypatch.setattr(sp.learning, "fetch_model", lambda: {})
    sp.deliver(DAY, "close")
    assert fake.calls.count("mutation") == 3 and len(fake.sent) == 3


def test_attempt_cap_stops_before_buffer(monkeypatch, assets):
    assets["attempts/2026-12-08/close.json"] = {"tries": sp.MAX_ATTEMPTS}
    monkeypatch.setattr(sp, "buffer", lambda *a, **k: pytest.fail("Buffer must not be called"))
    monkeypatch.setattr(sp, "prepare", lambda *a, **k: pytest.fail("no content is built once tries are used up"))
    with pytest.raises(RuntimeError, match="attempts"):
        sp.deliver(DAY, "close")


def test_429_records_cooldown_and_blocks_further_calls(monkeypatch, assets):
    headers = {"Retry-After": "1800"}

    class Headers(dict):
        def get_all(self, name, default=None):
            return ['"600-in-24hr"; r=0; t=1800'] if name == "RateLimit" else default

    def refuse(req, timeout):
        body = b'{"errors":[{"extensions":{"code":"RATE_LIMIT_EXCEEDED","window":"24h"}}]}'
        raise HTTPError(req.full_url, 429, "Too Many Requests", Headers(headers), io.BytesIO(body))

    monkeypatch.setattr(sp, "urlopen", refuse)
    with pytest.raises(sp.BufferRateLimited, match="24h"):
        sp.buffer("{ channels { id } }")
    cooldown = assets[sp.COOLDOWN_PATH]
    assert cooldown["window"] == "24h"
    until = dt.datetime.fromisoformat(cooldown["until"])
    assert dt.timedelta(minutes=29) < until - dt.datetime.now(sp.KST) <= dt.timedelta(minutes=30)
    monkeypatch.setattr(sp, "urlopen", lambda *a, **k: pytest.fail("no request while cooling down"))
    with pytest.raises(sp.BufferRateLimited):
        sp.buffer("{ channels { id } }")
    assert sp.active_cooldown()["until"] == cooldown["until"]


def test_run_stops_at_the_first_rate_limit(monkeypatch, assets):
    tried = []

    def deliver(day, edition):
        tried.append(edition)
        raise sp.BufferRateLimited("429")

    monkeypatch.setattr(sp, "deliver", deliver)
    monkeypatch.setattr(sp, "due_editions", lambda now: [(DAY, "morning"), (DAY, "close"), (DAY, "movers_close")])
    monkeypatch.setattr(sp, "due_promos", lambda now: [])
    monkeypatch.setenv("WORKFLOW_MODE", "catch-up")
    monkeypatch.setenv("SOCIAL_PUBLISH_START", "2026-11-17")
    monkeypatch.delenv("PREVIEW_DATE", raising=False)
    sp.main()
    assert tried == ["morning"]


def test_cooldown_skips_whole_run(monkeypatch, assets):
    assets[sp.COOLDOWN_PATH] = {"until": (dt.datetime.now(sp.KST) + dt.timedelta(hours=1)).isoformat()}
    monkeypatch.setattr(sp, "deliver", lambda *a: pytest.fail("nothing is delivered during a cooldown"))
    monkeypatch.setenv("WORKFLOW_MODE", "catch-up")
    monkeypatch.setenv("SOCIAL_PUBLISH_START", "2026-11-17")
    monkeypatch.delenv("PREVIEW_DATE", raising=False)
    sp.main()


def test_scheduler_backs_off_and_respects_cooldown(monkeypatch):
    from app.services import social_publish_scheduler as sch

    assert [sch.retry_delay(n) // 60 for n in (1, 2, 3, 4, 5, 9)] == [5, 10, 20, 40, 40, 40]

    class Reply:
        status_code = 200

        def __init__(self, until):
            self.until = until

        def raise_for_status(self):
            pass

        def json(self):
            return {"until": self.until}

    now = dt.datetime(2026, 12, 8, 17, 0, tzinfo=sch.KST)
    monkeypatch.setattr(sch.requests, "get", lambda *a, **k: Reply("2026-12-08T18:00:00+09:00"))
    assert sch._cooling_down(now)
    monkeypatch.setattr(sch.requests, "get", lambda *a, **k: Reply("2026-12-08T16:00:00+09:00"))
    assert not sch._cooling_down(now)


def test_rejected_key_stops_and_gives_the_try_back(monkeypatch, assets):
    """12-17: an expired key was swallowed as 'needs verification' and used up every try of the day,
    so the editions stayed unpublished after the key was replaced."""
    fake = FakeBuffer()

    def expired(query, variables=None, partial=False):
        if "createPost" in query:
            raise sp.BufferAuthRejected("Buffer did not recognize the personal API key")
        return fake(query, variables, partial)

    monkeypatch.setattr(sp, "buffer", expired)
    monkeypatch.setattr(sp, "WEB_FALLBACK_UNTIL", sp.dt.datetime(2026, 1, 1, tzinfo=sp.KST))
    monkeypatch.setattr(sp, "prepare", lambda day, edition, preview: (CLOSE_TEXT, []))
    monkeypatch.setattr(sp.learning, "fetch_model", lambda: {})
    assets[f"attempts/{DAY}/close.json"] = {"tries": 2}
    with pytest.raises(sp.BufferAuthRejected):
        sp.deliver(DAY, "close")
    assert assets[f"attempts/{DAY}/close.json"]["tries"] == 2
    assert "r/close" not in assets


def test_key_expiry_notice(monkeypatch, capsys):
    monkeypatch.setenv("BUFFER_KEY_EXPIRES", "2027-12-18")
    assert sp.key_expiry_notice(dt.date(2027, 6, 1)) is None and capsys.readouterr().out == ""
    assert sp.key_expiry_notice(dt.date(2027, 12, 1)) is None
    assert "expires on 2027-12-18" in capsys.readouterr().out
    assert "expired" in sp.key_expiry_notice(dt.date(2027, 12, 19))
    monkeypatch.delenv("BUFFER_KEY_EXPIRES")
    assert sp.key_expiry_notice(dt.date(2027, 12, 19)) is None
