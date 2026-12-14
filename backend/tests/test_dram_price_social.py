"""The 09:00 DRAM post names the two prints it compares and never repeats an unchanged day."""
import datetime as dt
import io
import sys
from pathlib import Path

import pytest
from PIL import Image

sys.path.insert(0, str(Path(__file__).resolve().parents[2]))
from scripts import dram_price_social as dram  # noqa: E402
from scripts import social_learning as sl  # noqa: E402
from scripts import social_publish as sp  # noqa: E402

NAMES = ["DDR5 16Gb (2Gx8) 4800/5600", "DDR5 16Gb (2Gx8) eTT", "DDR4 16Gb (2Gx8) 3200", "DDR4 16Gb (2Gx8) eTT",
         "DDR4 8Gb (1Gx8) 3200", "DDR4 8Gb (1Gx8) eTT", "DDR3 4Gb 512Mx8 1600/1866"]
TUESDAY = dt.date(2026, 12, 15)


def history(last=dt.date(2026, 12, 14), step=-0.5):
    days = [d for i in range(80) if (d := last - dt.timedelta(days=79 - i)).weekday() < 5]
    items = [{"item_name": name, "points": [
        {"price_date": str(d), "price": 13.765 if name.startswith("DDR3") else round(60 + n + step * i / 5, 3)}
        for i, d in enumerate(days)]} for n, name in enumerate(NAMES)]
    return {"dates": [str(d) for d in days], "items": items}


def test_compares_the_last_two_prints_by_date():
    a = dram.analyze(history(), TUESDAY)
    assert (a["mode"], a["latest"], a["base_date"]) == ("d1", dt.date(2026, 12, 14), dt.date(2026, 12, 11))
    assert [r["name"] for r in a["ordered"]][:2] == ["DDR5 16Gb", "DDR4 16Gb"]
    assert (a["ups"], a["downs"], a["flat"]) == (0, 6, 1)
    assert "당일 12/14 vs 전 거래일 12/11" in dram.captions(TUESDAY, a, sp.caption_fits)["twitter"]


def test_same_evening_print_waits_for_the_next_post():
    assert dram.analyze(history(dt.date(2026, 12, 15)), TUESDAY)["latest"] == dt.date(2026, 12, 14)


@pytest.mark.parametrize("day,mode", [(12, "d1"), (13, "w1"), (14, "m1")])
def test_days_without_a_new_print_widen_the_comparison(day, mode):
    assert dram.analyze(history(dt.date(2026, 12, 11)), dt.date(2026, 12, day))["mode"] == mode


def test_stale_record_is_refused():
    with pytest.raises(RuntimeError, match="stale"):
        dram.analyze(history(dt.date(2026, 12, 1)), TUESDAY)


def test_prices_round_like_the_page():
    assert dram.usd(69.625) == "$69.63" and dram.usd(10.975) == "$10.98" and dram.usd(1234.5) == "$1,234.50"


@pytest.mark.parametrize("step", [-0.5, 0.5, 0])
@pytest.mark.parametrize("day", [TUESDAY, dt.date(2026, 12, 16), dt.date(2026, 12, 17)])
def test_every_shape_fits_and_keeps_headline_and_tagged_link(step, day):
    a = dram.analyze(history(step=step), day)
    for service, text in dram.captions(day, a, sp.caption_fits).items():
        assert sp.caption_fits(service, text) and not sp.untagged_links(text)
        for hook in sl.FACTORS[service]["hook"]:
            for ask in ("none", "ask"):
                variant = {"hook": hook, "ask": ask, "tags": "one", "topic": "Investing", "kind": "dram"}
                root, reply, _ = sl.shape(text, service, variant, sp.caption_fits, dram.headline(day))
                assert sp.caption_fits(service, root)
                assert dram.headline(day) in root.split("\n")[:3]
                assert f"utm_campaign=dram_price-{day:%Y%m%d}" in (reply or root)


def test_hooks_talk_about_chip_prices_and_the_compared_span():
    a = dram.analyze(history(dt.date(2026, 12, 11)), dt.date(2026, 12, 13))
    text = dram.captions(dt.date(2026, 12, 13), a, sp.caption_fits)["threads"]
    assert "1주 새" in sl.hook_line(text, "question", "dram")
    assert "들고 있다면" not in sl.hook_line(text, "stake", "dram")


def test_card_is_drawn():
    png = dram.render(TUESDAY, dram.analyze(history(), TUESDAY))
    assert Image.open(io.BytesIO(png)).size == (1600, 900) and len(png) < 975_000


def test_due_at_nine_every_day():
    at = lambda h, m=0, d=13: dt.datetime(2026, 12, d, h, m, tzinfo=sp.KST)  # noqa: E731
    key = (dt.date(2026, 12, 13), "dram_price")
    assert key not in sp.due_editions(at(8, 59)) and key in sp.due_editions(at(9)) and key not in sp.due_editions(at(13))
    sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
    from app.services.social_publish_scheduler import due_slots
    assert ("2026-12-13", "dram_price") in due_slots(at(9)) and ("2026-12-13", "dram_price") not in due_slots(at(8, 59))
