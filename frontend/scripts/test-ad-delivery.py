"""Check the production SPA with a local AdSense stand-in. No external HTTP.
Run python scripts/test-ad-delivery.py /path/to/vite-build
"""
import sys
from pathlib import Path
from urllib.parse import urlsplit

from playwright.sync_api import sync_playwright


build = Path(sys.argv[1]).resolve()
host = "ads-fixture.invalid"
top = ".ng-map-ad-mobile .ad-zone, .ng-map-ad-top .ad-zone, .ng-home-ad-mobile .ad-zone, .ng-home-ad-top .ad-zone"


def fixture(route):
    url = urlsplit(route.request.url)
    if url.hostname == "pagead2.googlesyndication.com" and url.path.endswith("/adsbygoogle.js"):
        return route.fulfill(content_type="application/javascript", body="", headers={"Access-Control-Allow-Origin": "*"})
    if url.hostname != host:
        return route.abort()
    if url.path.startswith("/api/market/") and url.path.endswith("map"):
        items = [dict(code=f"{i:06}", name=f"Fixture {i}", sector="Test", marcap=100000-i,
                      market_cap=100000-i, close=1000, change=10, change_pct=1) for i in range(20)]
        return route.fulfill(json=dict(generated_at="2026-12-15T10:00:00", count=len(items), items=items))
    if url.path.startswith("/api/"):
        return route.fulfill(status=503, json={"detail": "Isolated test"})
    path = build / ("index.html" if route.request.resource_type == "document" else url.path.lstrip("/"))
    if path.resolve().is_relative_to(build) and path.is_file():
        return route.fulfill(path=path)
    return route.abort()


init = """
window.requests = [];
window.adsbygoogle = {push() {
  const el = [...document.querySelectorAll('ins.adsbygoogle')].find(el =>
    !el.dataset.request && el.clientWidth > 0);
  if (!el) throw new Error('No sized unit');
  el.dataset.request = String(requests.push([location.pathname,el.clientWidth]));
  el.dataset.adStatus = 'filled';
}};
"""
with sync_playwright() as pw:
    browser = pw.chromium.launch(channel="chrome", args=["--mute-audio"])
    # Account for gutters and both sides of the mobile header frame.
    # At 768px the available width is 768 - 2 * 18 - 2 * 2 = 728.
    for w, expected in [(360, 320), (390, 320), (320, 300), (768, 728), (1024, 970), (1440, 970)]:
        page = browser.new_page(viewport={"width": w, "height": 840}, has_touch=w < 900, service_workers="block")
        page.route("**/*", fixture)
        page.add_init_script(init)
        if w == 390:
            # Hold the loader until after the old eight-second response deadline.
            page.add_init_script("""document.addEventListener('load',e=>{
              if(e.target.id==='adsense-loader' && e.isTrusted) e.stopImmediatePropagation()
            }, true)""")
        page.goto(f"https://{host}/map", wait_until="domcontentloaded")
        area = page.locator(top).first
        area.wait_for(state="attached", timeout=10000)
        if w == 390:
            page.wait_for_timeout(8500)
            page.evaluate("document.getElementById('adsense-loader').dispatchEvent(new Event('load'))")
        page.wait_for_timeout(450)
        def summary():
            return area.evaluate("""a => [a.dataset.state, a.querySelector('ins')?.dataset.request,
                a.querySelector('ins')?.clientWidth, a.parentElement.clientWidth,
                a.getBoundingClientRect().width, document.documentElement.scrollWidth]""")
        first = summary()
        page.evaluate("history.pushState({},'', '/kosdaq-map');dispatchEvent(new PopStateEvent('popstate'))")
        page.wait_for_timeout(500)
        second = summary()
        page.evaluate("history.pushState({},'', '/kosdaq-map?period=1d');dispatchEvent(new PopStateEvent('popstate'))")
        page.wait_for_timeout(350)
        after_filter = summary()
        print(w, first, second, after_filter, page.evaluate('requests'))
        for measurement in (first, second, after_filter):
            state, request, width, container, frame, scroll = measurement
            assert state == 'filled' and request and width == expected, measurement
            assert width <= frame <= container and scroll <= w, measurement
        assert first[1] != second[1] == after_filter[1]
        assert page.evaluate('requests') == [['/map', expected], ['/kosdaq-map', expected]]
        if w == 360:
            page.evaluate("""() => {
              document.querySelector('.ng-map-ad-mobile ins').dataset.adStatus='unfilled';
              document.dispatchEvent(new Event('visibilitychange'));
              window.dispatchEvent(new Event('pageshow'));
            }""")
            area.wait_for(state='hidden')
            assert len(page.evaluate('requests')) == 2
            page.evaluate("history.pushState({},'', '/desk');dispatchEvent(new PopStateEvent('popstate'))")
            page.locator('.ng-home-ad-mobile .ad-zone[data-state="filled"]').wait_for(timeout=6000)
            page.wait_for_timeout(550)
            print("desk", summary())
            assert summary()[2] == expected
            page.evaluate("window.scrollTo(0,document.body.scrollHeight)")
            page.wait_for_timeout(500)
            bottom = page.locator(".ng-bottom-ad .ad-zone").first
            assert bottom.evaluate("a=>a.dataset.state==='filled' && a.querySelector('ins').clientWidth===300")
            page.evaluate("history.pushState({},'', '/global');dispatchEvent(new PopStateEvent('popstate'))")
            page.wait_for_timeout(550)
            assert area.evaluate("a => requests[Number(a.querySelector('ins').dataset.request)-1][0]") == "/global"
            page.evaluate("history.pushState({},'', '/wave-zone/rail');dispatchEvent(new PopStateEvent('popstate'))")
            page.wait_for_timeout(450)
            assert page.locator(top).count() == 0
        page.close()
    browser.close()
