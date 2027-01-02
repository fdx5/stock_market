import { serviceForPath, serviceLink } from "../markets/catalog";
import ShareButton from "../growth/ShareButton";
import "../growth/market-pulse.css";
import "../markets/neoResearch.css";
import "../markets/researchControls.css";
import { lazy, Suspense, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { Link } from "../router";
import { useLanguage } from "../i18n/LanguageContext";
import { useMarketIndices } from "../useMarketIndices";
import { useMarketTicker } from "../useMarketTicker";
import { pct } from "../desk2/lib";
import Colophon from "../desk2/Colophon";
import { NEO_EMBLEM, NEO_FEATURED, NEO_GROUPS, NEO_NEW, neoRouteFamily, neoHeaderCurrentTone, routeLabel } from "./navigation";
import { setFxLevel, useDesignMode, useFxLevel, setFrameLight, useFrameLight, setTone, useTone } from "./settings";
import NeoIcon from "./NeoIcon";
import RainbowStar from "./RainbowStar";
import GoldLabel from "./GoldLabel";
import NeoLogo from "./NeoLogo";
import NeoBackdrop from "./NeoBackdrop";
import MobileMenuTree from "./MobileMenuTree";
import { pauseBackdrops } from "../pageCovered";
import GoldCursor from "./GoldCursor";
import NeoHeaderClocks from "./NeoHeaderClocks";
import NeoHeaderCurrent from "./NeoHeaderCurrent";
import KospiNightBadge from "./KospiNightBadge";
import NasdaqFuturesBadges from "./NasdaqFuturesBadges";
import TreasuryHeaderBadge from "./TreasuryHeaderBadge";
import { showNightQuote, showNasdaqFutures, showOpenNasdaqFutures } from "./nightQuoteRoutes";
import { useBroadsheetFonts } from "../desk2/fonts";
import { reportExchange, reportHotIssue } from "../useActivityTracking";
import DeskBgm from "../desk2/DeskBgm";
import { attachDeskBgm, useDeskBgm } from "../desk2/deskBgmStore";
import BookmarkButton from "../components/BookmarkButton";
import { MARKET_ASSETS, marketAssetPath } from "../marketAssets";
import "../desk2/desk2.css";
import "./neo.css";
import "./neoPages.css";
import "./neoCommand.css";
import "./controlCompare.css";
import "./neoAtlas.css";
import "./cyberEffects.css";
import "./communityLinks.css";
import "./neoLight.css";
import "./hotIssueEntry.css";
import HotIssueTicker from "./HotIssueTicker";
import AdZone, { AdRailContext, SHELL_RAIL_MEDIA, useMediaQuery } from "./AdZone";
import { adRoute } from "./AdSenseBanner";

const Finder = lazy(() => import("../desk2/Finder"));
const MoneyFlow3D = lazy(() => import("./MoneyFlow3D"));
const TOP_AD_PATHS = new Set(["/space", "/desk", "/global", "/world-markets", "/themes", "/wave-zone", "/movers", "/market-brief", "/ai-prediction", "/ai-prediction/grading", "/kospi-100", "/kosdaq-100", "/nasdaq-100"]);
const MONEY_RAIL_PATHS = new Set(["/desk", "/global", "/world-markets", "/kospi-100", "/kosdaq-100", "/nasdaq-100"]);
const MAP_DESTINATIONS = [
  ["/map", "코스피", "KOSPI"], ["/kosdaq-map", "코스닥", "KOSDAQ"],
  ["/sp500-map", "S&P 500", "S&P 500"], ["/nasdaq-map", "나스닥", "NASDAQ"], ["/nasdaq100-map", "나스닥100", "NASDAQ 100"],
  ["/dow-map", "다우 30", "DOW 30"], ["/my-heatmap", "나만의 맵", "My map"],
] as const;
/** US benchmarks on the belt, each opening its own index page. */
const PULSE_US = [["^DJI", "DOW", "/dow"], ["^GSPC", "S&P 500", "/sp500"], ["^IXIC", "NASDAQ", "/nasdaq"], ["^NDX", "NASDAQ 100", "/nasdaq100"]] as const;
function NeoPulse({ globalOnly = false }: { globalOnly?: boolean }) {
  const { kospi, kosdaq } = useMarketIndices();
  const ticker = useMarketTicker();
  const { lang } = useLanguage();
  const pulseAssets = ["usd-krw", "wti", "gold", "bitcoin"].map(key => MARKET_ASSETS.find(asset => asset.key === key)!);
  const quote = (symbol: string) => ticker.find(item => item.symbol === symbol);
  const values = [
    { name: "KOSPI", price: kospi?.close, change: kospi?.change_pct, to: "/kospi" },
    { name: "KOSDAQ", price: kosdaq?.close, change: kosdaq?.change_pct, to: "/kosdaq" },
    ...PULSE_US.map(([symbol, name, to]) => ({ name, price: quote(symbol)?.price, change: quote(symbol)?.change_pct, to, us: true })),
    ...pulseAssets.map(asset => ({ name: asset.code.replace(/ /g, ""), price: quote(asset.symbol)?.price, change: quote(asset.symbol)?.change_pct, to: marketAssetPath(asset.symbol) ?? "/" })),
  ].filter(item => !globalOnly || !["KOSPI", "KOSDAQ", "NASDAQ", "DOW"].includes(item.name));
  const item = (value: typeof values[number], copy: boolean) => <Link key={(copy ? "copy-" : "") + value.name} to={value.to} data-quote={"us" in value && value.us ? "us" : undefined} tabIndex={copy ? -1 : undefined} title={lang === "ko" ? `${value.name} 상세 보기` : `Open ${value.name}`}><span>{value.name}</span><b>{value.price != null && Number.isFinite(value.price) && value.price > 0 ? value.price.toLocaleString("en-US", { maximumFractionDigits: 2 }) : "—"}</b><em className={value.change == null ? "" : value.change > 0 ? "is-up" : value.change < 0 ? "is-down" : "is-flat"}>{pct(value.change)}</em></Link>;
  /* The belt scrolls right to left on a loop. It renders the list twice so the loop
     has no seam; the second copy is hidden from assistive tech and the tab order.
     Hover or keyboard focus holds it still, and reduced motion / Minimal FX leave a
     plain, swipeable row. */
  return <div className="ng-pulse"><span className="ng-pulse-label"><i /> MARKET PULSE</span><div className="ng-pulse-values" aria-label={lang === "ko" ? "주요 지수·자산 시세" : "Key indices and assets"}><div className="ng-pulse-track"><div className="ng-pulse-run">{values.map(value => item(value, false))}</div><div className="ng-pulse-run" aria-hidden="true">{values.map(value => item(value, true))}</div></div></div></div>;
}

export default function NeoShell({ path, children }: { path: string; children: ReactNode }) {
  const frameLight = useFrameLight();
  const design = useDesignMode();
  useBroadsheetFonts();
  const fx = useFxLevel();
  const tone = useTone();
  const { lang, setLang } = useLanguage();
  const L = (ko: string, en: string) => lang === "ko" ? ko : en;
  const [panel, setPanel] = useState<"menu" | "settings" | null>(null);
  const [finder, setFinder] = useState(false);
  const [filter, setFilter] = useState("");
  const [phone, setPhone] = useState(() => matchMedia("(max-width: 767px)").matches);
  useEffect(() => {
    const media = matchMedia("(max-width: 767px)");
    const sync = () => setPhone(media.matches);
    media.addEventListener("change", sync); return () => media.removeEventListener("change", sync);
  }, []);
  useEffect(() => { if (panel || finder) return pauseBackdrops(); }, [panel, finder]);
  const [, refreshContext] = useState(0);
  useEffect(() => { const refresh = () => refreshContext(n => n + 1); window.addEventListener("research:context", refresh); return () => window.removeEventListener("research:context", refresh); }, []);
  const panelRef = useRef<HTMLDivElement>(null);
  const returnFocus = useRef<HTMLElement | null>(null);
  const close = () => { setPanel(null); setFinder(false); returnFocus.current?.focus(); };
  const open = (next: "menu" | "settings" | "search", origin?: HTMLElement) => {
    returnFocus.current = origin ?? (document.activeElement instanceof HTMLElement ? document.activeElement : null);
    setFilter("");
    if (next === "search") { setPanel(null); setFinder(true); } else { setFinder(false); setPanel(next); }
  };
  useEffect(() => { setPanel(null); setFinder(false); }, [path]);
  useEffect(() => {
    const show = () => open("search");
    window.addEventListener("neo:search", show);
    return () => window.removeEventListener("neo:search", show);
  }, []);
  useEffect(() => {
    if (design !== "neo") return;
    const key = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      const typing = target?.isContentEditable || target?.matches("input,textarea,select");
      if (((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "k") || (event.key === "/" && !typing && !panel && !finder)) {
        event.preventDefault(); event.stopImmediatePropagation(); finder ? close() : open("search");
      } else if (event.key === "Escape" && panel) { event.preventDefault(); event.stopImmediatePropagation(); close(); }
    };
    window.addEventListener("keydown", key, true);
    return () => window.removeEventListener("keydown", key, true);
  }, [design, panel, finder]);
  useEffect(() => {
    if (!panel) return;
    const previous = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    // Keep mobile navigation from opening the virtual keyboard on entry.
    const mobileMenu = panel === "menu" && phone;
    const initial = (mobileMenu ? null : panelRef.current?.querySelector<HTMLElement>("input")) ?? panelRef.current?.querySelector<HTMLElement>("button,a");
    initial?.focus();
    const trap = (event: KeyboardEvent) => {
      if (event.key !== "Tab") return;
      const elements = [...(panelRef.current?.querySelectorAll<HTMLElement>("a[href],button:not(:disabled),input,select,[tabindex='0']") ?? [])].filter(el => el.getClientRects().length > 0);
      const first = elements[0], last = elements[elements.length - 1];
      if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus(); }
      if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus(); }
    };
    document.addEventListener("keydown", trap);
    return () => { document.body.style.overflow = previous; document.removeEventListener("keydown", trap); };
  }, [panel, phone]);

  /* The solar-system entrance is a full page of its own: no header, footer or
     sidebar. The music already playing carries on (the entrance holds the
     player), and only the current track's controls float over the scene. */
  const solar = path === "/hub" || path === "/type2";
  /* Phones: the ticker + music rail (76px) tucks under the header while the
     reader scrolls down and returns on any scroll up, so the fixed chrome
     stops eating a fifth of the screen. */
  useEffect(() => {
    const phone = window.matchMedia("(max-width: 899px)"), root = document.documentElement;
    let last = window.scrollY, frame = 0;
    const update = () => {
      frame = 0;
      const y = window.scrollY, hide = phone.matches && y > 160 && y > last + 4;
      if (hide) root.dataset.ngRail = "hidden";
      else if (y < last - 4 || y <= 160 || !phone.matches) delete root.dataset.ngRail;
      if (Math.abs(y - last) > 4) last = y;
    };
    const onScroll = () => { if (!frame) frame = requestAnimationFrame(update); };
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => { window.removeEventListener("scroll", onScroll); cancelAnimationFrame(frame); delete root.dataset.ngRail; };
  }, []);
  const bgm = useDeskBgm();
  useEffect(() => solar ? attachDeskBgm() : undefined, [solar]);
  const family = neoRouteFamily(path);
  const stockMap = MAP_DESTINATIONS.some(([to]) => to === path);
  const mapDesktop = useMediaQuery("(min-width: 900px)") && stockMap;
  const waveZone = path === "/wave-zone" || path === "/wave-zone/" || path === "/wave-zone/rail" || path === "/wave-zone/rail/";
  const exchange = path === "/exchange" || path === "/exchange/";
  const shellRef = useRef<HTMLDivElement>(null);
  const workspaceRef = useRef<HTMLDivElement>(null);
  const contextRef = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  // Google AdSense stamps inline `height: auto !important; min-height: 0px !important;` on ancestor containers
  // and injects `.google-auto-placed` nodes while browsing ad-enabled pages; on SPA navigation into an immersive
  // 3D workspace (/exchange etc.), those leftover styles/nodes collapse the viewport height to its 240px minimum.
  useLayoutEffect(() => {
    if (family !== "immersive") return;
    const targets = [
      shellRef.current,
      workspaceRef.current,
      contextRef.current,
      contentRef.current,
      document.getElementById("root"),
    ].filter((el): el is HTMLElement => el !== null);
    const clean = () => {
      for (const el of targets) {
        if (el.style.height) el.style.removeProperty("height");
        if (el.style.minHeight) el.style.removeProperty("min-height");
      }
      shellRef.current?.querySelectorAll(".google-auto-placed").forEach(node => node.remove());
    };
    clean();
    if (typeof MutationObserver === "undefined") return;
    const observer = new MutationObserver(clean);
    for (const el of targets) {
      observer.observe(el, { attributes: true, attributeFilter: ["style"], childList: true });
    }
    return () => observer.disconnect();
  }, [family, path]);
  // Stock maps: AdSense also stamps `height:auto / min-height:0 !important` on the containers around an ad
  // it places. When that reaches the map's own boxes (pan → surface → canvas, or the desktop shell rows) the
  // map collapses to 0 px. Only the map chain is restored; ads and their wrappers keep their styles.
  useLayoutEffect(() => {
    const shell = shellRef.current;
    if (!stockMap || !shell) return;
    let windowStart = 0, count = 0;
    const clean = () => {
      const now = performance.now();
      if (now - windowStart > 5_000) { windowStart = now; count = 0; }
      if (count > 40) return; // never fight a script that keeps re-stamping
      const pan = shell.querySelector<HTMLElement>(".stock-map-pan");
      const boxes = new Set<HTMLElement>([shell]);
      for (const el of [workspaceRef.current, contentRef.current]) if (el) boxes.add(el);
      for (let el = pan; el && el !== shell; el = el.parentElement) boxes.add(el);
      const canvas = pan?.querySelector<HTMLElement>(".stock-map-surface > .kospi-map-canvas");
      if (canvas) boxes.add(canvas);
      for (const el of boxes) for (const prop of ["height", "min-height", "max-height"]) {
        if (el.style.getPropertyPriority(prop) === "important") { el.style.removeProperty(prop); count++; }
      }
      const surface = pan?.querySelector<HTMLElement>(".stock-map-surface");
      const size = surface?.dataset.size;
      if (surface && size) for (const prop of ["width", "height", "min-height", "max-height"]) {
        if (surface.style.getPropertyPriority(prop) === "important") {
          surface.style.removeProperty(prop); count++;
          if (prop === "width" || prop === "height") surface.style.setProperty(prop, size);
        }
      }
    };
    clean();
    if (typeof MutationObserver === "undefined") return;
    const observer = new MutationObserver(records => {
      if (records.some(r => r.type === "childList" || (r.target as HTMLElement).getAttribute("style")?.includes("!important"))) clean();
    });
    observer.observe(shell, { attributes: true, attributeFilter: ["style"], childList: true, subtree: true });
    return () => observer.disconnect();
  }, [stockMap, path]);
  // Stock maps fill a fixed-height frame, so an in-page auto ad AdSense slips into the map's
  // boxes has no room and paints over the bottom of the map (2026-12-07). Each one is lifted
  // out of the flow and stacked just below the map frame instead; the ad itself stays.
  // A bottom anchor ad overlays the page, so the frame ends that much higher while it shows.
  useLayoutEffect(() => {
    const shell = shellRef.current;
    if (!stockMap || !shell) return;
    let frame = 0;
    const place = () => {
      frame = 0;
      let offset = 0;
      shell.querySelectorAll<HTMLElement>(".google-auto-placed").forEach(ad => {
        if (ad.closest(".ng-map-ad-top, .ng-map-ad-mobile, .ng-ad-rail")) return;
        const set = (prop: string, value: string) => { if (ad.style.getPropertyValue(prop) !== value) ad.style.setProperty(prop, value, "important"); };
        set("position", "absolute"); set("left", "0px"); set("right", "0px"); set("margin", "8px 0 0");
        set("top", `calc(100% + ${offset}px)`);
        offset += ad.offsetHeight + 8;
      });
      shell.style.setProperty("--ng-map-auto-ads-h", `${offset}px`);
      let anchor = 0;
      document.querySelectorAll<HTMLElement>("ins.adsbygoogle[data-anchor-status], ins.adsbygoogle-noablate").forEach(ins => {
        if (getComputedStyle(ins).position !== "fixed" || ins.getAttribute("data-anchor-status") === "dismissed") return;
        const r = ins.getBoundingClientRect();
        if (r.height > 0 && r.bottom >= window.innerHeight - 2 && r.top > window.innerHeight / 2) anchor = Math.max(anchor, Math.ceil(window.innerHeight - r.top));
      });
      shell.style.setProperty("--ng-map-anchor-h", `${anchor}px`);
    };
    const schedule = () => { if (!frame) frame = requestAnimationFrame(place); };
    place();
    // Only ad nodes matter; map tiles re-render constantly and must not trigger layout reads.
    const isAd = (node: Node) => node instanceof HTMLElement && (node.matches(".google-auto-placed, ins.adsbygoogle") || node.querySelector(".google-auto-placed") !== null);
    const observer = new MutationObserver(records => {
      if (records.some(r => r.type === "attributes" || [...r.addedNodes, ...r.removedNodes].some(isAd))) schedule();
    });
    observer.observe(shell, { childList: true, subtree: true });
    observer.observe(document.body, { childList: true });
    document.querySelectorAll("ins.adsbygoogle-noablate").forEach(ins => observer.observe(ins, { attributes: true, attributeFilter: ["style", "data-anchor-status"] }));
    const timer = window.setInterval(schedule, 2_000);
    window.addEventListener("resize", schedule);
    return () => {
      observer.disconnect(); window.clearInterval(timer); window.removeEventListener("resize", schedule);
      if (frame) cancelAnimationFrame(frame);
      shell.style.removeProperty("--ng-map-auto-ads-h"); shell.style.removeProperty("--ng-map-anchor-h");
    };
  }, [stockMap, path]);
  // Desktop stock maps: the page is one ad-row taller than the screen, so scrolling by
  // exactly the ad's height leaves header + map filling the whole screen.
  const mapAdRef = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const shell = shellRef.current, ad = mapAdRef.current;
    if (!mapDesktop || !shell || !ad) return;
    const update = () => shell.style.setProperty("--ng-map-ad-h", `${Math.ceil(ad.getBoundingClientRect().height)}px`);
    update();
    const ro = new ResizeObserver(update);
    ro.observe(ad);
    return () => { ro.disconnect(); shell.style.removeProperty("--ng-map-ad-h"); };
  }, [mapDesktop, path]);
  /* 관제홈 (/?command): like the stock maps, a banner above the header on desktop and
     at the top of the content on phones. The header stays sticky; the fixed sidebar
     starts under the banner and slides up with it as the banner scrolls away. */
  const commandHome = path === "/" && new URLSearchParams(window.location.search).has("command");
  // 우주 힐링 갤러리 (/space) and stock detail pages carry the same banner above the header (12-09).
  const stockDetail = /^\/stock\/[^/]+(\/|$)/.test(path);
  // 12-09: the market desks, boards, briefs, forecasts and TOP 100 rankings carry it too.
  const routePath = path.length > 1 ? path.replace(/\/+$/, "") : path;
  // Wave Zone opens as a full-screen scene on phones and tablets, which would cover the banner: desktop only there.
  const sceneCovers = useMediaQuery("(pointer: coarse), (max-width: 1024px)") || /Android|webOS|iPhone|iPad|iPod|BlackBerry|IEMobile|Opera Mini/i.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
  const topAdPage = commandHome || stockDetail || (TOP_AD_PATHS.has(routePath) && !(waveZone && sceneCovers)) || path.startsWith("/pulse-board") || /^\/(movers|market-brief|themes|hot-issues)(\/|$)/.test(path);
  // "지금 돈이 몰린 곳" above the right rail ad (same panel as the command home).
  const moneyRail = stockDetail || MONEY_RAIL_PATHS.has(routePath) || /^\/(themes|market-brief|hot-issues|movers)(\/|$)/.test(path);
  const homeAdDesktop = useMediaQuery("(min-width: 900px)") && topAdPage;
  const homeAdRef = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const shell = shellRef.current, ad = homeAdRef.current;
    if (!homeAdDesktop || !shell || !ad) return;
    let height = 0, frame = 0;
    const apply = () => { frame = 0; shell.style.setProperty("--ng-top-ad-shift", `${Math.max(0, height - window.scrollY)}px`); };
    const measure = () => { height = Math.ceil(ad.getBoundingClientRect().height); apply(); };
    const onScroll = () => { if (!frame) frame = requestAnimationFrame(apply); };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(ad);
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => { ro.disconnect(); window.removeEventListener("scroll", onScroll); cancelAnimationFrame(frame); shell.style.removeProperty("--ng-top-ad-shift"); };
  }, [homeAdDesktop, path]);
  const scorecard = path === "/ai-prediction/grading";
  const currentTone = neoHeaderCurrentTone(path, window.location.search);
  const showCurrent = !mapDesktop && family !== "immersive" && frameLight && fx !== "minimal";
  const current = (to: string) => to.split("?")[0] === path || ((to === "/themes" || to === "/movers") && path.startsWith(`${to}/`));
  /* Wide screens: one sticky ad column beside every content page (not the
     home, which lays out its own, nor maps and full-screen scenes). While it
     shows, the pages' in-content breaks stand down; if it stays unfilled,
     the column folds away and the breaks come back. */
  const wide = useMediaQuery(SHELL_RAIL_MEDIA);
  // Laptops & tablets have no right rail: 돈이 몰린 곳 becomes a full-width band at the end of the page.
  const midWidth = useMediaQuery("(min-width: 768px) and (max-width: 1679px)");
  const [railState, setRailState] = useState<"pending" | "filled" | "empty">("pending");
  useEffect(() => setRailState("pending"), [path]);
  const rail = wide && path !== "/" && family !== "map" && family !== "immersive" && !path.startsWith("/pulse-board") && adRoute(path);
  const railActive = rail && railState !== "empty";
  // Phones: no extra strip above the footer; auto ads fill that stretch, as before 12-13.
  const footerAd = useMediaQuery("(min-width: 900px)");
  const hasFooter = family !== "immersive" && family !== "map" && !path.startsWith("/pulse-board");
  const navLink = (link: readonly [string, string, string]) => {
    const service = serviceForPath(link[0]), params = new URLSearchParams(window.location.search);
    const code = path.match(/^\/stock\/([A-Za-z0-9.-]+)/)?.[1] ?? params.get("code") ?? undefined;
    const market = params.get("market") ?? (code && /^[A-Za-z]/.test(code) ? "nasdaq" : "kospi");
    const to = link[0] === "/" ? "/?command" : service ? serviceLink(link[0], {code, market, region: params.get("region") ?? undefined}) : link[0];
    return <Link key={link[0]} to={to} className={link[0] === "/my-invest" ? "ng-invest-link" : NEO_FEATURED.has(link[0]) ? "ng-gold-link" : undefined} aria-current={current(link[0]) ? "page" : undefined} onClick={link[0] === "/hot-issues" ? () => reportHotIssue("entry:menu", "메뉴") : link[0] === "/exchange" ? () => reportExchange("entry:menu", "메뉴") : undefined}><span>{link[0] === "/my-invest" ? <span className="ng-invest-shine">{link[lang === "ko" ? 1 : 2]}</span> : NEO_FEATURED.has(link[0]) ? <GoldLabel text={link[lang === "ko" ? 1 : 2]} /> : link[lang === "ko" ? 1 : 2]}{NEO_EMBLEM.has(link[0]) && <RainbowStar />}{NEO_NEW.has(link[0]) && <b className="ng-new-badge" aria-label={L("새 메뉴", "New")}>N</b>}</span><NeoIcon name="chevron" /></Link>;
  };
  if (solar || path === "/christmas" || path === "/christmas/") return <div className="ng-shell ng-shell--solar">
    <GoldCursor />
    <main className="ng-solar-page" id="neo-content" tabIndex={-1}>{children}</main>
    {solar && bgm.on && <div className="d2 d2-bgm-float ng-solar-bgm"><DeskBgm variant="strip" /></div>}
    {finder && <Suspense fallback={null}><div className="d2 ng-finder-host"><Finder open={finder} onClose={close} /></div></Suspense>}
  </div>;
  // Support link + music player, right of the pulse belt on every page, maps included.
  const audioToolbar = <div className="d2 ng-audio-toolbar"><Link to="/support" className="ng-audio-support" aria-label={L("커피 한 잔 후원", "Support with a coffee")}><NeoIcon name="coffee" /><span>{L("후원", "Support")}</span></Link><DeskBgm variant="header" /></div>;
  return <div ref={shellRef} className={`ng-shell${commandHome ? " ng-command-home" : ""} ng-family-${family}${mapDesktop ? " ng-stock-map-shell" : ""}${stockMap ? " ng-stock-map" : ""}${homeAdDesktop ? " ng-home-ad-shell" : ""}`} data-workspace={exchange ? "exchange" : path === "/desk" ? "kr" : path === "/global" ? "us" : "atlas"}>
    {!mapDesktop && !exchange && !waveZone && !scorecard && !path.startsWith("/pulse-board") && <NeoBackdrop />}
    <GoldCursor />
    <a className="ng-skip" href="#neo-content">{L("본문 바로가기", "Skip to content")}</a>
    {mapDesktop && <div ref={mapAdRef} className="ng-map-ad-top"><AdZone kind="break" /></div>}
    {homeAdDesktop && <div ref={homeAdRef} className="ng-home-ad-top"><AdZone kind="break" /></div>}
    <header className="ng-header" data-current-tone={currentTone}>
      <button type="button" className="ng-phone-menu-toggle" onClick={event => open("menu", event.currentTarget)} aria-label={L("메뉴 열기", "Open menu")} aria-expanded={panel === "menu"} aria-controls="neo-navigation-menu" aria-haspopup="dialog"><NeoIcon name="menu" /></button>
      <Link to="/?command" className="ng-brand" aria-label={L("관제 홈", "Command home")}><NeoLogo className="ng-brand-logo" /><span className="ng-brand-phone"><NeoLogo symbolOnly /><strong>KOSPIMAP</strong></span></Link>
      <nav className="ng-primary-nav" aria-label={L("주요 메뉴", "Primary navigation")}>
        {(mapDesktop ? MAP_DESTINATIONS : [["/desk", "마켓", "Markets"], ["/map", "맵", "Maps"], ["/etf/kr", "ETF", "ETF"], ["/market-brief", "인텔리전스", "Intelligence"]]).map(([to, ko, en]) => <Link key={to} to={to} aria-current={path === to || to === "/etf/kr" && path.startsWith("/etf/") ? "page" : undefined}>{L(ko, en)}</Link>)}
      </nav>
      <button type="button" className="ng-search-trigger" onClick={event => open("search", event.currentTarget)} aria-label={L("종목 및 페이지 검색", "Search stocks and pages")}><NeoIcon name="search" /><span>{L("종목 · 코드 · 페이지 검색", "Search stocks, symbols, pages")}</span><kbd>⌘ K</kbd></button>
      <div className="ng-header-tools"><div className="ng-tone" role="group" aria-label={L("화면 테마", "Colour theme")} data-tone={tone}><i className="ng-tone-thumb" aria-hidden="true" /><button type="button" aria-pressed={tone === "light"} onClick={() => setTone("light")} aria-label={L("화이트 테마", "Light theme")} title={L("화이트 테마", "Light theme")}><svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="4.2" /><path d="M12 2.5v2.2M12 19.3v2.2M2.5 12h2.2M19.3 12h2.2M5.3 5.3l1.55 1.55M17.15 17.15l1.55 1.55M5.3 18.7l1.55-1.55M17.15 6.85l1.55-1.55" /></svg></button><button type="button" aria-pressed={tone === "dark"} onClick={() => setTone("dark")} aria-label={L("블랙 테마", "Dark theme")} title={L("블랙 테마", "Dark theme")}><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20.2 14.6A8.4 8.4 0 0 1 9.4 3.8a8.4 8.4 0 1 0 10.8 10.8Z" /></svg></button></div><button type="button" className="ng-language" onClick={() => setLang(lang === "ko" ? "en" : "ko")} aria-label={L("영어로 전환", "Switch to Korean")}>{lang === "ko" ? "EN" : "KO"}</button><button type="button" className="ng-display-settings-trigger" onClick={event => open("settings", event.currentTarget)} aria-label={L("화면 설정", "Display settings")}><NeoIcon name="settings" /></button><button type="button" className="ng-menu-trigger" onClick={event => open("menu", event.currentTarget)} aria-label={L("전체 메뉴", "All destinations")}><NeoIcon name="menu" /></button></div>
      <NeoHeaderClocks />
      {showCurrent && <NeoHeaderCurrent tone={currentTone} />}
    </header>
    {mapDesktop && <div className="ng-map-pulse"><NeoPulse />{audioToolbar}</div>}
    {!mapDesktop && <div className="ng-top-rail"><NeoPulse globalOnly={commandHome} />{audioToolbar}{showCurrent && <NeoHeaderCurrent tone={currentTone} placement="pulse" />}</div>}
    <aside className="ng-sidebar" aria-label={L("워크스페이스 탐색", "Workspace navigation")}>
      <div className="ng-sidebar-cap"><span>WORKSPACE</span><b>01 / KOSPIMAP</b></div>
      {NEO_GROUPS.map(group => {
        const limit = mapDesktop ? (group.id === "maps" ? 2 : group.id === "markets" ? 4 : 2)
          : group.id === "explore" || group.id === "maps" ? group.links.length : group.id === "markets" ? 10 : 4;
        const visible = (to: string, index: number) => index < limit + (group.id === "markets" ? 1 : 0) || to === "/hot-issues" || current(to);
        const primary = group.links.filter(([to], index) => visible(to, index));
        const remaining = group.links.filter(([to], index) => !visible(to, index));
        return <div className="ng-nav-group" key={group.id}><h2><NeoIcon name={group.icon} />{L(group.ko, group.en)}</h2><nav>{primary.map(navLink)}</nav>{remaining.length > 0 && <details className="ng-nav-more"><summary><span>{L("더 보기", "More")}</span><small>{remaining.length}</small><NeoIcon name="chevron" /></summary><nav>{remaining.map(navLink)}</nav></details>}</div>;
      })}
      <button type="button" className="ng-directory-button" onClick={event => open("menu", event.currentTarget)}><NeoIcon name="layers" />{L("전체 서비스", "All destinations")}<span>↗</span></button>
      <div className="ng-sidebar-foot"><span className="ng-status-dot" /> NEO GENESIS <small>MARKET INTELLIGENCE SYSTEM</small></div>
    </aside>
    {showCurrent && <NeoHeaderCurrent tone="violet" placement="sidebar" />}
    <div ref={workspaceRef} className="ng-workspace">
      <div ref={contextRef} className="ng-context">
        {commandHome ? <span className="ng-home-title">{L("관제홈", "Home")}</span> : <span><Link to="/">KOSPIMAP</Link><i>/</i>{routeLabel(path, lang)}</span>}
        {exchange && <span className="ng-exchange-slot" />}
        {!commandHome && <HotIssueTicker path={path} />}
        {!commandHome && showNightQuote(path, window.location.search) && <div className="ng-market-quotes">
          {showNasdaqFutures(path) ? <NasdaqFuturesBadges /> : <KospiNightBadge />}
          {showOpenNasdaqFutures(path) && <NasdaqFuturesBadges openOnly />}
          <TreasuryHeaderBadge />
        </div>}
        <span className="ng-audience-slot" />
        <ShareButton path={path} search={window.location.search} title={path.startsWith("/community/") ? `${routeLabel(path, lang)} | K Stock Hub` : undefined} />
        <button type="button" onClick={event => open("menu", event.currentTarget)} aria-label={L("다른 워크스페이스", "Change workspace")}><NeoIcon name="layers" /></button>
      </div>
      <div ref={contentRef} className={`ng-content${path === "/" ? " ng-content--atlas" : ""}${rail ? " ng-content--ad-rail" : ""}`} id="neo-content" tabIndex={-1}>
        {stockMap && !mapDesktop && <div className="ng-map-ad-mobile"><AdZone kind="break" /></div>}
        {topAdPage && !homeAdDesktop && <div className="ng-home-ad-mobile"><AdZone kind="break" /></div>}
        {family === "map" && !mapDesktop && <nav className="ng-map-switcher" aria-label={L("시장 지도 전환", "Switch market map")}>
          <div><span>{L("시장 지도", "MARKET MAPS")}</span><small>{L("다른 시장으로 바로 이동", "Go directly to another market")}</small></div>
          <div>{MAP_DESTINATIONS.map(([to, ko, en]) => <Link key={to} to={to} aria-current={path === to ? "page" : undefined}>{L(ko, en)}</Link>)}</div>
        </nav>}
        <AdRailContext.Provider value={railActive}>{children}</AdRailContext.Provider>
        {moneyRail && !rail && midWidth && <div className="ng-money-band"><Suspense fallback={null}><MoneyFlow3D variant="band" /></Suspense></div>}
        {rail && <aside className="ng-ad-rail" data-state={railState} data-money={moneyRail ? "" : undefined}>{moneyRail && <Suspense fallback={null}><MoneyFlow3D variant="cube" /></Suspense>}<AdZone key={path} kind="rail" onState={setRailState} /></aside>}
      </div>
      {/* The page's last ad is always a horizontal strip above the footer; auto ads stay out of the footer (adZone.css). */}
      {hasFooter && footerAd && (topAdPage || adRoute(path)) && <div className="ng-bottom-ad"><AdZone key={path} kind="break" lazy withRail /></div>}
      {hasFooter && <div className="ng-footer d2"><Colophon home="/" /><div className="ng-footer-extras"><a href="https://voltaris-nyyo.onrender.com/" target="_blank" rel="noopener noreferrer">VOLTARIS ↗</a><Link to="/support">{L("커피 한 잔 후원", "Support this project")} ↗</Link><button type="button" onClick={() => window.print()}>{L("인쇄 / PDF", "Print / PDF")}</button></div></div>}
    </div>
    <nav className="ng-mobile-nav" aria-label={L("하단 탐색", "Bottom navigation")}>
      {[["/", "home", "홈", "Home"], ["/map", "map", "맵", "Maps"], ["/desk", "chart", "시장", "Markets"], ["/news", "news", "뉴스", "News"], ["/hot-issues", "bolt", "핫이슈", "Issues"]].map(([to, icon, ko, en]) => <Link key={to} to={to === "/" ? "/?command" : to} aria-label={to === "/hot-issues" ? L("오늘의 핫이슈", "Today's hot issues") : undefined} aria-current={path === to || (to === "/hot-issues" && path.startsWith("/hot-issues/")) ? "page" : undefined} onClick={to === "/hot-issues" ? () => reportHotIssue("entry:menu", "모바일 하단 메뉴") : undefined}><NeoIcon name={icon} /><span>{L(ko, en)}</span></Link>)}<button type="button" onClick={event => open("menu", event.currentTarget)} aria-label={L("전체 메뉴", "All destinations")}><NeoIcon name="menu" /><span>{L("더보기", "More")}</span></button>
    </nav>
    {panel && <div className="ng-modal-scrim" onClick={close}><div className={`ng-dialog ng-dialog-${panel}`} id={panel === "menu" ? "neo-navigation-menu" : undefined} ref={panelRef} role="dialog" aria-modal="true" aria-labelledby="ng-dialog-title" onClick={event => event.stopPropagation()}><div className="ng-dialog-head"><div><span className="ng-kicker">KOSPIMAP / CONTROL CENTER</span><h2 id="ng-dialog-title">{panel === "menu" && phone ? L("메뉴", "Menu") : panel === "menu" ? L("모든 시장, 하나의 관제석", "Your market command center") : L("나의 관제 환경", "Your command environment")}</h2></div><button type="button" className="ng-icon-button" onClick={close} aria-label={L("닫기", "Close")}><NeoIcon name="close" /></button></div>
      {panel === "menu" ? (phone ? <MobileMenuTree path={path} filter={filter} onFilter={setFilter} onNavigate={close} onSettings={() => { setPanel("settings"); setFilter(""); }} /> : <><label className="ng-directory-search"><NeoIcon name="search" /><input value={filter} onChange={event => setFilter(event.target.value)} placeholder={L("서비스 이름 검색", "Find a destination")} aria-label={L("전체 서비스 검색", "Search all destinations")} /></label>{filter && !NEO_GROUPS.some(group => group.links.some(link => `${link[1]} ${link[2]}`.toLowerCase().includes(filter.toLowerCase()))) && <p className="ng-directory-empty" role="status">{L("검색 결과가 없습니다.", "No matching destinations.")}</p>}<div className="ng-directory-grid">{NEO_GROUPS.map(group => <section key={group.id}><h3><NeoIcon name={group.icon} />{L(group.ko, group.en)}</h3>{group.links.filter(link => `${link[1]} ${link[2]}`.toLowerCase().includes(filter.toLowerCase())).map(navLink)}</section>)}</div><div className="ng-directory-extras"><a href="https://chs2147.github.io/mini-apps" target="_blank" rel="noopener noreferrer">Mini Apps ↗</a><a href="https://voltaris-nyyo.onrender.com/" target="_blank" rel="noopener noreferrer">VOLTARIS ↗</a><Link to="/support">{L("커피 한 잔 후원", "Support")} ↗</Link></div></>) : <><section className="ng-setting-section"><h3>{L("비주얼 효과", "Visual effects")}</h3><p>{L("화면 장식과 움직임만 조절합니다. 시세·차트·3D 출력 해상도는 유지됩니다.", "Controls visual decoration and motion. Data, charts and 3D output resolution stay intact.")}</p><button type="button" className="ng-beam-toggle" aria-pressed={frameLight} onClick={() => setFrameLight(!frameLight)}><NeoIcon name="bolt" /><span>{L("프레임 발광", "Frame glow")}<small>{L("선에 은은하게 번지는 네온 빛", "Soft neon light along frame edges")}</small></span><b>{frameLight ? "ON" : "OFF"}</b></button><div className="ng-fx-options" role="group" aria-label={L("효과 단계", "Effects level")}>{(["full", "balanced", "minimal"] as const).map(level => <button type="button" key={level} aria-pressed={fx === level} onClick={() => setFxLevel(level)}><NeoIcon name={level === "full" ? "spark" : level === "balanced" ? "layers" : "chart"} /><strong>{level === "full" ? "Full FX" : level === "balanced" ? "Balanced" : "Minimal FX"}</strong><small>{level === "full" ? L("정교한 네온 구조 · 밝은 PULSE", "Detailed neon structures and bright pulses") : level === "balanced" ? L("네 가지 네온 구조 · 은은한 발광", "Four neon structures with a gentle glow") : L("고정된 네온 구조 · 움직임 끄기", "Static neon structures, motion off")}</small></button>)}</div><p className="ng-setting-note">{L("PULSE 신호는 네 가지 구조를 따라 아래에서 위로 흐릅니다. Minimal FX 또는 시스템의 ‘동작 줄이기’에서는 정지합니다.", "Pulses flow upward along four distinct structures. Minimal FX and reduced motion pause the current.")}</p></section><section className="ng-setting-section"><h3>{L("도구", "Tools")}</h3><div className="ng-setting-actions"><BookmarkButton className="ng-bookmark-control" /><button type="button" onClick={() => { close(); window.print(); }}>{L("인쇄 / PDF 저장", "Print / save PDF")}</button></div></section></>}
    </div></div>}
    {finder && <Suspense fallback={null}><div className="d2 ng-finder-host"><Finder open={finder} onClose={close} /></div></Suspense>}
  </div>;
}
