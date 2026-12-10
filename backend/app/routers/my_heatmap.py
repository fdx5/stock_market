"""Anonymous usage records of /my-heatmap: page entries and saved heatmaps.

See services/my_heatmap_store.py for what is stored and why no personal data is.
"""
import re
import threading
import time

from fastapi import APIRouter, BackgroundTasks, Request, Response
from pydantic import BaseModel, Field, field_validator

from app.services import bot_detector, my_heatmap_store
from app.utils import SESSION_ID_PATTERN

router = APIRouter()

_KR = re.compile(r"^\d[0-9A-Z]{5}$")
_US = re.compile(r"^[A-Z][A-Z0-9.\-]{0,9}$")


class Attribution(BaseModel):
    referrer: str | None = Field(default=None, max_length=500)
    source_channel: str | None = Field(default=None, max_length=30)
    source_name: str | None = Field(default=None, max_length=100)
    utm_source: str | None = Field(default=None, max_length=100)
    utm_medium: str | None = Field(default=None, max_length=100)
    utm_campaign: str | None = Field(default=None, max_length=150)
    landing_path: str | None = Field(default=None, max_length=200)


class DeviceInfo(BaseModel):
    model: str | None = Field(default=None, max_length=80)
    platform: str | None = Field(default=None, max_length=40)
    ipad: bool = False
    mobile: bool | None = None


class Visit(BaseModel):
    session_id: str = Field(pattern=SESSION_ID_PATTERN)
    owner_id: str | None = Field(default=None, pattern=SESSION_ID_PATTERN)
    automated: bool = False
    referrer: str | None = Field(default=None, max_length=500)
    from_path: str | None = Field(default=None, max_length=200)
    navigation: str | None = Field(default=None, pattern=r"^(navigate|reload|back_forward|prerender)$")
    attribution: Attribution = Attribution()
    device_info: DeviceInfo | None = None
    heatmaps_held: int = Field(default=0, ge=0, le=999)


class Heatmap(BaseModel):
    id: str = Field(pattern=r"^[A-Za-z0-9_-]{1,40}$")
    name: str = Field(min_length=1, max_length=30)
    index: str = Field(pattern=r"^(kospi|kosdaq|sp500|nasdaq|nasdaq100|dow)$")
    codes: list[str] = Field(max_length=200)

    @field_validator("codes")
    @classmethod
    def _codes(cls, codes: list[str], info):
        index = info.data.get("index")
        pattern = _KR if my_heatmap_store.INDICES.get(index) == "kr" else _US
        out: list[str] = []
        for code in codes:
            code = code.strip().upper()
            if pattern.match(code) and code not in out:
                out.append(code)
        return out


class Sync(BaseModel):
    session_id: str = Field(pattern=SESSION_ID_PATTERN)
    owner_id: str = Field(pattern=SESSION_ID_PATTERN)
    automated: bool = False
    heatmaps: list[Heatmap] = Field(max_length=30)


# A device saves at most every few seconds; anything faster is a script, not a person.
_last_sync: dict[str, float] = {}
_sync_lock = threading.Lock()
SYNC_MIN_INTERVAL = 2.0


@router.post("/visit")
def visit(payload: Visit, request: Request, background: BackgroundTasks, response: Response):
    response.headers["Cache-Control"] = "no-store"
    user_agent = bot_detector.normalize_user_agent(request.headers.get("user-agent"))
    background.add_task(
        _safe, my_heatmap_store.record_visit,
        session_id=payload.session_id, owner_id=payload.owner_id, user_agent=user_agent,
        automated=payload.automated, referrer=payload.referrer, from_path=payload.from_path,
        navigation=payload.navigation, attribution=payload.attribution.model_dump(),
        device_info=payload.device_info.model_dump() if payload.device_info else None,
        heatmaps_held=payload.heatmaps_held)
    return {"ok": True}


@router.post("/sync")
def sync(payload: Sync, request: Request, background: BackgroundTasks, response: Response):
    response.headers["Cache-Control"] = "no-store"
    now = time.monotonic()
    with _sync_lock:
        if now - _last_sync.get(payload.owner_id, 0.0) < SYNC_MIN_INTERVAL:
            return {"ok": False, "reason": "too_frequent"}
        _last_sync[payload.owner_id] = now
        if len(_last_sync) > 20000:
            for key in [k for k, t in _last_sync.items() if now - t > 60]:
                _last_sync.pop(key, None)
    user_agent = bot_detector.normalize_user_agent(request.headers.get("user-agent"))
    traffic_class, _evidence = my_heatmap_store.classify_client(user_agent, payload.automated)
    background.add_task(
        _safe, my_heatmap_store.sync_library, owner_id=payload.owner_id, session_id=payload.session_id,
        heatmaps=[h.model_dump() for h in payload.heatmaps], traffic_class=traffic_class)
    return {"ok": True}


def _safe(fn, **kwargs):
    try:
        fn(**kwargs)
    except Exception:
        # Analytics must never fail the page; the DB gate already logs breaker trips.
        pass
