import { createPortal } from "react-dom";
import MoversEntry from "../neo/MoversEntry";
import AdZone from "../neo/AdZone";
import { useTone } from "../neo/settings";
import CommunityShortcut from "../neo/CommunityShortcut";
import { CSSProperties, ReactNode, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { api, MarketMapItem, MarketMapResponse, MarketReturns, MarketSession, MarketSparkline } from "../api/client";
import { wonSuffix } from "../i18n/format";
import { Lang, useLanguage, useT } from "../i18n/LanguageContext";
import { useTranslatedTexts } from "../i18n/useTranslatedTexts";
import { TILE_FONT_FAMILY, pct, tileDisplayInfo } from "../mapTile";
import { startVisibilityAwareInterval } from "../pollVisibility";
import { mergeMapSnapshot } from "../marketMapSnapshot";
import { Link, navigate } from "../router";
import { useBrowsingChoice } from "../browsingMemory";
import { loadStockIconUrl } from "../stockIcon";
import { TreemapRect, changeToRgb, rgbToCss, squarify, textColorForRgb } from "../treemap";
import MapSurgeFx, { SURGE_THRESHOLD } from "./MapSurgeFx";
import { useDocumentTitle } from "../useDocumentTitle";
import { usCompanyLogoProxyUrl } from "../usLogo";
import Colophon from "../desk2/Colophon";
import Finder from "../desk2/Finder";
import type { MastSection } from "../desk2/Masthead";
import { useBroadsheet, useFinderHotkey } from "../desk2/shell";
import "../desk2/maps.css";
import Tape from "../desk2/Tape";
import RankIcon from "./RankIcon";
import SessionBadge from "./SessionBadge";
import SessionSplit, { extendedLabel } from "./SessionSplit";
import FloatingTip from "./FloatingTip";
import StockIcon from "./StockIcon";
import {
  MapExportButtons,
  MapPreviewModal,
  MAP_EXPORT_FOOTER_HEIGHT,
  TILE_NIGHT_MODE,
  drawContained,
  drawMapExportFooter,
  loadImage,
  resolveCssColor,
  truncateToWidth,
  useMapExport,
} from "./mapExport";
import UsStockIcon from "./UsStockIcon";
import "../neo/mapExpanded.css";

interface SectorZone {
  sector: string;
  rect: TreemapRect;
  headerH: number;
  avgChangePct: number;
  tiles: (TreemapRect & { item: MarketMapItem })[];
}

function formatMarcap(marcap: number, lang: Lang): string {
  const eok = marcap / 100_000_000;
  if (lang === "en") {
    if (eok >= 10_000) return `${(eok / 10_000).toFixed(1)}T KRW`;
    return `${(eok / 10).toFixed(1)}B KRW`;
  }
  if (eok >= 10_000) return `${(eok / 10_000).toFixed(1)}조원`;
  return `${Math.round(eok).toLocaleString()}억원`;
}

// US maps have no absolute market-cap figure (see `marcap`'s meaning below) and price
// a share in dollars rather than won, so every currency-shaped display value branches
// on `market` instead of `lang` — `lang` only ever changes the UI's language, not
// which market's data is being shown.
function formatPrice(close: number, market: "kr" | "us", lang: Lang): string {
  if (market === "us") {
    return `$${close.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  }
  return `${close.toLocaleString()}${wonSuffix(lang)}`;
}

function formatChangeAmount(change: number, market: "kr" | "us", lang: Lang): string {
  if (market === "us") {
    const sign = change >= 0 ? "+" : "-";
    return `${sign}$${Math.abs(change).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  }
  return `${change >= 0 ? "+" : ""}${change.toLocaleString()}${wonSuffix(lang)}`;
}

// For KR maps `marcap` is a real won figure. For US maps it's instead the
// constituent's weight (%) in its index — slickcharts doesn't expose an absolute
// market cap, but index weight is exactly the market-cap-share a cap-weighted index
// computes, so it's both an honest number to show and the right value to drive the
// treemap's tile sizing.
function formatMarcapOrWeight(marcap: number, market: "kr" | "us", lang: Lang): string {
  if (market === "us") return `${marcap.toFixed(2)}%`;
  return formatMarcap(marcap, lang);
}

// Sentinel for the sector filter's "show everything" option — distinct from any real
// sector label (including "기타") so it can never collide with backend-assigned data.
const ALL_SECTORS = "__all__";


type MapPeriod = "d1" | "w1" | "d20" | "d60" | "d120" | "d240";
const MAP_PERIODS: { key: MapPeriod; label: string; detail: string }[] = [
  { key: "d1", label: "오늘", detail: "전일 종가 대비" },
  { key: "w1", label: "7일", detail: "5 거래일" },
  { key: "d20", label: "1개월", detail: "20 거래일" },
  { key: "d60", label: "3개월", detail: "60 거래일" },
  { key: "d120", label: "6개월", detail: "120 거래일" },
  { key: "d240", label: "1년", detail: "240 거래일" },
];

const SECTOR_SUMMARIES: Record<string, string> = {
  "반도체/전자": "메모리·시스템 반도체와 전자부품, 완성품 기업의 흐름을 묶어 보여주는 핵심 수출 업종입니다.",
  "배터리": "셀·양극재·소재와 장비 기업으로 구성되며 전기차 수요와 원재료 가격에 민감한 업종입니다.",
  "제약/바이오": "신약 개발, 바이오시밀러와 의료 관련 기업으로 임상·허가 및 기술수출 뉴스의 영향이 큽니다.",
  "자동차/조선": "완성차·부품과 조선·방산 기업으로 수출, 환율과 글로벌 수주 흐름을 함께 반영합니다.",
  "금융": "은행·보험·증권 중심 업종으로 금리, 배당 정책과 자본건전성 변화가 주요 변수입니다.",
  "화학/소재": "석유화학과 산업 소재 기업으로 원재료 가격, 스프레드와 제조업 경기의 영향을 받습니다.",
  "철강/금속": "철강·비철금속 기업으로 원자재 가격, 중국 수요와 산업 생산 흐름에 민감합니다.",
  "기계/산업재": "설비·중장비·자동화 기업으로 기업 투자와 국내외 수주 사이클을 반영합니다.",
  "건설/부동산": "건설·개발 기업으로 금리, 주택 경기, 원가와 국내외 수주가 실적을 좌우합니다.",
  "에너지/유틸리티": "정유·가스·전력 기업으로 에너지 가격과 요금 정책 변화가 핵심 변수입니다.",
  "운송/물류": "항공·해운·육상 물류 기업으로 운임, 유가와 글로벌 교역량의 영향을 받습니다.",
  "IT서비스/미디어": "플랫폼·소프트웨어·통신·콘텐츠 기업으로 이용자 성장과 광고·구독 경기가 중요합니다.",
  "식품/음료": "내수 방어력과 해외 판매 확장을 함께 보는 소비 업종으로 원재료와 환율 영향을 받습니다.",
  "유통/소비재": "유통·의류·생활소비재 기업으로 소비심리, 채널 변화와 브랜드 수요를 반영합니다.",
  "지주/서비스": "지주회사와 사업서비스 기업으로 자회사 가치, 배당과 지배구조 변화가 주요 변수입니다.",
  "Communication Services": "미디어·통신·플랫폼 기업군으로 이용자 성장, 광고 경기와 콘텐츠 수요의 영향을 받습니다.",
  "Consumer Discretionary": "자동차·유통·레저 등 선택소비 기업군으로 고용, 소득과 소비심리에 민감합니다.",
  "Consumer Staples": "식품·생활용품 등 필수소비 기업군으로 경기 변동에 비교적 방어적인 흐름을 보입니다.",
  "Energy": "석유·가스 및 에너지 장비 기업군으로 국제 에너지 가격과 생산량 변화가 핵심 변수입니다.",
  "Financials": "은행·보험·투자서비스 기업군으로 금리, 신용환경과 자본시장 흐름의 영향을 받습니다.",
  "Health Care": "제약·바이오·의료기기 기업군으로 연구개발 성과, 허가와 의료 수요가 중요합니다.",
  "Industrials": "항공우주·운송·기계 등 산업재 기업군으로 설비투자, 물동량과 수주 사이클을 반영합니다.",
  "Information Technology": "반도체·하드웨어·소프트웨어 기업군으로 기술 투자와 디지털 수요를 반영합니다.",
  "Materials": "화학·금속·건축소재 기업군으로 원자재 가격과 글로벌 제조업 경기에 민감합니다.",
  "Real Estate": "리츠와 부동산 운영 기업군으로 금리, 임대 수요와 자산가치 변화가 주요 변수입니다.",
  "Utilities": "전력·가스·수도 기업군으로 에너지 원가, 금리와 공공요금 정책의 영향을 받습니다.",
  "기타": "독립적인 사업 특성으로 주요 분류에 포함되지 않은 기업을 모아 시장 흐름을 비교합니다.",
};

function SectorSparkline({ points, positive }: { points: number[]; positive: boolean }) {
  if (points.length < 2) return <span className="kospi-sector-spark-empty">—</span>;
  const width = 70, height = 24, min = Math.min(...points), max = Math.max(...points), range = max - min || 1;
  const path = points.map((point, index) => {
    const x = (index / (points.length - 1)) * width;
    const y = height - 2 - ((point - min) / range) * (height - 4);
    return `${index ? "L" : "M"}${x.toFixed(1)},${y.toFixed(1)}`;
  }).join(" ");
  return <svg className="kospi-sector-spark" viewBox={`0 0 ${width} ${height}`} aria-hidden="true"><path d={path} className={positive ? "up" : "down"} /></svg>;
}

function sectorLayerPosition(
  cursor: { x: number; y: number },
  sectorRect: { left: number; top: number; right: number; bottom: number } | null
): CSSProperties {
  const viewportW = window.innerWidth;
  const viewportH = window.innerHeight;
  const gap = 14;
  const edge = 10;
  const width = Math.min(470, viewportW - edge * 2);
  const estimatedHeight = Math.min(405, viewportH - edge * 2);
  const clampX = (value: number) => Math.max(edge, Math.min(value, viewportW - width - edge));
  const clampY = (value: number) => Math.max(edge, Math.min(value, viewportH - estimatedHeight - edge));

  if (sectorRect) {
    // Prefer a side that clears the entire hovered sector, not merely the cursor.
    if (viewportW - sectorRect.right >= width + gap) {
      return { left: sectorRect.right + gap, top: clampY(cursor.y - 42), width };
    }
    if (sectorRect.left >= width + gap) {
      return { left: sectorRect.left - width - gap, top: clampY(cursor.y - 42), width };
    }
    if (viewportH - sectorRect.bottom >= estimatedHeight + gap) {
      return { left: clampX(cursor.x - width / 2), top: sectorRect.bottom + gap, width };
    }
    if (sectorRect.top >= estimatedHeight + gap) {
      return { left: clampX(cursor.x - width / 2), top: sectorRect.top - estimatedHeight - gap, width };
    }
  }

  // A very large sector can leave no side fully clear. In that case use the side
  // opposite the cursor and clamp to the viewport so the pointer never sits under it.
  const left = cursor.x < viewportW / 2 ? cursor.x + gap : cursor.x - width - gap;
  return { left: clampX(left), top: clampY(cursor.y - 36), width };
}

// The TOP 100 card boards, offered beside the live badge on every map. Labels are
// left untranslated on purpose: they are the boards' own page titles ("KOSPI TOP
// 100"), which read identically in both languages.
const BOARD_LINKS = [
  { to: "/kospi-100", label: "KOSPI TOP 100" },
  { to: "/kosdaq-100", label: "KOSDAQ TOP 100" },
  { to: "/nasdaq-100", label: "NASDAQ TOP 100" },
];

// Arbitrary relative sizes for the loading skeleton's placeholder blocks - not real
// data, just enough variation for squarify to produce a plausible-looking treemap
// silhouette (one dominant block, a few mid-size ones, several small ones).
const SKELETON_SECTOR_WEIGHTS = [30, 22, 16, 12, 10, 6, 4];
const SKELETON_TABLE_ROWS = Array.from({ length: 12 }, (_, i) => i);

// Everything the export draws has to reach the canvas without tainting it, or the
// toBlob() at the end throws SecurityError and the download produces nothing. Each
// market gets there differently:
//
// - KR reuses the on-screen icon cache (../stockIcon.ts), so the export never re-fetches
//   a logo the map already loaded. crossOrigin="anonymous" covers the direct-URL
//   fallback (Cache Storage unavailable) and is a no-op for the common case, where
//   loadStockIconUrl already resolved to a same-origin blob: URL.
// - US can't reuse its on-screen URL at all: that host sends no CORS header, so the
//   image would either refuse to load (with crossOrigin set) or taint the canvas
//   (without). It goes through our own backend instead — see ../usLogo's
//   usCompanyLogoProxyUrl, which is only ever called from here.
const iconImageCache = new Map<string, Promise<HTMLImageElement | null>>();

function loadIconImage(code: string, market: "kr" | "us"): Promise<HTMLImageElement | null> {
  // Keyed by market as well as code: the two resolve through different hosts, and a
  // 6-digit KR code and a US ticker sharing this map would otherwise be one entry.
  const key = `${market}:${code}`;
  let cached = iconImageCache.get(key);
  if (!cached) {
    cached = market === "us" ? loadImage(usCompanyLogoProxyUrl(code)) : loadStockIconUrl(code).then(loadImage);
    iconImageCache.set(key, cached);
  }
  return cached;
}

export interface MarketMapPageProps {
  pageTitle: string;
  loadingLabel: string;
  subtitlePrefix: string;
  /** Downloaded PNG filename prefix, e.g. "kospi" -> kospi_MMDDHHmmss.png */
  filePrefix: string;
  fetchMap: (limit: number, fresh?: boolean) => Promise<MarketMapResponse>;
  /** Rank 1..tier1Limit refreshes every 10s, tier1Limit+1..tier2Limit every 30s, the
   * rest (up to fullLimit) every 1min — matches the backend's cache TTL tiers. */
  tier1Limit: number;
  tier2Limit: number;
  fullLimit: number;
  /** The classic header's nav row. Unused since the maps moved onto the broadsheet's
   * masthead, whose site index is the same for every page; kept so the four map
   * wrappers need not change shape. */
  navLinks?: { to: string; label: string; icon?: ReactNode; className?: string }[];
  /** The masthead's section flag for this map. */
  section?: MastSection;
  /** "us" switches currency formatting to USD, shows the ticker (not the translated
   * company name) as each tile/table row's primary label, drops the KR-only company
   * logo and Dashboard-search-on-click behaviors, and skips the Korean-name
   * translation pass (US names are already in English). Defaults to "kr". */
  market?: "kr" | "us";
  /** Label for the marcap column/tooltip row/legend — e.g. "지수 내 비중" for US maps,
   * which show index weight rather than an absolute market cap. Defaults to "시가총액". */
  marcapLabel?: string;
  /** KOSPI-only Finviz-style period rail and sector hover intelligence layer. */
  enhancedSectorView?: boolean;
}

// Shared by KospiMapPage and KosdaqMapPage — both are a Finviz-style sector treemap over
// a ranked market-cap snapshot, differing only in data source, rank-tier sizes, and
// header copy. CSS classes below keep the "kospi-map-*" naming from when this was KOSPI
// MAP-only; they're generic layout hooks now, shared by both markets.
export default function MarketMapPage({
  pageTitle,
  loadingLabel,
  subtitlePrefix,
  filePrefix,
  fetchMap,
  tier1Limit,
  tier2Limit,
  fullLimit,
  section,
  market = "kr",
  marcapLabel = "시가총액",
  enhancedSectorView = false,
}: MarketMapPageProps) {
  const { lang } = useLanguage();
  // On screen the tiles follow the site tone; exported images keep the night palette.
  const tileMode = useTone() === "light" ? "light" : TILE_NIGHT_MODE;
  const t = useT();
  useDocumentTitle("K-Stock Hub");
  // The maps sit on the broadsheet: its type, its masthead and colophon, and its
  // palette, which maps.css feeds into the variables this page's own rules read.
  useBroadsheet();
  const [finderOpen, setFinderOpen] = useState(false);
  useFinderHotkey(setFinderOpen);
  useEffect(() => {
    document.documentElement.classList.add("is-mm");
    return () => document.documentElement.classList.remove("is-mm");
  }, []);

  const [items, setItems] = useState<MarketMapItem[]>([]);
  const [generatedAt, setGeneratedAt] = useState<string | null>(null);
  // Which US session the whole snapshot came from — the KR maps never send it, so it
  // stays undefined there and the badge below never renders.
  const [session, setSession] = useState<MarketSession | undefined>(undefined);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [view, setView] = useBrowsingChoice<"map" | "table">("view", "map", (v): v is "map" | "table" => v === "map" || v === "table");
  const [selectedSector, setSelectedSector] = useBrowsingChoice<string>("sector", ALL_SECTORS, (v): v is string => typeof v === "string" && v.length < 100);
  const [period, setPeriod] = useBrowsingChoice<MapPeriod>("period", "d1", (v): v is MapPeriod => MAP_PERIODS.some((p) => p.key === v));
  const [selectedCode, setSelectedCode] = useBrowsingChoice<string>("stock", "", (v): v is string => typeof v === "string" && /^[A-Za-z0-9.-]{0,16}$/.test(v));
  const [periodReturns, setPeriodReturns] = useState<Record<string, MarketReturns>>({});
  const [periodLoading, setPeriodLoading] = useState(false);
  const [periodError, setPeriodError] = useState<string | null>(null);
  const [hoveredSector, setHoveredSector] = useState<string | null>(null);
  const [hoveredSectorRect, setHoveredSectorRect] = useState<{ left: number; top: number; right: number; bottom: number } | null>(null);
  const [desktopHoverEnabled, setDesktopHoverEnabled] = useState(false);
  const [sectorSparklines, setSectorSparklines] = useState<Record<string, MarketSparkline>>({});
  const [hovered, setHovered] = useState<MarketMapItem | null>(null);
  const [hoverPos, setHoverPos] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  useEffect(() => {
    const query = window.matchMedia("(min-width: 701px) and (hover: hover) and (pointer: fine)");
    const syncDesktopHover = () => {
      setDesktopHoverEnabled(query.matches);
      if (!query.matches) {
        setHoveredSector(null);
        setHoveredSectorRect(null);
      }
    };
    syncDesktopHover();
    query.addEventListener("change", syncDesktopHover);
    return () => query.removeEventListener("change", syncDesktopHover);
  }, []);
  const containerRef = useRef<HTMLDivElement>(null);
  const workspaceRef = useRef<HTMLDivElement>(null);
  const pageRef = useRef<HTMLDivElement>(null);
  const expandedFrom = useRef<{ height: number; scrollY: number } | null>(null);
  const expandButtonRef = useRef<HTMLButtonElement>(null);
  // The maps open in the page layout; only the Expand button opens the window-filling view.
  const [mapExpanded, setMapExpanded] = useState(false);
  const [size, setSize] = useState({ w: 0, h: 0 });

  useLayoutEffect(() => {
    if (!mapExpanded) {
      if (expandedFrom.current) {
        window.scrollTo(0, expandedFrom.current.scrollY);
        expandButtonRef.current?.focus({ preventScroll: true });
        expandedFrom.current = null;
      }
      return;
    }
    const workspace = workspaceRef.current;
    if (!workspace) return;
    const previousOverflow = document.body.style.overflow;
    const previousRootOverflow = document.documentElement.style.overflow;
    document.body.style.overflow = "hidden";
    document.documentElement.style.overflow = "hidden";
    setHovered(null);
    setHoveredSector(null);
    setHoveredSectorRect(null);
    setFinderOpen(false);

    // The portal is a direct child of body. Inert the branches outside the dialog,
    // including the surrounding NeoShell controls.
    const background: { element: HTMLElement; inert: boolean; visibility: string; priority: string }[] = [];
    let branch: HTMLElement = workspace;
    while (branch.parentElement) {
      for (const sibling of branch.parentElement.children) {
        if (sibling instanceof HTMLElement && sibling !== branch) {
          background.push({ element: sibling, inert: sibling.inert, visibility: sibling.style.getPropertyValue("visibility"), priority: sibling.style.getPropertyPriority("visibility") });
          sibling.inert = true;
          sibling.style.setProperty("visibility", "hidden", "important");
        }
      }
      branch = branch.parentElement;
      if (branch === document.body) break;
    }
    expandButtonRef.current?.focus({ preventScroll: true });
    const keydown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopImmediatePropagation();
        setMapExpanded(false);
      } else if (event.key === "Tab") {
        const controls = Array.from(workspace.querySelectorAll<HTMLElement>(
          'button:not(:disabled),select:not(:disabled),input:not(:disabled):not([type="radio"]),input[type="radio"]:checked,a[href],[tabindex="0"]'
        )).filter(element => element.getClientRects().length > 0);
        const first = controls[0], last = controls[controls.length - 1];
        if (event.shiftKey && (document.activeElement === first || !workspace.contains(document.activeElement))) {
          event.preventDefault();
          last?.focus({ preventScroll: true });
        } else if (!event.shiftKey && (document.activeElement === last || !workspace.contains(document.activeElement))) {
          event.preventDefault();
          first?.focus({ preventScroll: true });
        }
      }
    };
    window.addEventListener("keydown", keydown, true);
    return () => {
      window.removeEventListener("keydown", keydown, true);
      background.forEach(({ element, inert, visibility, priority }) => {
        element.inert = inert;
        if (visibility) element.style.setProperty("visibility", visibility, priority);
        else element.style.removeProperty("visibility");
      });
      document.body.style.overflow = previousOverflow;
      document.documentElement.style.overflow = previousRootOverflow;
    };
  }, [mapExpanded]);

  // Route restoration owns entry alignment to the map canvas on every screen size.

  const TIER1_REFRESH_MS = 10_000;
  const TIER2_REFRESH_MS = 30_000;
  const FULL_REFRESH_MS = 60_000;

  useEffect(() => {
    let cancelled = false;
    let fullInFlight = false;
    let hasFullSnapshot = false;
    const partialInFlight = new Set<number>();

    // Only the very first load shows the loading state — refreshes swap the data in
    // place so the map keeps rendering the previous snapshot instead of flashing empty.
    // fresh=false reuses the slow roster scrape. The backend independently refreshes
    // expired live quotes synchronously, so entry never waits for the next poll.
    const loadPartial = (limit: number, isInitial: boolean) => {
      if (partialInFlight.has(limit)) return;
      partialInFlight.add(limit);
      if (isInitial) setLoading(true);

      fetchMap(limit, false)
        .then((res) => {
          if (cancelled) return;
          setItems((prev) => mergeMapSnapshot(prev, res.items, false));
          setGeneratedAt(res.generated_at);
          setSession(res.session);
          setError(null);
        })
        .catch((err: Error) => {
          if (cancelled) return;
          if (isInitial) setError(err.message || "데이터를 불러오지 못했습니다.");
          // A failed background refresh keeps showing the last good snapshot rather
          // than replacing a working map with an error screen.
        })
        .finally(() => {
          partialInFlight.delete(limit);
          if (isInitial && !cancelled) setLoading(false);
        });
    };

    const loadFullList = () => {
      if (fullInFlight) return;
      fullInFlight = true;
      return fetchMap(fullLimit, false)
        .then((res) => {
          if (cancelled) return;
          // The full snapshot is authoritative (unlike the partial tiers above), so it
          // replaces state outright — that's also what drops names that fell off the tail.
          setItems((prev) => mergeMapSnapshot(prev, res.items, true));
          hasFullSnapshot = true;
          setGeneratedAt(res.generated_at);
          setSession(res.session);
          setError(null);
        })
        .catch(() => {
          // Long-tail refresh failing quietly keeps whatever is already on screen.
          if (!cancelled && !hasFullSnapshot && market === "us") setError("데이터를 불러오지 못했습니다.");
        })
        .finally(() => { fullInFlight = false; if (!cancelled) setLoading(false); });
    };

    // A US batch already quotes the entire index. Poll that one snapshot so tail
    // tiles, the table, tooltips and sector averages all move together.
    if (market === "us") {
      setLoading(true);
      loadFullList();
      const stop = startVisibilityAwareInterval(loadFullList, TIER1_REFRESH_MS);
      return () => { cancelled = true; stop(); };
    }

    loadPartial(tier1Limit, true);
    loadPartial(tier2Limit, true);
    loadFullList();

    const stopTier1 = startVisibilityAwareInterval(() => loadPartial(tier1Limit, false), TIER1_REFRESH_MS);
    const stopTier2 = startVisibilityAwareInterval(() => loadPartial(tier2Limit, false), TIER2_REFRESH_MS);
    const stopFull = startVisibilityAwareInterval(() => loadFullList(), FULL_REFRESH_MS);

    return () => {
      cancelled = true;
      stopTier1();
      stopTier2();
      stopFull();
    };
  }, [fetchMap, tier1Limit, tier2Limit, fullLimit, market]);

  useLayoutEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const update = () => {
      const w = el.clientWidth;
      const h = el.clientHeight;
      setSize(previous => previous.w === w && previous.h === h ? previous : { w, h });
    };
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
    // The canvas div now mounts immediately (see render below) instead of only after
    // data arrives, so size is already known by the time the real treemap is ready to
    // draw - no extra measure-then-render round trip standing between "data landed"
    // and "tiles visible".
  }, [view, mapExpanded, error]);

  // Sector options are derived from the loaded data (not the fixed backend keyword
  // list) so the dropdown only ever offers sectors that actually have stocks in the
  // current snapshot, ordered the same way the unfiltered map groups its zones
  // (by total market cap) so the list reads largest-sector-first.
  const sectorOptions = useMemo(() => {
    const totals = new Map<string, number>();
    for (const item of items) {
      totals.set(item.sector, (totals.get(item.sector) ?? 0) + item.marcap);
    }
    return Array.from(totals.entries())
      .sort((a, b) => b[1] - a[1])
      .map(([sector]) => sector);
  }, [items]);

  const codesKey = useMemo(() => items.map((item) => item.code).join(","), [items]);

  useEffect(() => {
    if (!enhancedSectorView || period === "d1" || !codesKey) return;
    const codes = codesKey.split(",").filter((code) => periodReturns[code]?.[period] === undefined);
    if (codes.length === 0) return;
    let cancelled = false;
    setPeriodLoading(true);
    setPeriodError(null);
    (async () => {
      try {
        // Sequential 100-code waves keep the upstream concurrency bounded at the
        // service's existing 12 workers while still painting each completed wave.
        for (let index = 0; index < codes.length; index += 100) {
          const response = await api.marketReturns(codes.slice(index, index + 100), market);
          if (cancelled) return;
          setPeriodReturns((previous) => ({ ...previous, ...response.items }));
        }
      } catch {
        if (!cancelled) setPeriodError("일부 기간 데이터를 불러오지 못했습니다.");
      } finally {
        if (!cancelled) setPeriodLoading(false);
      }
    })();
    return () => { cancelled = true; };
  }, [codesKey, enhancedSectorView, market, period]);

  const periodItems = useMemo(() => items.map((item) => {
    if (period === "d1") return item;
    const value = periodReturns[item.code]?.[period];
    return value === null || value === undefined ? item : { ...item, change_pct: value };
  }), [items, period, periodReturns]);

  const visibleItems = useMemo(
    () => (selectedSector === ALL_SECTORS ? periodItems : periodItems.filter((it) => it.sector === selectedSector)),
    [periodItems, selectedSector]
  );

  const hoveredSectorItems = useMemo(
    () => hoveredSector
      ? periodItems.filter((item) => item.sector === hoveredSector).sort((a, b) => b.marcap - a.marcap).slice(0, 6)
      : [],
    [hoveredSector, periodItems]
  );

  useEffect(() => {
    if (!enhancedSectorView || !desktopHoverEnabled || hoveredSectorItems.length === 0) return;
    const missing = hoveredSectorItems.map((item) => item.code).filter((code) => !sectorSparklines[code]);
    if (missing.length === 0) return;
    let cancelled = false;
    const timer = window.setTimeout(() => {
      api.marketSparklines(missing, market)
        .then((response) => {
          if (!cancelled) setSectorSparklines((previous) => ({ ...previous, ...response.items }));
        })
        .catch(() => {});
    }, 180);
    return () => { cancelled = true; window.clearTimeout(timer); };
  }, [desktopHoverEnabled, enhancedSectorView, hoveredSectorItems, market, sectorSparklines]);

  const sectorZones = useMemo<SectorZone[]>(() => {
    if (visibleItems.length === 0 || size.w === 0 || size.h === 0) return [];

    const bySector = new Map<string, MarketMapItem[]>();
    for (const item of visibleItems) {
      const list = bySector.get(item.sector) ?? [];
      list.push(item);
      bySector.set(item.sector, list);
    }

    const sectorInputs = Array.from(bySector.entries())
      .map(([sector, list]) => ({
        sector,
        stocks: list.sort((a, b) => b.marcap - a.marcap),
        totalMarcap: list.reduce((sum, it) => sum + it.marcap, 0),
      }))
      .sort((a, b) => b.totalMarcap - a.totalMarcap);

    const sectorRects = squarify(
      sectorInputs.map((s) => ({ id: s.sector, value: s.totalMarcap })),
      0,
      0,
      size.w,
      size.h
    );

    return sectorRects.map((rect) => {
      const group = sectorInputs.find((s) => s.sector === rect.id)!;
      const headerH = rect.h > 46 ? 20 : 0;
      const pad = rect.w > 6 && rect.h - headerH > 6 ? 1 : 0;
      const innerRects = squarify(
        group.stocks.map((s) => ({ id: s.code, value: s.marcap })),
        rect.x + pad,
        rect.y + headerH,
        Math.max(rect.w - pad * 2, 0),
        Math.max(rect.h - headerH - pad, 0)
      );
      const byCode = new Map(group.stocks.map((s) => [s.code, s]));
      const weightedChange = group.stocks.reduce((sum, s) => sum + s.change_pct * s.marcap, 0);
      return {
        sector: rect.id,
        rect,
        headerH,
        avgChangePct: group.totalMarcap > 0 ? weightedChange / group.totalMarcap : 0,
        tiles: innerRects.map((t) => ({ ...t, item: byCode.get(t.id)! })),
      };
    });
  }, [visibleItems, size]);

  const totalMarcap = useMemo(() => visibleItems.reduce((sum, it) => sum + it.marcap, 0), [visibleItems]);

  // Placeholder blocks shown in place of the real sector zones while the first
  // response is still in flight — run through the same squarify layout with made-up
  // weights, so the skeleton already has the treemap's blocky silhouette instead of a
  // blank card, and doesn't jump/reflow into a differently-shaped layout once the
  // real data swaps in.
  const skeletonRects = useMemo(() => {
    if (size.w === 0 || size.h === 0) return [];
    return squarify(
      SKELETON_SECTOR_WEIGHTS.map((value, i) => ({ id: `skeleton-${i}`, value })),
      0,
      0,
      size.w,
      size.h
    );
  }, [size]);

  const handleTileClick = (code: string) => {
    setSelectedCode(code);
    navigate(`/stock/${code}`);
  };

  // One batched translation request for every name currently loaded (tiles, table,
  // tooltip all read from this same array), rather than one call per row. US names
  // are already in English, so there's nothing to translate — pass an empty array
  // instead of wasting a translation request on text that never needs it.
  const translatedNames = useTranslatedTexts(market === "kr" ? items.map((it) => it.name) : []);
  const nameByCode = useMemo(() => {
    const map = new Map<string, string>();
    items.forEach((it, i) => map.set(it.code, translatedNames[i] ?? it.name));
    return map;
  }, [items, translatedNames]);
  // On US maps the ticker (not the full company name) is the primary label shown on
  // tiles/table rows; the full English name only shows in the hover/tap tooltip.
  const tileLabel = (code: string, name: string) => (market === "us" ? code : nameByCode.get(code) ?? name);

  const liveBadgeText = market === "us"
    ? (lang === "en" ? "Auto refresh: all stocks every 10s" : "전체 종목 10초 간격 자동 갱신")
    : (lang === "en" ? "Live (rank-based refresh: 10s–1min)" : "실시간 (순위별 10초 ~ 1분단위 갱신)");
  const isExtendedSession = session === "pre" || session === "post";

  // Redraws the current sector zones/tiles from scratch onto an off-screen canvas
  // instead of screenshotting the live DOM: that would need html2canvas or similar to
  // rasterize the actual tile buttons, and this way reuses the exact layout data that
  // renders the on-screen map, so the two can never visually drift apart. Shared by
  // the download button and the Kakao share button below, so the PNG the user saves
  // and the PNG that goes into the share sheet are always pixel-identical.
  const renderMapPng = async (): Promise<Blob | null> => {
    if (sectorZones.length === 0 || size.w === 0 || size.h === 0) return null;

    // Resolved inside the canvas, which keeps the 야간판 palette in both editions.
    const host = containerRef.current ?? document.body;
    const cardBg = resolveCssColor("var(--surface-1)", host);
    const gapColor = resolveCssColor("var(--map-gap)", host);
    const headerBg = resolveCssColor("color-mix(in srgb, var(--baseline) 35%, var(--surface-1))", host);
    const headerBorder = resolveCssColor("var(--gridline)", host);
    const textPrimary = resolveCssColor("var(--text-primary)", host);
    const upColor = resolveCssColor("var(--up-color)", host);
    const downColor = resolveCssColor("var(--down-color)", host);
    const sectorBorderW = 2;

    // Preload every tile's logo up front (same eligibility rule as the on-screen
    // render) so the draw pass below can stay synchronous once it starts.
    const iconByCode = new Map<string, HTMLImageElement>();
    const [, skhyFlagImg] = await Promise.all([
      Promise.all(
        sectorZones.flatMap((zone) =>
          zone.tiles.map(async (tile) => {
            const name = tileLabel(tile.item.code, tile.item.name);
            const { showIcon } = tileDisplayInfo(tile.w, tile.h, name);
            if (!showIcon) return;
            const img = await loadIconImage(tile.item.code, market);
            if (img) iconByCode.set(tile.item.code, img);
          })
        )
      ),
      // Same one flag SVG regardless of how many tiles need it (just SKHY, today) —
      // loaded once here rather than through iconByCode's per-ticker cache, since it
      // isn't keyed by ticker/market the way a company logo is.
      loadImage("/img/flag/kr.svg"),
    ]);

    const scale = Math.min(window.devicePixelRatio || 1, 2);
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(size.w * scale);
    canvas.height = Math.round((size.h + MAP_EXPORT_FOOTER_HEIGHT) * scale);
    const ctx = canvas.getContext("2d");
    if (!ctx) return null;
    ctx.scale(scale, scale);

    ctx.fillStyle = cardBg;
    ctx.fillRect(0, 0, size.w, size.h);

    for (const zone of sectorZones) {
      if (zone.headerH > 0) {
        ctx.fillStyle = headerBg;
        ctx.fillRect(zone.rect.x, zone.rect.y, zone.rect.w, zone.headerH);
        ctx.strokeStyle = headerBorder;
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(zone.rect.x, zone.rect.y + zone.headerH);
        ctx.lineTo(zone.rect.x + zone.rect.w, zone.rect.y + zone.headerH);
        ctx.stroke();

        const avgText = pct(zone.avgChangePct);
        ctx.font = `700 11px ${TILE_FONT_FAMILY}`;
        ctx.textBaseline = "middle";
        const avgWidth = ctx.measureText(avgText).width;
        const nameMaxWidth = Math.max(0, zone.rect.w - 14 - avgWidth - 6);

        ctx.fillStyle = textPrimary;
        ctx.textAlign = "left";
        ctx.fillText(truncateToWidth(ctx, t(zone.sector), nameMaxWidth), zone.rect.x + 7, zone.rect.y + zone.headerH / 2 + 1);

        ctx.fillStyle = zone.avgChangePct >= 0 ? upColor : downColor;
        ctx.textAlign = "right";
        ctx.fillText(avgText, zone.rect.x + zone.rect.w - 7, zone.rect.y + zone.headerH / 2 + 1);
        ctx.textAlign = "left";
      }

      for (const tile of zone.tiles) {
        const rgb = changeToRgb(tile.item.change_pct, TILE_NIGHT_MODE, market);
        ctx.fillStyle = rgbToCss(rgb);
        ctx.fillRect(tile.x, tile.y, tile.w, tile.h);
        ctx.strokeStyle = gapColor;
        ctx.lineWidth = 1;
        ctx.strokeRect(tile.x + 0.5, tile.y + 0.5, Math.max(tile.w - 1, 0), Math.max(tile.h - 1, 0));

        const name = tileLabel(tile.item.code, tile.item.name);
        const { showName, showPctOnly, fontSizes, showIcon, iconSize, iconGap } = tileDisplayInfo(
          tile.w,
          tile.h,
          name
        );
        if (!showName && !showPctOnly) continue;

        const pctText = pct(tile.item.change_pct);
        const padX = 5;
        const tileTextColor = textColorForRgb(rgb, TILE_NIGHT_MODE);
        ctx.fillStyle = tileTextColor;

        if (showName) {
          const icon = showIcon ? iconByCode.get(tile.item.code) : undefined;
          let textX = tile.x + padX;
          if (icon) {
            if (market === "us") {
              // The white plate .kospi-map-tile-icon--us gives these logos on screen,
              // for the same reason: they are mostly dark glyphs on transparency, and a
              // treemap tile is a saturated red or green underneath them.
              ctx.fillStyle = "#fff";
              ctx.fillRect(tile.x + padX, tile.y + 2, iconSize, iconSize);
              ctx.fillStyle = tileTextColor;
            }
            drawContained(ctx, icon, tile.x + padX, tile.y + 2, iconSize);
            textX += iconSize + iconGap;
          }

          ctx.font = `700 ${fontSizes.name}px ${TILE_FONT_FAMILY}`;
          ctx.textBaseline = "top";
          const shownName = truncateToWidth(ctx, name, tile.x + tile.w - padX - textX);
          ctx.fillText(shownName, textX, tile.y + 2);

          // The same actual flag image the on-screen tile shows next to SKHY's label
          // (see the img next to .kospi-map-tile-name in the DOM render below) rather
          // than a flag emoji baked into the name string — most Windows browsers have
          // no colour flag glyphs at all and would draw bare "KR" letters instead.
          if (skhyFlagImg && tile.item.code === "SKHY") {
            const flagH = fontSizes.name * 0.62;
            const flagW = flagH * (skhyFlagImg.width / skhyFlagImg.height || 1.5);
            const flagX = textX + ctx.measureText(shownName).width + 4;
            if (flagX + flagW <= tile.x + tile.w - padX) {
              ctx.drawImage(skhyFlagImg, flagX, tile.y + 2 + (fontSizes.name - flagH) / 2, flagW, flagH);
            }
          }

          ctx.font = `600 ${fontSizes.pct}px ${TILE_FONT_FAMILY}`;
          ctx.globalAlpha = 0.92;
          ctx.fillText(pctText, tile.x + padX, tile.y + 2 + fontSizes.name * 1.2 + 1);
          ctx.globalAlpha = 1;
        } else {
          ctx.font = `600 ${fontSizes.pct}px ${TILE_FONT_FAMILY}`;
          ctx.textBaseline = "middle";
          ctx.fillText(pctText, tile.x + padX, tile.y + tile.h / 2);
        }
      }

      ctx.strokeStyle = gapColor;
      ctx.lineWidth = sectorBorderW;
      ctx.strokeRect(
        zone.rect.x + sectorBorderW / 2,
        zone.rect.y + sectorBorderW / 2,
        Math.max(zone.rect.w - sectorBorderW, 0),
        Math.max(zone.rect.h - sectorBorderW, 0)
      );
    }

    drawMapExportFooter(ctx, size.w, size.h, cardBg, textPrimary, TILE_FONT_FAMILY);
    // Blob (rather than a data: URL) is required for the mobile save path below:
    // iOS Safari and in-app browsers (KakaoTalk, Naver, etc.) silently ignore
    // <a download> on data: URLs, so the "download" never actually saves a file there.
    return new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/png"));
  };

  // sectorLayerPosition places the layer from an estimated height, before it exists.
  // Once it has rendered, its real box is known: pull it back inside the viewport if
  // the sector it describes sits near the bottom or right edge.
  const sectorLayerRef = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    const el = sectorLayerRef.current;
    if (!el) return;
    const edge = 10;
    const r = el.getBoundingClientRect();
    const vw = document.documentElement.clientWidth;
    const vh = window.innerHeight;
    if (r.bottom > vh - edge) el.style.top = `${Math.max(edge, vh - edge - r.height)}px`;
    if (r.right > vw - edge) el.style.left = `${Math.max(edge, vw - edge - r.width)}px`;
  });

  const mapExport = useMapExport({
    render: renderMapPng,
    filePrefix,
    shareTitle: `${pageTitle} | K-Stock Hub`,
    shareText: `${t(subtitlePrefix)} ${t("종목 MAP")}`,
  });

  const page = (
    <div ref={pageRef} data-quote={market === "us" ? "us" : undefined} className={`d2 mm app kospi-map-page${enhancedSectorView ? " kospi-map-page--expanded" : ""}${mapExpanded ? " kospi-map-page--viewport" : ""}`} lang={lang}>
      <Tape />

      <main className="d2-main mm-main">
      <MoversEntry place="map" market={market === "us" ? "us" : "kr"} />
      <header className="app-header-trailing ng-map-heading">
        <div className="kospi-map-titlebar">
          <div>
            <div className="app-title-row">
              <h1 className="app-title">{section ? (lang === "ko" ? section.ko : section.en) : pageTitle}</h1>
              <span className="kospi-map-live-badge">
                <span className="kospi-map-live-dot" />
                {liveBadgeText}
              </span>
              {/* Outside regular hours tiles are colored by the live pre/after print
                  (2026-12-04); the tooltip/table show the regular close beside it. */}
              <SessionBadge session={session} />
              {isExtendedSession && (
                <span className="kospi-map-session-note">{t("가격·등락률은 시간외 실시간(전일 종가 대비) · 정규장 종가는 별도 표시")}</span>
              )}
              {/* The three card boards, right where a reader has just been told this
                  map is live — the map answers "what is the whole market doing", the
                  boards answer "what is each name doing", so this is the point in the
                  page where the second question is most likely to occur. Shown on all
                  four maps, this one included: the set of boards doesn't depend on
                  which map you're standing on, and leaving one map out would make the
                  boards look like they belong to the others. */}
              <span className="kospi-map-board-links">
                {BOARD_LINKS.map((board) => (
                  <Link key={board.to} to={board.to} className="kospi-map-board-link">
                    <RankIcon className="kospi-map-board-icon" />
                    {board.label}
                  </Link>
                ))}
              </span>
            </div>
            <p className="app-subtitle">
              {section ? (lang === "ko" ? section.taglineKo : section.taglineEn) : `${t(subtitlePrefix)} ${t("종목 MAP")}`}
              {generatedAt && (
                <span className="kospi-map-updated">
                  {lang === "en"
                    ? ` · fetched ${generatedAt.replace("T", " ")}`
                    : ` · 조회 ${generatedAt.replace("T", " ")}`}
                </span>
              )}
            </p>
          </div>
          <div className="kospi-map-view-actions">
            <div className="kospi-map-view-toggle">
              <button type="button" className={view === "map" ? "active" : ""} onClick={() => setView("map")}>
                {t("맵 보기")}
              </button>
              <button type="button" className={view === "table" ? "active" : ""} onClick={() => setView("table")}>
                {t("표로 보기")}
              </button>
              <MapExportButtons exp={mapExport} disabled={sectorZones.length === 0} />
              <CommunityShortcut board={market === "us" ? "global" : "kr"} />
            </div>
          </div>
        </div>
      </header>


      {error && <div className="error-state">{t(error)}</div>}
      {loading && (
        <span className="sr-only" role="status">
          {t(loadingLabel)}
        </span>
      )}

      {(!error || mapExpanded) && (
        <div className="kospi-map-workspace" ref={workspaceRef} role={mapExpanded ? "dialog" : undefined} aria-modal={mapExpanded ? true : undefined} aria-label={mapExpanded ? `${pageTitle} ${lang === "ko" ? "확대 보기" : "expanded view"}` : undefined}>
          {enhancedSectorView && (
            <aside className="kospi-map-period-rail" aria-label="조회 기간">
              <div className="kospi-map-period-head">
                <small>PERFORMANCE</small>
                <strong>조회 기간</strong>
                <p>기간별 변동률을 조회합니다.</p>
              </div>
              <div className="kospi-map-period-options">
                {MAP_PERIODS.map((option) => (
                  <label key={option.key} className={period === option.key ? "active" : ""}>
                    <input
                      type="radio"
                      name="map-period"
                      value={option.key}
                      checked={period === option.key}
                      onChange={() => setPeriod(option.key)}
                    />
                    <span><b>{option.label}</b><small>{option.detail}</small></span>
                  </label>
                ))}
              </div>
              <div className="kospi-map-period-status" aria-live="polite">
                {periodLoading ? "기간 수익률 계산 중…" : periodError || `${items.length.toLocaleString()}개 종목`}
              </div>
              <p className="kospi-map-period-note">기간별 변동률을 조회합니다.</p>
              {!mapExpanded && <AdZone kind="tower" />}
            </aside>
          )}
          <div className="kospi-map-workspace-main">
            <div className="kospi-map-legend">
            <div className="kospi-map-legend-info">
              <span className="kospi-map-legend-label">{t("하락")}</span>
              <span className="kospi-map-legend-bar" />
              <span className="kospi-map-legend-label">{t("상승")}</span>
              <span className="kospi-map-legend-scale">{market === "us" ? t("-3% ~ +3% 기준 포화 · 미국식 상승 녹색") : t("-5% ~ +5% 기준 포화")}</span>
            </div>
            <div className="ng-map-actions">
              <button
                ref={expandButtonRef}
                type="button"
                className="ng-map-expand-button"
                aria-expanded={mapExpanded}
                aria-label={lang === "ko" ? (mapExpanded ? "맵 확대 닫기" : "맵 화면 확대") : (mapExpanded ? "Close expanded map" : "Expand map to window")}
                title={mapExpanded ? (lang === "ko" ? "닫기 (Esc)" : "Close (Esc)") : undefined}
                onClick={() => {
                  if (!mapExpanded) {
                    expandedFrom.current = {
                      height: pageRef.current?.getBoundingClientRect().height ?? 0,
                      scrollY: window.scrollY,
                    };
                  }
                  setMapExpanded(!mapExpanded);
                }}
              >
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden="true">
                  <path d={mapExpanded ? "M6 6l12 12M18 6L6 18" : "M9 3H3v6m12-6h6v6M3 15v6h6m12-6v6h-6"} />
                </svg>
                {lang === "ko" ? (mapExpanded ? "닫기" : "화면 확대") : (mapExpanded ? "Close" : "Expand")}
              </button>
            <label className="kospi-map-sector-filter">
              <span className="kospi-map-sector-filter-label">{t("업종")}</span>
              <select
                value={selectedSector}
                onChange={(e) => setSelectedSector(e.target.value)}
                aria-label={t("업종")}
              >
                <option value={ALL_SECTORS}>{t("전체")}</option>
                {sectorOptions.map((sector) => (
                  <option key={sector} value={sector}>
                    {t(sector)}
                  </option>
                ))}
              </select>
            </label>
            </div>
            </div>

          {(view === "map" || mapExpanded) && (
            <div className="card kospi-map-canvas map-canvas-night" ref={containerRef} data-scroll-start="map" data-scroll-ready={!loading}>
              {loading &&
                skeletonRects.map((rect, i) => (
                  <div
                    key={rect.id}
                    className="kospi-map-skeleton-block"
                    style={{ left: rect.x, top: rect.y, width: rect.w, height: rect.h, animationDelay: `${i * 70}ms` }}
                  />
                ))}
              {!loading && sectorZones.map((zone) => (
                <div
                  key={zone.sector}
                  className="kospi-map-sector"
                  style={{ left: zone.rect.x, top: zone.rect.y, width: zone.rect.w, height: zone.rect.h }}
                  onMouseEnter={(event) => {
                    if (enhancedSectorView && desktopHoverEnabled) {
                      const rect = event.currentTarget.getBoundingClientRect();
                      setHoveredSector(zone.sector);
                      setHoveredSectorRect({ left: rect.left, top: rect.top, right: rect.right, bottom: rect.bottom });
                      setHoverPos({ x: event.clientX, y: event.clientY });
                    }
                  }}
                  onMouseMove={(event) => {
                    if (enhancedSectorView && desktopHoverEnabled) setHoverPos({ x: event.clientX, y: event.clientY });
                  }}
                  onMouseLeave={() => {
                    if (enhancedSectorView && desktopHoverEnabled) {
                      setHoveredSector(null);
                      setHoveredSectorRect(null);
                    }
                  }}
                >
                  {zone.headerH > 0 && (
                    <div className="kospi-map-sector-header" style={{ height: zone.headerH }}>
                      <span className="kospi-map-sector-name">{t(zone.sector)}</span>
                      <span
                        className="kospi-map-sector-avg"
                        style={{ color: zone.avgChangePct >= 0 ? "var(--up-color)" : "var(--down-color)" }}
                      >
                        {pct(zone.avgChangePct)}
                      </span>
                    </div>
                  )}
                  {zone.tiles.map((tile) => {
                    const rgb = changeToRgb(tile.item.change_pct, tileMode, market);
                    const bg = rgbToCss(rgb);
                    const textColor = textColorForRgb(rgb, tileMode);
                    const localX = tile.x - zone.rect.x;
                    const localY = tile.y - zone.rect.y;
                    const name = tileLabel(tile.item.code, tile.item.name);
                    const { showName, showPctOnly, fontSizes, showIcon, iconSize } = tileDisplayInfo(
                      tile.w,
                      tile.h,
                      name
                    );
                    // Both markets have a logo source now — Naver's icon host for KR
                    // codes, companiesmarketcap for US tickers (see ../usLogo).
                    return (
                      <button
                        key={tile.id}
                        type="button"
                        className={`kospi-map-tile${selectedCode === tile.item.code ? " is-last-selected" : ""}`}
                        data-surge={tile.item.change_pct >= SURGE_THRESHOLD && (showName || showPctOnly) ? "" : undefined}
                        aria-label={`${tile.item.name} ${tile.item.code}${selectedCode === tile.item.code ? " · 최근 선택" : ""}`}
                        style={{
                          left: localX,
                          top: localY,
                          width: tile.w,
                          height: tile.h,
                          background: bg,
                          color: textColor,
                          boxShadow: selectedCode === tile.item.code ? "inset 0 0 0 3px #f5d16b" : undefined,
                        }}
                        onClick={() => handleTileClick(tile.item.code)}
                        onMouseEnter={(e) => {
                          if (!enhancedSectorView) setHovered(tile.item);
                          setHoverPos({ x: e.clientX, y: e.clientY });
                        }}
                        onMouseMove={(e) => setHoverPos({ x: e.clientX, y: e.clientY })}
                        onMouseLeave={() => {
                          if (!enhancedSectorView) setHovered(null);
                        }}
                      >
                        {showName && (
                          <>
                            <span className="kospi-map-tile-name-row">
                              {tile.item.change_pct >= SURGE_THRESHOLD && (
                                <svg
                                  className="kospi-map-tile-crown"
                                  viewBox="0 0 24 18"
                                  aria-hidden="true"
                                  style={{ width: fontSizes.name * 1.25, height: fontSizes.name * 0.95 }}
                                >
                                  <path d="M2 15 L1 4 L7.5 9 L12 1.5 L16.5 9 L23 4 L22 15 Z" />
                                  <rect x="2" y="15.2" width="20" height="2.3" rx="0.6" />
                                  <circle cx="12" cy="1.8" r="1.6" />
                                  <circle cx="1.2" cy="4" r="1.3" />
                                  <circle cx="22.8" cy="4" r="1.3" />
                                </svg>
                              )}
                              {showIcon &&
                                (market === "us" ? (
                                  <UsStockIcon
                                    className="kospi-map-tile-icon kospi-map-tile-icon--us"
                                    style={{ width: iconSize, height: iconSize }}
                                    code={tile.item.code}
                                  />
                                ) : (
                                  <StockIcon
                                    className="kospi-map-tile-icon"
                                    style={{ width: iconSize, height: iconSize }}
                                    code={tile.item.code}
                                  />
                                ))}
                              <span className="kospi-map-tile-name" style={{ fontSize: fontSizes.name }}>
                                {name}
                              </span>
                              {tile.item.code === "SKHY" && (
                                <img
                                  className="kospi-map-tile-flag"
                                  src="/img/flag/kr.svg"
                                  alt=""
                                  loading="lazy"
                                  style={{ height: fontSizes.name * 0.62 }}
                                />
                              )}
                            </span>
                            <span className="kospi-map-tile-pct" style={{ fontSize: fontSizes.pct }}>
                              {pct(tile.item.change_pct)}
                            </span>
                          </>
                        )}
                        {showPctOnly && (
                          <span className="kospi-map-tile-pct" style={{ fontSize: fontSizes.pct }}>
                            {pct(tile.item.change_pct)}
                          </span>
                        )}
                      </button>
                    );
                  })}
                </div>
              ))}
              {!loading && (
                <MapSurgeFx
                  containerRef={containerRef}
                  layoutKey={sectorZones.map((zone) => zone.tiles.filter((tile) => tile.item.change_pct >= SURGE_THRESHOLD)
                    .map((tile) => `${tile.item.code}@${Math.round(tile.x)},${Math.round(tile.y)},${Math.round(tile.w)}`).join(";")).join("|")}
                />
              )}
            </div>
          )}

          {view === "table" && !mapExpanded && (
            <div className="card kospi-map-table-wrap" data-scroll-start="map" data-scroll-ready={!loading}>
              <table className="kospi-map-table">
                <thead>
                  <tr>
                    <th>#</th>
                    <th>{t("종목명")}</th>
                    <th>{t("업종")}</th>
                    <th>{t(marcapLabel)}</th>
                    <th>{t("현재가")}</th>
                    <th>{t("등락률")}</th>
                  </tr>
                </thead>
                <tbody>
                  {loading
                    ? SKELETON_TABLE_ROWS.map((i) => (
                        <tr key={`skeleton-${i}`} className="kospi-map-skeleton-row-tr" aria-hidden="true">
                          <td colSpan={6}>
                            <div className="kospi-map-skeleton-row" style={{ animationDelay: `${i * 60}ms` }} />
                          </td>
                        </tr>
                      ))
                    : visibleItems.map((item, idx) => (
                        <tr key={item.code} data-last-selected={selectedCode === item.code || undefined} tabIndex={0} onClick={() => handleTileClick(item.code)} onKeyDown={(event) => { if (event.key === "Enter" || event.key === " ") { event.preventDefault(); handleTileClick(item.code); } }} style={{ background: selectedCode === item.code ? "var(--mark)" : undefined }}>
                          <td>{idx + 1}</td>
                          <td className="kospi-map-table-name">
                            {tileLabel(item.code, item.name)}
                            {item.code === "SKHY" && (
                              <img className="kospi-map-tile-flag kospi-map-table-flag" src="/img/flag/kr.svg" alt="" loading="lazy" />
                            )}
                            {market === "kr" && <span className="top100-code">{item.code}</span>}
                          </td>
                          <td>{t(item.sector)}</td>
                          <td>{formatMarcapOrWeight(item.marcap, market, lang)}</td>
                          <td>{formatPrice(item.close, market, lang)}</td>
                          <td style={{ color: item.change_pct >= 0 ? "var(--up-color)" : "var(--down-color)" }}>
                            {pct(item.change_pct)}
                            {/* Same extended line as the map tooltip. */}
                            <SessionSplit quote={item} className="kospi-map-table-session" />
                          </td>
                        </tr>
                      ))}
                </tbody>
              </table>
            </div>
            )}
            {/* A horizontal banner under the map (11-21 zones): the width picks 970×90,
                728×90 or 468×60 on wide screens and 320×100 / 300×50 on phones. */}
            {!mapExpanded && <AdZone kind="break" withRail ready={!loading} className="kospi-map-ad-banner" />}
          </div>
        </div>
      )}

      {enhancedSectorView && desktopHoverEnabled && hoveredSector && (
        <section
          ref={sectorLayerRef}
          className="kospi-sector-layer"
          aria-live="polite"
          style={sectorLayerPosition(hoverPos, hoveredSectorRect)}
        >
          <header>
            <div>
              <small>SECTOR OVERVIEW</small>
              <h2>{hoveredSector}</h2>
            </div>
            <strong className={(sectorZones.find((zone) => zone.sector === hoveredSector)?.avgChangePct ?? 0) >= 0 ? "up" : "down"}>
              {pct(sectorZones.find((zone) => zone.sector === hoveredSector)?.avgChangePct ?? 0)}
            </strong>
          </header>
          <div className="kospi-sector-layer-meta">
            <time>{generatedAt?.replace("T", " ") || new Date().toLocaleString("ko-KR")} 기준</time>
            <span>{MAP_PERIODS.find((option) => option.key === period)?.label} 성과</span>
          </div>
          <p className="kospi-sector-layer-summary">
            {SECTOR_SUMMARIES[hoveredSector] || SECTOR_SUMMARIES["기타"]}
          </p>
          <div className="kospi-sector-layer-columns" aria-hidden="true">
            <span>종목 · 시가총액순</span><span>최근 차트</span><span>현재가</span><span>변동률</span>
          </div>
          <div className="kospi-sector-layer-list">
            {hoveredSectorItems.map((item, index) => (
              <div className="kospi-sector-layer-row" key={item.code}>
                <span className="kospi-sector-layer-name">
                  <i>{index + 1}</i><b>{nameByCode.get(item.code) ?? item.name}</b><small>{item.code}</small>
                </span>
                <SectorSparkline points={sectorSparklines[item.code]?.points ?? []} positive={item.change_pct >= 0} />
                <span className="kospi-sector-layer-price">{formatPrice(item.close, market, lang)}</span>
                <strong className={item.change_pct >= 0 ? "up" : "down"}>{pct(item.change_pct)}</strong>
              </div>
            ))}
          </div>
          <footer>시가총액 상위 6개 · 면적은 시가총액, 색상은 선택 기간 수익률 기준</footer>
        </section>
      )}

      {hovered && (
        <FloatingTip className="kospi-map-tooltip" x={hoverPos.x} y={hoverPos.y}>
          <div className="kospi-map-tooltip-title">
            {nameByCode.get(hovered.code) ?? hovered.name}
            {hovered.code === "SKHY" && (
              <img className="kospi-map-tile-flag kospi-map-tooltip-flag" src="/img/flag/kr.svg" alt="" loading="lazy" />
            )}{" "}
            <span className="top100-code">{hovered.code}</span>
          </div>
          <div className="kospi-map-tooltip-row">{t("업종")} {t(hovered.sector)}</div>
          <div className="kospi-map-tooltip-row">{t(marcapLabel)} {formatMarcapOrWeight(hovered.marcap, market, lang)}</div>
          <div className="kospi-map-tooltip-row">
            {t(hovered.extended_headline ? extendedLabel(hovered) : hovered.extended_price != null ? "정규장 종가" : "현재가")} {formatPrice(hovered.close, market, lang)}
          </div>
          <div
            className="kospi-map-tooltip-row"
            style={{ color: hovered.change_pct >= 0 ? "var(--up-color)" : "var(--down-color)" }}
          >
            {t("등락")} {formatChangeAmount(hovered.change, market, lang)} ({pct(hovered.change_pct)})
          </div>
          {/* The pre/post or NXT print, against the regular close above. Renders
              nothing when there is none. */}
          <SessionSplit quote={hovered} className="kospi-map-tooltip-row" />
          <div className="kospi-map-tooltip-row">
            {t("맵 면적 비중")} {totalMarcap > 0 ? ((hovered.marcap / totalMarcap) * 100).toFixed(2) : "0.00"}%
          </div>
        </FloatingTip>
      )}

      <MapPreviewModal exp={mapExport} />

      </main>

      <Colophon />
      <Finder open={finderOpen} onClose={() => setFinderOpen(false)} />
    </div>
  );

  if (!mapExpanded) return page;
  return (
    <>
      <div aria-hidden="true" style={{ height: expandedFrom.current?.height }} />
      {createPortal(
        <div className="ng-content ng-map-viewport-host">{page}</div>,
        document.body,
      )}
    </>
  );
}
