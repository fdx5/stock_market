"""Render the actual execution component against synthetic aggregates, no backend/DB."""
import json
from pathlib import Path
import sys
import subprocess
from urllib.parse import parse_qs, urlsplit

from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "backend"))
from app.services import growth_acquisition as ga


def main():
    from datetime import timedelta
    anchor = {(ga.SPRINT_DAY - timedelta(days=i)).isoformat(): {"sessions": 10} for i in range(1, 8)}
    rows = [{"date": (ga.SPRINT_DAY - timedelta(days=i)).isoformat(), "sessions": 10, "verified": True, "live": False} for i in range(7, 0, -1)]
    q = {"complete": 8, "partial": 1, "missing": 1, "total": 10, "share": 80, "legacy_sessions": 20,
         "days": 1, "range_days": 7, "from": "2026-12-03", "platforms": [{"platform": "threads", "complete": 8, "partial": 1, "missing": 1}]}
    data = {"acquisition": ga.sprint(rows, {}, anchor),
            "link_audit": json.loads((ROOT / "backend/app/data/growth_link_audit.json").read_text(encoding="utf-8")),
            "traffic": {"tagging": {"quality": q, "recent": q}}}
    source = """import React from 'react';import {createRoot} from 'react-dom/client';
import Execution from './src/components/AdminGrowthExecution';import './src/components/adminGrowthControl.css';
createRoot(document.getElementById('root')).render(<main className='gc-page'><Execution data={window.fixture}/></main>);"""
    build = "import {build} from 'esbuild';const r=await build({stdin:{contents:" + json.dumps(source) + ",resolveDir:process.cwd(),loader:'tsx'},bundle:true,write:false,outdir:'fixture-out',format:'esm'});console.log(JSON.stringify(Object.fromEntries(r.outputFiles.map(f=>[f.path.endsWith('.css')?'css':'js',f.text]))));"
    bundle = json.loads(subprocess.check_output(["node", "--input-type=module", "-e", build], cwd=ROOT / "frontend", encoding="utf-8"))
    html = '''<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/growth-bundle.css"><style>body{margin:0;--text-primary:#dfedf5;--text-secondary:#a3b6c4;--surface-1:#0c1823;--page-plane:#050d15;font:16px system-ui}*{box-sizing:border-box}</style></head><body><div id="root"></div><script type="module" src="/growth-bundle.js"></script></body></html>'''
    output = ROOT / "tmp/growth-conversion-qa"
    output.mkdir(parents=True, exist_ok=True)
    with sync_playwright() as p:
        browser = p.chromium.launch(headless=True, args=["--mute-audio"])
        page = browser.new_page(viewport={"width": 1440, "height": 1000})
        errors = []
        page.on("pageerror", lambda e: errors.append(str(e)))
        def route(req):
            url = req.request.url
            if url == "http://127.0.0.1:5198/growth-fixture":
                req.fulfill(body=html, content_type="text/html")
            elif url.endswith("/growth-bundle.js"):
                req.fulfill(body=bundle["js"], content_type="text/javascript")
            elif url.endswith("/growth-bundle.css"):
                req.fulfill(body=bundle["css"], content_type="text/css")
            else:
                req.abort()
        page.route("**/*", route)
        page.add_init_script("window.fixture=" + json.dumps(data, ensure_ascii=False))
        page.goto("http://127.0.0.1:5198/growth-fixture")
        page.get_by_role("heading", name="현재 기준 20배 실행 목표").wait_for()
        for source in ("threads", "x", "bluesky", "naver_blog", "kakaotalk"):
            page.get_by_label("게시 플랫폼").select_option(source)
            for text in [e.input_value() for e in page.locator("textarea").all()]:
                params = parse_qs(urlsplit(text.splitlines()[-1]).query)
                assert params["utm_source"] == [source]
                assert params["utm_campaign"][0].startswith("sprint_")
                assert params["utm_medium"] == ["blog" if source == "naver_blog" else "share" if source == "kakaotalk" else "social"]
        for width in (1440, 390):
            page.set_viewport_size({"width": width, "height": 1000})
            page.screenshot(path=str(output / f"execution-{width}.png"), full_page=True)
            assert page.evaluate("document.documentElement.scrollWidth <= innerWidth"), f"overflow at {width}"
        assert not errors, errors
        browser.close()
    print("Growth execution: desktop/mobile, 15 tagged links, no backend or external requests; passed")


if __name__ == "__main__":
    main()
