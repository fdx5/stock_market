"""Fresh in-memory SQLite only; no application startup or saved store access."""
from datetime import date, datetime, timedelta, timezone
import sqlite3

from app.services import growth_acquisition as ga
from app.services import growth_control as gc
from app.services import page_view_store as pvs


def test_actual_utm_fields_not_category_determine_completeness():
    conn = sqlite3.connect(":memory:")
    conn.execute(pvs._SCHEMA)
    conn.execute("ALTER TABLE page_views ADD COLUMN device_type TEXT")
    day = "2026-12-03"
    entries = [
        ("full", "threads", "social", "sprint_movers_a-20261203", "https://www.threads.net/"),
        ("partial", "x", "", "", "https://t.co/"),
        ("blog", "", "", "", "https://blog.naver.com/"),
        ("direct", "", "", "", ""),
    ]
    for session, source, medium, campaign, ref in entries:
        conn.execute("INSERT INTO page_views (session_id,path,created_at,utm_source,utm_medium,utm_campaign,referrer,user_agent) VALUES (?,?,?,?,?,?,?,?)",
                     (session, "/movers", "2026-12-03T03:00:00+00:00", source, medium, campaign, ref,
                      "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 Version/18.1 Mobile/15E148 Safari/604.1"))
    m = gc.compute_day(conn, day)
    q = ga.tagging_quality([{"date": day}], {day: m})
    assert (q["complete"], q["partial"], q["missing"], q["total"]) == (1, 1, 1, 3)
    assert q["share"] == 33.3
    assert m["sessions"] == 4
    assert next(v["sessions"] for k, v in m["traffic"].items() if k.startswith("naver_blog|")) == 1
    conn.close()


def test_legacy_is_unknown_not_false_zero_or_false_tagged():
    rows = [{"date": "2026-12-01"}, {"date": "2026-12-02"}]
    metrics = {"2026-12-01": {"traffic": {"naver_blog|naver_blog|": {"sessions": 80}}},
               "2026-12-02": {"utm_quality": {"threads|complete": {"sessions": 2}, "x|missing": {"sessions": 1}}}}
    q = ga.tagging_quality(rows, metrics)
    assert q["legacy_sessions"] == 80 and q["days"] == 1 and q["share"] == 66.7
    assert ga.tagging_quality(rows[:1], metrics)["share"] is None


def test_sprint_baseline_is_fixed_and_missing_day_prevents_claim():
    anchor = {(ga.SPRINT_DAY - timedelta(days=i)).isoformat(): {"sessions": 10} for i in range(1, 8)}
    rows = [{"date": (ga.SPRINT_DAY + timedelta(days=i)).isoformat(), "sessions": 30, "live": False, "verified": True} for i in range(7)]
    result = ga.sprint(rows, {}, anchor)
    assert result["baseline"] == 10 and result["target_daily"] == 200 and result["multiplier"] == 3
    assert result["gap"] == 170
    incomplete = dict(list(anchor.items())[:-1])
    assert ga.sprint(rows, {}, incomplete)["baseline"] is None
    rows[-1]["live"] = True
    assert ga.sprint(rows, {}, anchor)["current"] is None


def test_traffic_breakdown_uses_exact_and_reports_coverage():
    day = "2026-12-03"
    m = {"traffic": {"naver_blog|naver_blog|": {"sessions": 1, "pageviews": 1, "bounces": 1}},
         "traffic_landings": {}, "utm_quality": {"naver_blog|missing": {"sessions": 1}}}
    t = gc.traffic_breakdown([{"date": day, "live": False}], {day: m}, [{"date": day}], [])
    assert t["tagging"]["tagged_sns"] == 0 and t["tagging"]["tagged_share"] == 0
    assert t["tagging"]["quality"]["days"] == 1
