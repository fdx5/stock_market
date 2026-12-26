"""SNS post shapes are chosen from measured reach, and Threads posts keep their link in the reply."""
import datetime as dt
import json
import math
import sys
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[2]))
from scripts import social_learning as sl  # noqa: E402
from scripts import social_publish as sp  # noqa: E402

DAY = dt.date(2026, 12, 7)
LINK = "https://kospimap.com/stock/A123?utm_source=threads&utm_medium=social&utm_campaign=movers_close-20261207"
MOVERS = f"""엑스게이트 +22.63%, 왜 올랐나
AI 발전으로 기존 암호체계가 무력화될 수 있다는 우려가 번지며 차세대 보안 수요 기대가 커졌다.

12/07 장 마감 함께 움직인 종목
신성델타테크 +29.97% · 한국정보인증 +29.94% · 엘리스 -19.35%

차트와 이유 더 보기 {LINK}
#급등주 #특징주 #주식 #엑스게이트 #양자보안"""
WORLD = """12/07 08:00 세계 증시 성적표
코스피 -5.01% 폭락

12개 지수 중 3곳 상승, 9곳 하락. 1위 영국 FTSE100 +0.46%, 꼴찌 코스닥 -5.92%.

https://kospimap.com/world?utm_source=x&utm_medium=social&utm_campaign=world_morning-20261207
#글로벌증시 #코스피 #미국증시"""
HOT = """12/07 오늘의 핫이슈 | 07:00판
오픈AI 쇼크에 '검은 금요일'
• 오픈AI 매출 정체 보도

전체 기사·출처 보기
https://kospimap.com/hot-issues?utm_source=threads&utm_medium=social&utm_campaign=morning-20261207
#오픈AI #코스피"""


def test_facts_name_the_movers_not_the_ranking_words():
    assert sl.facts(WORLD)[:3] == [("코스피", -5.01), ("영국 FTSE100", 0.46), ("코스닥", -5.92)]
    assert sl.facts(MOVERS)[0] == ("엑스게이트", 22.63)
    assert sl.facts("나스닥100 26,895.39 (-2.59%)\n상승 1위 FTNT +8.3% · 하락 1위 CRWV -12.9%") == [
        ("나스닥100", -2.59), ("FTNT", 8.3), ("CRWV", -12.9)]
    assert sl.facts(HOT) == []


def test_averages_in_a_sentence_are_not_names():
    mcap = ("12/25 17:00 글로벌 시총 TOP100\n세계 100대 기업 81곳 상승, 시총 $4,279억 불어나\n\n"
            "하루 기준 81곳 상승, 17곳 하락했고 시총가중 평균 등락률은 +0.72%입니다.\n\n"
            "오늘 많이 오른 기업\n▲ TSMC +3.10%\n\n오늘 많이 내린 기업\n▼ 테슬라 -2.10%")
    assert sl.facts(mcap) == [("TSMC", 3.1), ("테슬라", -2.1)]
    for hook in sl.FACTORS["threads"]["hook"]:
        assert "했고" not in sl.hook_line(mcap, hook) and "평균" not in sl.hook_line(mcap, hook)
    assert sl.facts("합계 $60조 · 평균 +0.72% · 상승 81 하락 17") == []
    world = ("대만 가권 +2.06% 급등, 코스피는 +0.44%\n"
             "권역 평균은 미국 +0.51%로 가장 강했고 아시아 -0.20%로 가장 약했습니다.\n코스피 +0.44%")
    assert sl.facts(world) == [("대만 가권", 2.06), ("코스피", 0.44)]


@pytest.mark.parametrize("hook", sl.FACTORS["threads"]["hook"])
def test_threads_post_has_no_link_one_topic_and_keeps_its_headline(hook):
    variant = {"hook": hook, "ask": "ask", "topic": "주식"}
    root, reply, used = sl.shape(MOVERS, "threads", variant, sp.caption_fits, "12/07 급등·급락 이유")
    assert "kospimap.com" not in root
    assert reply == f"차트와 이유 더 보기\n{LINK}"
    assert [w for w in root.split() if w.startswith("#")] == ["#주식"]
    assert "12/07 급등·급락 이유" in [line.strip() for line in root.splitlines()[:3]]
    assert sp.caption_fits("threads", root)
    assert root.count("엑스게이트 +22.63%") <= 1  # the hook replaces the line that said the same
    assert used["hook"] == hook and "trimmed" not in used


def test_hot_issues_have_no_fact_for_a_hook_and_learn_nothing_about_hooks():
    root, reply, used = sl.shape(HOT, "threads", {"hook": "contrast", "ask": "ask", "topic": "Investing"},
                                 sp.caption_fits, "12/07 오늘의 핫이슈 | 07:00판")
    assert root.splitlines()[0] == "12/07 오늘의 핫이슈 | 07:00판"
    assert reply.startswith("전체 기사·출처 보기\nhttps://kospimap.com/hot-issues?")
    assert "어떻게 보세요" in root and used["hook"] == "plain"


def test_x_keeps_the_link_and_records_what_did_not_fit():
    caption, reply, used = sl.shape(WORLD, "twitter", {"hook": "contrast", "ask": "ask", "tags": "one"}, sp.caption_fits)
    assert reply is None and "https://kospimap.com/world?" in caption
    assert sp.caption_fits("twitter", caption)
    assert [w for w in caption.split() if w.startswith("#")] == ["#글로벌증시"]
    assert caption.splitlines()[0] == "코스닥 -5.92% 빠진 날, 영국 FTSE100 +0.46%. 같은 날 정반대"
    tight = lambda service, text: len(text) <= 200  # noqa: E731
    _, _, trimmed = sl.shape(WORLD, "twitter", {"hook": "contrast", "ask": "ask", "tags": "few"}, tight)
    assert trimmed.get("trimmed") in ("no_ask", "no_hook", "plain", "original")


def test_choice_is_repeatable_tries_everything_then_prefers_what_worked():
    first = sl.choose("threads", "movers_close", DAY, {})
    assert first == sl.choose("threads", "movers_close", DAY, {})
    assert first["kind"] == "movers" and first["hook"] in sl.FACTORS["threads"]["hook"]
    model = {"services": {"threads": {"factors": {
        "hook": {"question": {"n": 9, "mean": 1.2, "sd": .3}, "contrast": {"n": 9, "mean": -.4, "sd": .3},
                 "stake": {"n": 9, "mean": -.5, "sd": .3}, "number": {"n": 9, "mean": -.6, "sd": .3},
                 "story": {"n": 9, "mean": -.2, "sd": .3}},
        "ask": {"none": {"n": 9, "mean": 0, "sd": .3}, "ask": {"n": 1, "mean": 0, "sd": 1}},
        "topic": {t: {"n": 9, "mean": 0, "sd": .3} for t in sl.FACTORS["threads"]["topic"]}}}}}
    picks = [sl.choose("threads", "world_morning", DAY + dt.timedelta(days=i), model) for i in range(40)]
    assert sum(p["hook"] == "question" for p in picks) >= 36
    assert all(p["ask"] == "ask" for p in picks)  # untried until MIN_TRIES posts are measured


def test_publish_sends_threads_link_as_the_reply(monkeypatch):
    sent = []
    monkeypatch.setattr(sp, "buffer", lambda query, variables=None: sent.append(variables) or
                        {"createPost": {"__typename": "PostActionSuccess"}})
    sp.publish("chan", "본문 #주식", [], reply=f"차트 보기\n{LINK}")
    thread = sent[0]["input"]["metadata"]["threads"]["thread"]
    assert sent[0]["input"]["text"] == thread[0]["text"] == "본문 #주식"
    assert thread[1] == {"text": f"차트 보기\n{LINK}", "assets": []}
    with pytest.raises(RuntimeError):
        sp.publish("chan", "본문", [], reply="https://kospimap.com/map")  # untagged link in the reply


def test_server_model_learns_from_residuals_and_credits_only_what_was_sent():
    from app.services import social_learning as srv

    posts, metrics = [], {}
    for i in range(8):
        hook = "question" if i % 2 else "contrast"
        variant = {"hook": hook, "ask": "none", "topic": "주식", "kind": "movers", "v": 1}
        if i == 7:
            variant["trimmed"] = "no_hook"
        key = f"threads:2026-12-0{i + 1}:movers_close"
        posts.append({"post_key": key, "service": "threads", "variant": json.dumps(variant), "head": key})
        metrics[key] = {"views": 120 if hook == "question" else 12}
    posts.append({"post_key": "threads:old", "service": "threads", "variant": "{}", "head": ""})
    metrics["threads:old"] = {"views": 9999}
    model = srv.compute_model(posts, metrics)
    hooks = model["services"]["threads"]["factors"]["hook"]
    assert hooks["question"]["n"] == 3 and hooks["plain"]["n"] == 1 and hooks["contrast"]["n"] == 4
    assert hooks["question"]["mean"] > 0 > hooks["contrast"]["mean"]
    assert model["posts"] == 8  # the pre-learning post (no variant) is not scored


def test_receipts_and_counts_parse():
    from app.services import social_learning as srv

    rows = srv.receipt_rows({"date": "2026-12-07", "edition": "world_morning", "posts": {
        "threads": {"link": "https://www.threads.com/@hidenkill/post/DghrOGInL6t", "head": "h", "variant": {"kind": "world"}},
        "bluesky": {"link": "https://bsky.app/profile/fdx5.bsky.social/post/3abc", "variant": None}}})
    assert {r["post_key"]: r["ext_id"] for r in rows} == {"threads:2026-12-07:world_morning": "DghrOGInL6t",
                                                          "bluesky:2026-12-07:world_morning": "3abc"}
    assert srv.parse_count("1,234") == 1234 and srv.parse_count("1.2천") == 1200 and srv.parse_count("3만") == 30000
    assert srv.parse_count("—") is None
    assert srv.reward("bluesky", {"likes": 1, "reposts": 1, "replies": 0, "quotes": 0}) == pytest.approx(math.log1p(3))


def test_naver_reward_counts_views_now():
    from app.services import naver_social_tuning as tuning

    assert tuning.reward([{"visits": 0, "read_count": 99}]) > tuning.reward([{"visits": 0, "read_count": 3}])
    assert tuning.reward([{"visits": 2, "read_count": None, "search_rank": 4}]) == pytest.approx(math.log1p(2) + 1, abs=1e-3)


def test_tistory_titles_rotate_then_follow_visits(monkeypatch):
    from app.services import tistory_editorial as te

    slot = te.Slot(DAY, "movers_close", "16:15", "급등", "급등,급락의 이유")
    monkeypatch.setattr(te, "_title_stats", lambda: {})
    assert te.title_variant(slot).endswith("-tight")
    monkeypatch.setattr(te, "_title_stats", lambda: {"A": {"n": 5, "mean": .1}, "B": {"n": 5, "mean": 2.0},
                                                     "C": {"n": 5, "mean": .3}})
    picks = [te.title_variant(te.Slot(DAY + dt.timedelta(days=i), "movers_close", "16:15", "급등", "c"))
             for i in range(40)]
    assert picks.count("B-tight") >= 24


def test_weekly_scoreboards_speak_of_the_week():
    weekly = "12/05 17:00 세계 증시 성적표\n이번 주 코스피 +6.63% 폭등! 세계 1등\n주간 1위 코스피 +6.63%, 꼴찌 항셍 -1.86%."
    assert sl.facts(weekly)[0] == ("코스피", 6.63)
    assert sl.hook_line(weekly, "number") == "+6.63%. 이번 주 코스피"
    assert sl.hook_line(weekly, "contrast") == "항셍 -1.86% 빠진 주, 코스피 +6.63%. 같은 주 정반대"


def test_threads_always_posts_to_the_investing_community():
    for i in range(30):
        assert sl.choose("threads", "world_evening", DAY + dt.timedelta(days=i), {})["topic"] == "Investing"
