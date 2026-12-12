"""Compose the /pulse-board share card (1200x630 JPEG) from a capture of the celestial scene.

    python frontend/scripts/compose-celestial-card.py <scene.png>

<scene.png> is the cinema view at 1200x630, 2x (The Glacial Court, 02:18, whale on the right).
Writes frontend/public/img/social/pulse-board-<hash>.jpg and prints its path. The words are the
page's own; no quotes or figures, because messengers cache the picture for months.
"""
import base64
import hashlib
import io
import sys
from pathlib import Path

from PIL import Image
from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[2]
OUT = ROOT / "frontend/public/img/social"
PAGE = """<!doctype html><meta charset="utf-8">
<link rel="stylesheet" href="https://cdn.jsdelivr.net/gh/orioncactus/pretendard@v1.3.9/dist/web/static/pretendard.min.css">
<style>
*{margin:0;box-sizing:border-box}
body{width:1200px;height:630px;overflow:hidden;background:#070e23 url(SCENE) center/cover;
 font-family:Pretendard,sans-serif;color:#fff;position:relative}
body:before{content:"";position:absolute;inset:0;background:
 radial-gradient(ellipse 760px 330px at 12% 6%,#050818e6,#05081899 45%,transparent 100%),
 linear-gradient(0deg,#040714fa 0,#040714e0 14%,transparent 31%);}
body:after{content:"";position:absolute;inset:14px;border:1.5px solid #ffd99a59;border-radius:20px;
 box-shadow:inset 0 0 34px #ff8a4a24}
.k{position:absolute;left:54px;top:46px;font-weight:700;font-size:23px;letter-spacing:.3em;color:#ffd48a;
 text-shadow:0 0 16px #ff9c4a99}
h1{position:absolute;left:49px;top:72px;font-weight:900;font-size:112px;line-height:1.15;letter-spacing:-.045em;white-space:nowrap;
 filter:drop-shadow(0 0 22px #ff7a3a8c) drop-shadow(0 3px 5px #03040ccc)}
h1 span{background:linear-gradient(180deg,#fff 22%,#ffe9bd 55%,#ffb45e 92%);-webkit-background-clip:text;color:transparent;padding-right:.06em}
.b{position:absolute;left:54px;right:54px;bottom:42px;display:flex;align-items:center;justify-content:space-between}
.m{font-weight:700;font-size:34px;letter-spacing:-.015em;text-shadow:0 2px 8px #000c}
.m i{font-style:normal;color:#ffc06c;margin:0 11px}.m b{font-weight:900;color:#ffd48a;margin-left:12px}
.s{font-weight:800;font-size:27px;letter-spacing:.02em;padding:9px 22px;border-radius:99px;border:1.5px solid #ffd48aa6;background:#0a0d20b8;color:#fff3da}
</style><p class="k">KOSPIMAP · MARKET PULSE</p><h1><span>증시 전광판</span></h1>
<div class="b"><p class="m">코스피<i>·</i>코스닥<i>·</i>나스닥100 <b>TOP 100 실시간</b></p><p class="s">kospimap.com</p></div>"""

scene = "data:image/png;base64," + base64.b64encode(Path(sys.argv[1]).read_bytes()).decode()
with sync_playwright() as api:
    browser = api.chromium.launch(channel="chrome", args=["--mute-audio"])
    page = browser.new_page(viewport={"width": 1200, "height": 630}, device_scale_factor=2)
    page.set_content(PAGE.replace("SCENE", scene), wait_until="networkidle")
    page.evaluate("document.fonts.ready")
    assert page.evaluate("document.fonts.check('900 112px Pretendard','증')")
    shot = page.screenshot()
    browser.close()

card = Image.open(io.BytesIO(shot)).convert("RGB").resize((1200, 630), Image.LANCZOS)
buf = io.BytesIO()
card.save(buf, "JPEG", quality=91, subsampling=0, optimize=True, progressive=True)
path = OUT / f"pulse-board-{hashlib.sha1(buf.getvalue()).hexdigest()[:10]}.jpg"
path.write_bytes(buf.getvalue())
print(path.relative_to(ROOT).as_posix(), len(buf.getvalue()))
