import { useEffect, useRef } from "react";
import { HOT_ISSUE_EDITION, MARKET_NAMES, publicMarket } from "./growth/publicLinks";
import { GUIDE_SEO } from "./guides/catalog";
import { getSessionId } from "./session";
import { audienceBrowserId, loadAudienceConfig } from "./audienceIdentity";
import { startVisibilityAwareInterval } from "./pollVisibility";
import { deviceInfo, resolveDeviceInfo } from "./deviceInfo";
import { MARKET_ASSETS } from "./marketAssets";
import { menuLabel } from "./neo/navigation";
import { serviceForPath } from "./markets/catalog";
import { RESEARCH_ACTIONS, ResearchAction } from "./markets/researchActions";

const EVENT_ENDPOINT = "/api/activity/event";
const CLICK_DEBOUNCE_MS = 500;
const ATTRIBUTION_KEY = "traffic_attribution_v1";
const LANDING_KEY = "traffic_landing_v1";

type Attribution = {
  referrer: string;
  source_channel: "search" | "email" | "social" | "referral" | "direct";
  source_name: string;
  utm_source: string;
  utm_medium: string;
  utm_campaign: string;
};

function acquisitionAttribution(): Attribution {
  try {
    const stored = sessionStorage.getItem(ATTRIBUTION_KEY);
    if (stored) return JSON.parse(stored) as Attribution;
  } catch { /* storage can be unavailable in private modes */ }
  const query = new URLSearchParams(window.location.search);
  const utmSource = query.get("utm_source") || "";
  const utmMedium = query.get("utm_medium") || "";
  const utmCampaign = query.get("utm_campaign") || "";
  const referrer = document.referrer || "";
  let host = "";
  try { host = referrer ? new URL(referrer).hostname.toLowerCase() : ""; } catch { host = ""; }
  const text = `${utmSource} ${utmMedium}`.toLowerCase();
  let source_channel: Attribution["source_channel"] = "direct";
  let source_name = utmSource || (host ? host.replace(/^www\./, "") : "direct");
  if (/email|newsletter|mail/.test(text)) source_channel = "email";
  else if (/^(social|share|blog)$/.test(utmMedium.toLowerCase())) source_channel = "social";
  else if (/^(referral|embed)$/.test(utmMedium.toLowerCase())) source_channel = "referral";
  else if (query.has("gclid") || /google\.|googlequicksearchbox|search\.naver\.|bing\.|search\.daum\.|duckduckgo|search\.yahoo|ecosia|zum\.com|search\.nate/.test(host)) {
    source_channel = "search";
    source_name = query.has("gclid") || host.includes("google") ? "google" : host.includes("naver") ? "naver" : host.includes("daum") ? "daum"
      : host.includes("duckduckgo") ? "duckduckgo" : host.includes("yahoo") ? "yahoo" : host.includes("ecosia") ? "ecosia"
      : host.includes("zum") ? "zum" : host.includes("nate") ? "nate" : "bing";
  } else if (/instagram|facebook|twitter|x\.com|youtube|t\.co|linkedin|threads|bsky\.app|reddit|t\.me|telegram|band\.us|kakao|blog\.naver|cafe\.naver/.test(host) || /social/.test(text)) source_channel = "social";
  // The platform hostname and www/apex variants are this site, not an external link.
  else if (host && !host.includes(window.location.hostname) && !/kospimap\.com$|onrender\.com$/.test(host)) source_channel = "referral";
  const result = { referrer, source_channel, source_name, utm_source: utmSource, utm_medium: utmMedium, utm_campaign: utmCampaign };
  try {
    sessionStorage.setItem(ATTRIBUTION_KEY, JSON.stringify(result));
    sessionStorage.setItem(LANDING_KEY, window.location.pathname.slice(0, 200));
  } catch { /* best effort */ }
  return result;
}

/** The session's acquisition record plus the first page it opened (for /my-heatmap's visit evidence). */
export function sessionAttribution(): Attribution & { landing_path: string } {
  const attribution = acquisitionAttribution();
  let landing = "";
  try { landing = sessionStorage.getItem(LANDING_KEY) || ""; } catch { /* storage unavailable */ }
  return { ...attribution, landing_path: landing };
}

/** A route's display name in the admin statistics.
 *
 * A page in the menu needs no entry here: the fallback takes the menu's name
 * for it. Only pages outside the menu, and paths grouped by routeTemplate, need
 * their own line. Three separate rows in
 * the admin ranking used to come back labelled "대시보드" with no way to tell
 * them apart: /dashboard, which really is the stock desk, plus /global and
 * /ai-prediction, which had no case of their own and so landed on the old
 * fallback — which returned "대시보드" too. Anything still unmatched is
 * "기타 · /its-path", so unnamed pages stay apart and say which page they are. */
function marketPageViewLabel(path: string): string | null {
  const match = /^\/today\?market=(kospi|kosdaq|nasdaq100)$/.exec(path);
  return match ? `${MARKET_NAMES[publicMarket(path.slice("/today".length))]} 오늘 시황` : null;
}

export function pageLabel(path: string): string {
  const marketLabel = marketPageViewLabel(path);
  if (marketLabel) return marketLabel;
  // Activity rows may originate from older clients that sent a query string or
  // trailing slash. Classify the canonical route instead of falling through to 기타.
  const cleanPath = path.split(/[?#]/, 1)[0].replace(/\/+$/, "") || "/";
  path = cleanPath;
  if (GUIDE_SEO[path]) return GUIDE_SEO[path].title.replace(/ \| K-Stock Hub$/, "");
  if (path === "/today") return "오늘 증시 한눈에";
  if (path === "/share-market") return "시장 카드·퍼가기";
  const research = serviceForPath(path);
  if (research) return research.name;
  const asset = MARKET_ASSETS.find(asset => path === `/prices/${asset.key}`);
  if (asset) return `${asset.ko} 시세 상세`;
  if (path === "/admin/system-atlas") return "시스템 아틀라스";
  // The admin dashboard groups per-code paths with routeTemplate before labelling, so
  // the templates themselves have to resolve to the page they stand for.
  if (path === "/stock/{code}") return "국내 종목 상세";
  if (path === "/stock/{ticker}") return "해외 종목 상세";
  if (path === "/stock/{code}/report" || path === "/stock/{ticker}/report" || /^\/stock\/[A-Za-z0-9.-]{1,16}\/report$/.test(path)) return "종목 한 장 보고서";
  if (path === "/stock/{code}/investor") return "종목 수급 랜딩";
  if (path === "/stock/{code}/outlook") return "종목 전망 랜딩";
  if (path === "/stock/{code}/news") return "종목 뉴스 랜딩";
  if (path === "/index/{symbol}") return "지수 차트";
  if (path === "/market-brief/{day}") return "날짜별 오늘 브리핑";
  if (path === "/etf/compare/{codes}") return "ETF 비교";
  if (path === "/") return "관제 홈";
  if (path === "/hub" || path === "/type2") return "태양계 입구";
  if (path === "/desk") return "마켓 데스크";
  if (path === "/desk2") return "마켓 데스크 (위젯판)";
  if (path === "/dram-price") return "D램 현물가격";
  if (path === "/stocks") return "종목정보";
  if (/^\/stock\/\d{6}$/i.test(path)) return "국내 종목 상세";
  // Same route as above, US side: /stock/AAPL renders UsStockIntelligencePage. Without
  // its own case every foreign detail view landed in 기타.
  if (/^\/stock\/[A-Za-z][A-Za-z0-9.-]{0,15}$/.test(path)) return "해외 종목 상세";
  if (/^\/stock\/\d{6}\/investor$/i.test(path)) return "종목 수급 랜딩";
  if (/^\/stock\/\d{6}\/outlook$/i.test(path)) return "종목 전망 랜딩";
  if (/^\/stock\/\d{6}\/news$/i.test(path)) return "종목 뉴스 랜딩";
  if (path === "/sector/semiconductor") return "반도체 관련주";
  if (path === "/ranking/trading-value") return "거래대금 순위";
  if (path === "/market/kospi/foreign-buying") return "외국인 순매수";
  if (path === "/ranking/us-etf") return "미국 ETF 순위";
  if (path === "/ranking/sp500-market-cap") return "S&P500 시가총액";
  if (/^\/etf\/compare\//i.test(path)) return "ETF 비교";
  if (path === "/dashboard") return "종목 대시보드 (구)";
  if (/^\/investor\//.test(path)) return "투자자 동향";
  if (/^\/index\/(kospi|kosdaq)/i.test(path)) return "지수 차트";
  if (path === "/kospi-100") return "코스피 100";
  if (path === "/kosdaq-100") return "코스닥 100";
  if (path === "/nasdaq-100") return "나스닥 100";
  if (path === "/map") return "KOSPI 맵";
  if (path === "/kosdaq-map") return "KOSDAQ 맵";
  if (path === "/sp500-map") return "S&P500 맵";
  if (path === "/nasdaq100-map") return "NASDAQ100 맵";
  if (path === "/realestate-map") return "부동산 지도";
  if (path === "/drone-explore") return "드론 탐험";
  if (path === "/global") return "해외 종목";
  if (path === "/global-top100") return "글로벌 시총 TOP100";
  if (path === "/etf") return "ETF 마켓";
  if (path === "/etf/kr") return "국내 ETF 마켓";
  if (path === "/etf/us") return "해외 ETF 마켓";
  if (path === "/discussion-explorer") return "종목토론";
  if (path === "/community/kr") return "국내 증시 커뮤니티";
  if (path === "/community/global") return "해외 증시 커뮤니티";
  if (path === "/community/property") return "부동산 커뮤니티";
  if (path === "/market-bubbles") return "증시버블";
  if (path === "/market-bubbles2") return "증시버블 NEO";
  if (path === "/kospi-orbit") return "증시궤도 · KOSPI";
  if (path === "/kosdaq-orbit") return "증시궤도 · KOSDAQ";
  if (path === "/nasdaq100-orbit" || path === "/sp500-orbit") return "증시궤도 · NASDAQ100";
  if (path === "/battle") return "줄다리기";
  if (path === "/fight") return "시총대결";
  if (path === "/news") return "뉴스";
  if (path === "/market-brief") return "오늘 브리핑";
  if (/^\/market-brief\/\d{4}-\d{2}-\d{2}\/(kospi|kosdaq|samsung|hynix|hyundai|sksquare|semco|\d{6})$/i.test(path)) return "날짜별 오늘 브리핑";
  if (path === "/ai-prediction") return "AI 종목예측";
  if (path === "/ai-prediction/grading") return "AI 예측 채점";
  if (path === "/admin") return "관리자 로그인";
  if (path === "/admin/dashboard") return "관리자 대시보드";
  if (path === "/admin/db") return "관리자 DB";
  if (path === "/admin/monitor") return "관리자 모니터";
  if (path === "/admin/growth") return "성장 통계";
  if (path === "/support") return "커피 후원";
  if (path === "/admin/live") return "관리자 실시간";
  if (path === "/pulse-board") return "증시 전광판";
  if (path === "/pulse-board-ship") return "증시 전광판(구)";
  if (path === "/wave-zone") return "Wave Zone";
  if (path === "/exchange") return "증권 거래소";
  if (path === "/world-markets") return "전세계 증시";
  if (path === "/themes" || /^\/themes\/[a-z-]{1,40}$/.test(path)) return "테마주 급등 이유";
  if (path === "/hot-issues") return "오늘의 핫이슈";
  if (path === "/hot-issues/{edition}" || HOT_ISSUE_EDITION.test(path)) return "핫이슈 발행판";
  if (path === "/kospi") return "코스피 지수";
  if (path === "/kosdaq") return "코스닥 지수";
  if (path === "/nasdaq") return "나스닥 지수";
  if (path === "/investment-videos") return "투자 영상";
  if (path === "/investors") return "유명 투자자";
  if (path === "/drive") return "드라이브 게임";
  if (path === "/walk") return "직접 걷기";
  if (path === "/movers/us") return "나스닥100 급등·급락 이유";
  if (path === "/movers/{edition}" || /^\/movers\/\d{4}-\d{2}-\d{2}\/\d{4}$/.test(path)) return "급등·급락 발행판";
  if (path === "/movers/us/{edition}" || /^\/movers\/us\/\d{4}-\d{2}-\d{2}\/\d{4}$/.test(path)) return "나스닥100 급등·급락 발행판";
  if (path === "/stocks/catalog" || path.startsWith("/stocks/catalog/")) return "전체 종목 목록";
  if (path === "/external/voltaris") return "VOLTARIS 유입";
  if (path === "/support-success") return "후원 완료";
  if (path === "/admin/support-log") return "후원 기록";
  return menuLabel(path, "ko") ?? `기타 · ${path}`;
}

/** The path reduced to the route it belongs to, for grouping in the admin dashboard.
 * /stock/005930 and /stock/000660 are one page with 2,800 possible URLs; left ungrouped
 * they split the detail page's traffic into thousands of one-view rows that never reach
 * the ranking, and its trend line never appears at all. Mirrors MonitorPage's routeOf —
 * the KR and US detail pages stay apart because they are different pages. */
export function routeTemplate(path: string): string {
  if (marketPageViewLabel(path)) return path;
  const clean = path.split(/[?#]/, 1)[0].replace(/\/+$/, "") || "/";
  const stock = clean.match(/^\/stock\/([A-Za-z0-9.-]{1,16})(\/(investor|outlook|news|report))?$/);
  if (stock) {
    const tail = stock[2] ?? "";
    return /^\d[0-9A-Z]{5}$/.test(stock[1]) ? `/stock/{code}${tail}` : `/stock/{ticker}${tail}`;
  }
  if (/^\/investor\/[^/]+$/.test(clean)) return "/investor/{code}";
  if (/^\/index\/[^/]+$/i.test(clean)) return "/index/{symbol}";
  if (/^\/market-brief\/\d{4}-\d{2}-\d{2}\/[^/]+$/.test(clean)) return "/market-brief/{day}";
  if (HOT_ISSUE_EDITION.test(clean)) return "/hot-issues/{edition}";
  const movers = clean.match(/^\/movers(\/us)?\/\d{4}-\d{2}-\d{2}\/\d{4}$/);
  if (movers) return `/movers${movers[1] ?? ""}/{edition}`;
  if (/^\/etf\/compare\//.test(clean)) return "/etf/compare/{codes}";
  return clean;
}

function isAdminPath(path: string): boolean {
  return path === "/admin" || path.startsWith("/admin/");
}

function sendEvent(body: Record<string, unknown>) {
  if (navigator.webdriver === true) return;
  const payload = { session_id: getSessionId(), occurred_at: Date.now() / 1000, ...body };
  const send = (info: ReturnType<typeof deviceInfo>) => fetch(EVENT_ENDPOINT, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ ...payload, automated: navigator.webdriver === true,
      browser_id: body.type === "page_view" ? audienceBrowserId() : null, device_info: info }),
    keepalive: true,
  }).catch(() => {
    // Best-effort telemetry — a dropped event isn't worth surfacing to the visitor.
  });
  if (body.type === "page_view" && document.visibilityState === "visible") {
    // Navigation before hint resolution must not drop or duplicate the visit.
    let sent = false;
    const cleanup = () => {
      window.removeEventListener("pagehide", flush);
      document.removeEventListener("visibilitychange", onVisibility);
    };
    const deliver = (info: ReturnType<typeof deviceInfo>) => {
      if (sent) return;
      sent = true;
      cleanup();
      void send(info);
    };
    const flush = () => deliver(deviceInfo());
    const onVisibility = () => { if (document.visibilityState === "hidden") flush(); };
    window.addEventListener("pagehide", flush);
    document.addEventListener("visibilitychange", onVisibility);
    void Promise.all([resolveDeviceInfo(), loadAudienceConfig()]).then(([info]) => deliver(info)).catch(flush);
  } else send(deviceInfo());
}

export function reportGrowthAction(action: "share_success" | "link_copy" | "card_download" | "embed_copy" | "rss_open" | "reminder_download"): void {
  sendEvent({ type: "click", path: window.location.pathname, label: `무료 검색·공유 · ${action}`, object_key: `growth:${action}` });
}

/** 오늘의 핫이슈: where readers enter from and what they open. Admin groups these by object_key. */
export function reportHotIssue(action: string, label = ""): void {
  sendEvent({ type: "click", path: window.location.pathname, label: `오늘의 핫이슈 · ${label || action}`.slice(0, 120), object_key: `hotissue:${action}`.slice(0, 100) });
}

/** 3D stock exchange: menu entry, renderer outcome, monitors opened, stations and market switches. */
export function reportExchange(action: string, label = ""): void {
  sendEvent({ type: "click", path: window.location.pathname, label: `증권 거래소 · ${label || action}`.slice(0, 120), object_key: `exchange:${action}`.slice(0, 100) });
}

/** Records both the deliberate CTA click and the external game's virtual entrance.
 * keepalive on sendEvent preserves both requests while the new tab is opening. */
export function reportVoltarisIngress(sourcePath: string): void {
  sendEvent({
    type: "click",
    path: sourcePath,
    label: "VOLTARIS 이동",
    object_key: "external:voltaris:click",
  });
  sendEvent({
    type: "page_view",
    path: "/external/voltaris",
    label: "VOLTARIS 유입",
    referrer: `${window.location.origin}${sourcePath}`,
    source_channel: "referral",
    source_name: "k-stock-hub",
  });
}

/* ─────────────────────── the entrance page's own trail ───────────────────────
   The generic click handler below cannot describe the front page. It reads a
   label off whatever DOM element was clicked, and most of that page is a WebGL
   canvas — the planets are not elements, so tapping Jupiter reports nothing at
   all, and the controls that ARE elements come back as whatever text they
   happened to be showing. What follows is reported deliberately by the page
   itself, with stable keys, so a ranking can group by object across a rename
   and a session's trail reads as a sequence of decisions rather than of clicks.

   Kept as its own event type rather than more `click` rows: those feed the
   page-view counts, and a tap on a planet is not a page view. */
export type HubAction = "object_click" | "control" | "bgm" | "focus" | "dwell" | "exit";

export function reportHubEvent(
  action: HubAction,
  options: { key?: string; label?: string; value?: number } = {}
): void {
  if (isAdminPath(window.location.pathname)) return;
  sendEvent({
    type: "hub",
    path: window.location.pathname,
    action,
    object_key: options.key,
    label: options.label,
    value: options.value,
  });
}

export function reportStockView(code: string, name: string): void {
  if (isAdminPath(window.location.pathname)) return;
  sendEvent({
    type: "stock_view",
    path: window.location.pathname,
    stock_code: code,
    stock_name: name,
  });
}

export function reportDiscussionPostClick(options: {
  code: string;
  name: string;
  title: string;
  postId: string;
  market: "KR" | "US";
  assetKind: "STOCK" | "ETF";
}): void {
  if (isAdminPath(window.location.pathname)) return;
  const context = `${options.market}/${options.assetKind}`;
  sendEvent({
    type: "click",
    path: "/discussion-explorer",
    label: `게시글 클릭 · ${options.title}`.slice(0, 100),
    stock_code: options.code,
    stock_name: options.name,
    object_key: `${context}:${options.postId}`.slice(0, 100),
  });
}

export function reportDiscussionSearchSelection(options: {
  code: string;
  name: string;
  market: "KR" | "US";
  assetKind: "STOCK" | "ETF";
}): void {
  if (isAdminPath(window.location.pathname)) return;
  sendEvent({
    type: "click",
    path: "/discussion-explorer",
    label: `종목 검색 이동 · ${options.name} (${options.code}) · ${options.market}/${options.assetKind}`.slice(0, 100),
    stock_code: options.code,
    stock_name: options.name,
    object_key: `search:${options.market}/${options.assetKind}:${options.code}`.slice(0, 100),
  });
}

export type MarketBubbleAction = "bubble_click" | "discussion_post" | "market_switch" | "stock_detail";

export function reportMarketBubbleEvent(options: {
  action: MarketBubbleAction;
  market: "kospi" | "kosdaq" | "nasdaq";
  code?: string;
  name?: string;
  detail?: string;
}): void {
  if (isAdminPath(window.location.pathname)) return;
  const actionLabels: Record<MarketBubbleAction, string> = {
    bubble_click: "버블 클릭",
    discussion_post: "토론 게시글 클릭",
    market_switch: "시장 전환",
    stock_detail: "종목 상세 이동",
  };
  sendEvent({
    type: "click",
    path: "/market-bubbles",
    label: `${actionLabels[options.action]} · ${options.name || options.market}${options.detail ? ` · ${options.detail}` : ""}`.slice(0, 100),
    stock_code: options.code,
    stock_name: options.name,
    object_key: `bubble:${options.action}:${options.market}:${options.code || options.market}`.slice(0, 100),
  });
}

export type MarketOrbitAction =
  | "market_warp"
  | "sector_warp"
  | "stock_focus"
  | "celestial_focus"
  | "detail_open"
  | "detail_close"
  | "tab_switch"
  | "discussion_post"
  | "news_article"
  | "search_select"
  | "stock_detail";

const MARKET_ORBIT_ACTION_LABELS: Record<MarketOrbitAction, string> = {
  market_warp: "시장 워프",
  sector_warp: "업종 워프",
  stock_focus: "종목 목록 포커스",
  celestial_focus: "천체 클릭",
  detail_open: "상세 패널 열기",
  detail_close: "상세 패널 닫기",
  tab_switch: "상세 탭 전환",
  discussion_post: "종목토론 글 클릭",
  news_article: "NEWS 기사 클릭",
  search_select: "종목 검색 선택",
  stock_detail: "종목 상세 페이지 이동",
};

export function reportMarketOrbitEvent(options: {
  action: MarketOrbitAction;
  market: string;
  sector?: string;
  code?: string;
  name?: string;
  detail?: string;
}): void {
  if (isAdminPath(window.location.pathname)) return;
  const subject = options.name || options.sector || options.detail || options.market;
  sendEvent({
    type: "click",
    path: window.location.pathname,
    label: `${MARKET_ORBIT_ACTION_LABELS[options.action]} · ${subject}${
      options.detail && options.detail !== subject ? ` · ${options.detail}` : ""
    }`.slice(0, 100),
    stock_code: options.code,
    stock_name: options.name,
    object_key: `orbit:${options.action}:${options.market}:${
      options.code || options.sector || options.detail || "-"
    }`.slice(0, 100),
  });
}

/* ───────────────────────── 종목정보 (/stocks) ─────────────────────────
   The generic click handler cannot describe this page usefully. It reads a label off
   whatever element was clicked, so selecting a stock in the rail would be reported as
   the row's rendered text — company name, price and percentage run together, a new
   label every time the price moves, and therefore a ranking that can never group two
   clicks on the same company. Everything below is reported by the page itself with a
   stable `object_key`, so the admin's rankings group by company and by action rather
   than by whatever the row happened to say at that moment. */

export type StocksAction =
  | "stock_select"
  | "market_switch"
  | "sector_filter"
  | "tab_switch"
  | "discussion_post"
  | "news_article"
  | "page_change";

const STOCKS_ACTION_LABELS: Record<StocksAction, string> = {
  stock_select: "종목 선택",
  market_switch: "시장 전환",
  sector_filter: "업종 필터",
  tab_switch: "탭 전환",
  discussion_post: "종목토론 클릭",
  news_article: "뉴스 클릭",
  page_change: "페이지 이동",
};

export function reportStocksEvent(options: {
  action: StocksAction;
  market: string;
  code?: string;
  name?: string;
  /** The specific thing acted on — a post title, a headline, a sector, a page number. */
  detail?: string;
}): void {
  if (isAdminPath(window.location.pathname)) return;
  const subject = options.name || options.detail || options.market;
  sendEvent({
    type: "click",
    path: "/stocks",
    label: `${STOCKS_ACTION_LABELS[options.action]} · ${subject}${
      options.name && options.detail ? ` · ${options.detail}` : ""
    }`.slice(0, 100),
    stock_code: options.code,
    stock_name: options.name,
    // Grouping key for the admin rankings: action, then market, then whichever of
    // (code, detail) identifies the thing — never the rendered label, which carries a
    // live price and would split one company across as many rows as it had prices.
    object_key: `stocks:${options.action}:${options.market}:${options.code || options.detail || "-"}`.slice(0, 100),
  });
}

/** Mounted once at the app root. Reports a page_view whenever `path` changes, and a
 * click event (debounced per label+path) for clicks on interactive elements — the
 * data behind the admin dashboard's live tail and per-page trend graph. Events that
 * occur on the admin pages themselves are never sent, so admin usage never pollutes
 * the stats it displays. */
/** Marks a subtree whose clicks are reported by its own component. Put it on the
 *  element (or a wrapper) wherever a deliberate `report*` call already covers the
 *  interaction, so the action produces exactly one event instead of two. */
const SELF_REPORTING = "[data-track='self']";

export function reportResearchEvent(action: ResearchAction, stock?: { code: string; name?: string }) {
  const service = serviceForPath(window.location.pathname);
  if (!service || !RESEARCH_ACTIONS[action]) return;
  const code = stock?.code && /^[A-Za-z0-9.-]{1,16}$/.test(stock.code) ? stock.code : undefined;
  sendEvent({ type: "click", path: service.path, label: `${service.name} · ${RESEARCH_ACTIONS[action]}`,
    object_key: `research:${action}`, stock_code: code, stock_name: code ? stock?.name?.slice(0, 100) : undefined });
}

export function useActivityTracking(path: string): void {
  const lastClickRef = useRef<{ key: string; ts: number } | null>(null);
  const market = path === "/today" || path === "/today/" ? publicMarket(window.location.search) : null;
  const pageViewPath = market ? `/today?market=${market}` : path;

  useEffect(() => {
    if (isAdminPath(path)) return;
    let gone = false, pending = false;
    const presence = async () => {
      if (gone || pending || document.visibilityState !== "visible") return;
      pending = true;
      try {
        const config = await loadAudienceConfig();
        const browser = audienceBrowserId();
        if (!gone && config.enabled && config.presence_enabled && browser) {
          await fetch("/api/activity/audience-presence", { method: "POST", headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ browser_id: browser, session_id: getSessionId() }), signal: AbortSignal.timeout(8000) });
        }
      } catch { /* Analytics must never interrupt the page. */ }
      finally { pending = false; }
    };
    void presence();
    const stop = startVisibilityAwareInterval(() => void presence(), 30_000);
    return () => { gone = true; stop(); };
  }, [path]);

  useEffect(() => {
    // The ETF market immediately replaces this legacy URL with /etf/kr or /etf/us.
    if (isAdminPath(path) || path === "/etf") return;
    if (path === "/discussion-explorer") {
      const params = new URLSearchParams(window.location.search);
      const code = params.get("code") || "005930";
      const name = params.get("name") || code;
      const market = params.get("market") === "US" ? "US" : "KR";
      const assetKind = params.get("asset") === "ETF" ? "ETF" : "STOCK";
      sendEvent({
        type: "page_view",
        path,
        label: `종목토론 · ${name} (${code}) · ${market}/${assetKind}`.slice(0, 100),
        stock_code: code,
        stock_name: name,
        ...acquisitionAttribution(),
      });
      return;
    }
    sendEvent({ type: "page_view", path: pageViewPath, label: pageLabel(pageViewPath), ...acquisitionAttribution() });
  }, [path, pageViewPath]);

  useEffect(() => {
    function onClick(event: MouseEvent) {
      const currentPath = window.location.pathname;
      if (isAdminPath(currentPath)) return;
      const target = event.target as HTMLElement | null;
      if (!target) return;
      const interactive = target.closest("a, button, [role='button'], .search-option");
      if (!interactive) return;
      if (serviceForPath(currentPath) && interactive.closest(".ng-research")) {
        const named = interactive.getAttribute("data-research-action") as ResearchAction | null;
        if (named && RESEARCH_ACTIONS[named]) { reportResearchEvent(named); return; }
        if (interactive.closest(SELF_REPORTING)) return;
        if (interactive.matches("a")) reportResearchEvent(interactive.getAttribute("target") === "_blank" ? "source_open" : "related_open");
        else if (!interactive.matches("button[type=submit]")) reportResearchEvent("control_use");
        return;
      }
      // Opted out: this element's own component reports the click with a stable key.
      // Without it both fire, and the generic one is the worse of the two — it reads
      // the element's rendered text, so a stock row comes back as
      // "4SK스퀘어402340지주/서비스1,032,000136조-4.09%", a label that is unique to the
      // price at that instant and therefore groups with nothing in any ranking.
      if (interactive.closest(SELF_REPORTING)) return;
      const label =
        interactive.getAttribute("aria-label") ||
        interactive.getAttribute("title") ||
        interactive.textContent?.trim().slice(0, 100) ||
        interactive.tagName.toLowerCase();
      const key = `${currentPath}::${label}`;
      const now = Date.now();
      const last = lastClickRef.current;
      if (last && last.key === key && now - last.ts < CLICK_DEBOUNCE_MS) return;
      lastClickRef.current = { key, ts: now };
      sendEvent({ type: "click", path: currentPath, label, object_key: interactive.getAttribute("data-activity-key") || undefined });
    }
    function onChange(event: Event) {
      const currentPath = window.location.pathname;
      if (isAdminPath(currentPath)) return;
      const select = event.target instanceof HTMLSelectElement ? event.target : null;
      if (serviceForPath(currentPath) && event.target instanceof HTMLInputElement && event.target.type === "number" && event.target.closest(".ng-research")) { reportResearchEvent("assumption_change"); return; }
      if (!select) return;
      if (serviceForPath(currentPath) && select.closest(".ng-research")) { reportResearchEvent("filter_change"); return; }
      if (select.closest(SELF_REPORTING)) return;
      const name = select.getAttribute("aria-label") || select.name || "선택 항목";
      sendEvent({
        type: "click",
        path: currentPath,
        label: `${name} 변경 · ${select.value || "최신"}`.slice(0, 100),
        object_key: `select:${select.value || "latest"}`.slice(0, 100),
      });
    }
    document.addEventListener("click", onClick, true);
    document.addEventListener("change", onChange, true);
    return () => {
      document.removeEventListener("click", onClick, true);
      document.removeEventListener("change", onChange, true);
    };
  }, []);
}

/** Visible-time packets carry independent IDs, so retries cannot inflate dwell. */
export function reportSupportDwell(seconds: number) {
  if (seconds <= 0) return;
  sendEvent({ type: "support", path: "/support", action: "dwell",
    object_key: crypto.randomUUID(), value: Math.min(30, seconds) });
}
