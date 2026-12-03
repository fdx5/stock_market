"""The public audit contains aggregate link evidence, not private post payloads."""
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[2]))
from scripts import audit_growth_links as audit


def test_summary_distinguishes_complete_partial_and_absent_tags():
    posts = [
        ("threads", {"text": "https://kospimap.com/map?utm_source=threads&utm_medium=social&utm_campaign=close-20261203", "sentAt": "2026-12-03T01:00:00Z"}),
        ("twitter", {"text": "https://kospimap.com/movers?utm_source=x", "sentAt": "2026-12-03T02:00:00Z"}),
        ("bluesky", {"text": "https://kospimap.com/today", "sentAt": "2026-12-03T03:00:00Z"}),
    ]
    result = audit.summarise(posts, "2026-12-03T04:00:00Z")
    assert (result["posts"], result["links"], result["complete"]) == (3, 3, 1)
    assert len(result["missing"]) == 2
    assert "text" not in str(result.keys())
    assert result["platforms"]["threads"]["complete"] == 1


def test_existing_daily_snapshot_is_preserved_without_fetching_or_publishing(monkeypatch):
    monkeypatch.setenv("GITHUB_REPOSITORY", "fixture/repo")
    monkeypatch.setenv("GITHUB_TOKEN", "test-only-not-a-credential")
    calls = []
    monkeypatch.setattr(audit.sp, "request", lambda *a, **kw: calls.append(kw.get("method", "GET")))
    monkeypatch.setattr(audit.sp, "connected_profiles", lambda: (_ for _ in ()).throw(AssertionError("Existing snapshot must be preserved")))
    audit.main()
    assert calls == ["GET"]
