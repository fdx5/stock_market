"""Read-only growth sprint and UTM diagnostics, derived from existing daily rollups.

No raw-history scan, schema change, backfill or write is performed here.
"""
from datetime import date, timedelta
import json
from pathlib import Path
import threading
import time
from urllib.request import urlopen

SPRINT_DAY = date(2026, 12, 3)
FOCUS = (
    ("movers", "급등락 이유", "/movers", "오늘 급등한 종목, 확인된 재료와 추정을 구분했습니다"),
    ("heatmap", "시장 히트맵", "/map", "지수는 올랐는데 내 종목은 왜 다를까? 업종별로 확인하세요"),
    ("summary", "오늘 증시 요약", "/today", "오늘 상승·하락 종목과 거래대금 집중을 한 화면에"),
)


def tagging_quality(rows, metrics):
    """Exact completeness only where v4 rollups contain the actual three fields.

    A referrer-based Naver-blog visit is NOT evidence of a UTM tag. Older daily
    categories cannot reconstruct the missing fields; report them as unknown.
    """
    platforms = {}
    exact_days = []
    legacy = 0
    for r in rows:
        m = metrics.get(r["date"], {})
        if "utm_quality" not in m:
            legacy += sum(v["sessions"] for k, v in m.get("traffic", {}).items()
                          if k.split("|", 1)[0] in ("sns_auto", "sns_tagged", "naver_blog", "share", "community"))
            continue
        exact_days.append(r["date"])
        for key, v in m["utm_quality"].items():
            platform, state = key.rsplit("|", 1)
            out = platforms.setdefault(platform, {"platform": platform, "complete": 0, "partial": 0, "missing": 0})
            out[state] += v["sessions"]
    totals = {k: sum(p[k] for p in platforms.values()) for k in ("complete", "partial", "missing")}
    total = sum(totals.values())
    return {**totals, "total": total, "share": round(totals["complete"] / total * 100, 1) if total else None,
            "legacy_sessions": legacy, "days": len(exact_days), "range_days": len(rows),
            "from": min(exact_days) if exact_days else None,
            "platforms": sorted(platforms.values(), key=lambda p: -sum(p[k] for k in totals))}


def sprint(ledger, metrics, anchor_metrics):
    """Frozen pre-change 7-day baseline; never a moving or partially observed day."""
    baseline_days = [(SPRINT_DAY - timedelta(days=i)).isoformat() for i in range(7, 0, -1)]
    ready = all(d in anchor_metrics for d in baseline_days)
    baseline = sum(anchor_metrics[d]["sessions"] for d in baseline_days) / 7 if ready else None
    closed = [r for r in ledger if not r["live"]][-7:]
    current_ready = len(closed) == 7 and all(r["verified"] for r in closed)
    current = sum(r["sessions"] for r in closed) / 7 if current_ready else None
    focus = []
    for key, label, path, caption in FOCUS:
        buckets = [metrics[r["date"]].get("landings", {}).get(path, {})
                   for r in closed if r["date"] in metrics]
        sessions = sum(b.get("sessions", 0) for b in buckets)
        bounces = sum(b.get("bounces", 0) for b in buckets)
        focus.append({"key": key, "label": label, "path": path, "caption": caption,
                      "sessions": sessions, "continued_sessions": sessions - bounces,
                      "continuation_rate": round((sessions - bounces) / sessions * 100, 1) if sessions else None})
    campaigns = {}
    for r in closed:
        for key, v in metrics.get(r["date"], {}).get("campaigns", {}).items():
            source, medium, campaign = (key.split("|") + ["", ""])[:3]
            if not campaign.startswith("sprint_"):
                continue
            out = campaigns.setdefault(key, {"source": source, "medium": medium, "campaign": campaign,
                                             "sessions": 0, "continued_sessions": 0})
            out["sessions"] += v["sessions"]
            out["continued_sessions"] += v["sessions"] - v["bounces"]
    return {"started_at": SPRINT_DAY.isoformat(), "baseline_from": baseline_days[0], "baseline_to": baseline_days[-1],
            "baseline_days": sum(d in anchor_metrics for d in baseline_days), "baseline": baseline,
            "metric": "verified_sessions", "target_multiplier": 20,
            "target_daily": baseline * 20 if baseline is not None else None,
            "current": current, "current_days": sum(r["verified"] for r in closed),
            "current_from": closed[0]["date"] if closed else None, "current_to": closed[-1]["date"] if closed else None,
            "multiplier": round(current / baseline, 2) if current is not None and baseline else None,
            "gap": max(0, baseline * 20 - current) if baseline is not None and current is not None else None,
            "focus": focus, "campaigns": sorted(campaigns.values(), key=lambda r: -r["continued_sessions"]),
            "milestones": [{"day": (SPRINT_DAY + timedelta(days=n)).isoformat(), "title": title, "action": action}
                for n, title, action in (
                    (0, "측정 기준 확정", "봇 제외 세션과 고유 브라우저를 구분하고 현재 7일 기준·채널별 유입을 확인합니다."),
                    (2, "홍보 목적지 집중", "급등락 이유·시장 히트맵·오늘 증시 요약에 맞는 제목과 링크를 사용합니다."),
                    (7, "소재·채널 비교", "sprint_ 태그별 유입과 2페이지 이상 탐색을 비교합니다. 노출수가 없으므로 CTR·우승 확정은 표시하지 않습니다."),
                    (14, "성과 중심 재배분", "표본과 게시 기간을 확인한 뒤 효과 높은 소재·채널에 작업량 70%를 배치합니다."))]}


_latest_audit = None
_audit_attempt = 0.0
_audit_lock = threading.Lock()


def _refresh_audit(fallback):
    global _latest_audit
    # Public aggregate only; no Buffer/DB credential is present in the app.
    today = date.today()
    for offset in range(3):
        day = today - timedelta(days=offset)
        url = f"https://raw.githubusercontent.com/fdx5/stock_market/social-post-assets/growth-audits/{day}.json"
        try:
            with urlopen(url, timeout=2) as response:
                data = json.loads(response.read(128_000))
            if not isinstance(data.get("platforms"), dict) or not isinstance(data.get("posts"), int):
                continue
            if data["checked_at"] > fallback.get("checked_at", ""):
                _latest_audit = {**data, "automatic": True, "performance": fallback.get("performance")}
            return
        except (OSError, ValueError, KeyError, TypeError):
            continue


def link_audit():
    global _audit_attempt
    try:
        fallback = json.loads((Path(__file__).resolve().parents[1] / "data" / "growth_link_audit.json").read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return None
    with _audit_lock:
        if time.monotonic() - _audit_attempt > 1800:
            _audit_attempt = time.monotonic()
            threading.Thread(target=_refresh_audit, args=(fallback,), daemon=True).start()
    return _latest_audit or fallback
