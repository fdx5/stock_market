import { isServerEtf, keepServerMetadata } from "./useStockDetailSeo";
import { lazy, Suspense, useEffect, useLayoutEffect } from "react";
import { GUIDE_SEO } from "./guides/catalog";
import { GROWTH_SEO, HOT_ISSUE_EDITION, MOVERS_EDITION, US_MOVERS_EDITION, publicMarket, todayMetadata } from "./growth/publicLinks";
import { syncThemeForPath } from "./theme";
import { attachDeskBgm, setDeskBgmOn } from "./desk2/deskBgmStore";
import LoadingState from "./components/LoadingState";
import {loadDroneExplorePage} from './components/droneExploreLoader';
import VoltarisIngressLink from "./components/VoltarisIngressLink";
import HeaderBookmark from "./components/HeaderBookmark";
import HeaderVisitorBadge from "./components/HeaderVisitorBadge";
import { useActivityTracking } from "./useActivityTracking";
import { isPulseBoardPath, navigate, navigationSnapshot, useRoute } from "./router";
import { isBrowsingPage, ReadingRestoration } from "./browsingMemory";
import ReadingTools from "./components/ReadingTools";
import "./components/marketBriefPrint.css";
import NeoShell from "./neo/NeoShell";
import { RETIRED_SERVICES, SERVICES, serviceForPath } from "./markets/catalog";
const ServiceWorkspacePage = lazy(() => import("./markets/ServiceWorkspacePage"));
import AdminWorkspace from "./components/AdminWorkspace";
const TreasuryDetailPage = lazy(() => import("./desk2/world/TreasuryDesk").then(module => ({ default: module.TreasuryDetailPage })));
import { useDesignMode } from "./neo/settings";
import { MARKET_ASSETS } from "./marketAssets";
import socialCards from "./neo/socialCards.json";
import { updateWalkShare } from './walkmode/shareMeta';
const SOCIAL_CARDS: Record<string, { title: string; description: string; image: string; cdnRoot?: string; alt: string; width?: number; height?: number }> = socialCards;
const AssetPricePage = lazy(() => import("./neo/AssetPricePage"));
const SkyBoard = lazy(() => import("./celestial/SkyBoard"));
const PulseBoardPage = lazy(() => import("./neo/PulseBoardPage"));
const ChristmasVillage = lazy(() => import("./neo/christmas/ChristmasVillage"));
const WreckfangPage = lazy(() => import("./neo/WreckfangPage"));
const WaveZone = lazy(() => import("./neo/waveZone/WaveZone"));
const ExchangePage = lazy(() => import("./exchange/ExchangePage"));
const CommunityPage = lazy(() => import("./neo/CommunityPage"));

// Route-level code splitting: each page only ships the JS it actually needs (e.g. the
// map pages never pull in lightweight-charts, which only Dashboard/IndexChart/
// InvestorTrend use) instead of every route's code landing in one bundle regardless
// of which page a visitor lands on first.
/* The market desk — the stock desk rebuilt around what a reader actually does
   with it, reached through the wormhole off Saturn. It carries everything
   /dashboard carries and reuses the same components to do it, so the two are
   the same information in two arrangements rather than two codebases; what
   differs is the order, the grouping and what is on screen at once. */
const MarketDeskPage = lazy(() => import("./components/MarketDeskPage"));
/* The market desk as a live broadsheet (see src/desk2) — what /desk serves now.
   The widget desk above it moved to /desk2 and is kept reachable, unindexed,
   for anyone who still wants that arrangement. Each has its own scoped
   stylesheet, so neither can affect the other. */
const Desk2Page = lazy(() => import("./desk2/Desk2Page"));
const SupportPage = lazy(() => import("./desk2/SupportPage"));
const SupportSuccessPage = lazy(() => import("./desk2/SupportSuccessPage"));
const GuidesPage = lazy(() => import("./guides/GuidesPage"));
const MarketPulsePage = lazy(() => import("./growth/MarketPulsePage"));
/* 종목면 and 종목정보 in the same broadsheet as the desk. The classic
   StockIntelligencePage / UsStockIntelligencePage / StocksPage stay in the tree,
   unrouted, so either can be put back with one line here. */
const BroadsheetStockPage = lazy(() => import("./desk2/stock/StockPage"));
const StockReportPage = lazy(() => import("./desk2/stock/StockReportPage"));
const BroadsheetStocksPage = lazy(() => import("./desk2/stocks/StocksPage"));
const StockCatalogPage = lazy(() => import("./neo/StockCatalogPage"));
const EtfMarketPage = lazy(() => import("./neo/etf/EtfMarketPage"));
const NeoMarketBriefPage = lazy(() => import("./neo/MarketBriefPage"));
/* The three TOP 100 boards; one component, so switching boards keeps it mounted.
   The classic StockBoardPage stays in the tree, unrouted. */
const NeoTop100Page = lazy(() => import("./neo/Top100Page"));
const WorldMarketsPage = lazy(() => import("./neo/WorldMarketsPage"));
const HotIssuesPage = lazy(() => import("./neo/HotIssuesPage"));
const MoversPage = lazy(() => import("./neo/MoversPage"));
const ThemesPage = lazy(() => import("./neo/ThemesPage"));
const IndexLandingPage = lazy(() => import("./neo/IndexLandingPage"));
import type { IndexLandingKey } from "./neo/IndexLandingPage";
const BroadsheetForecastPage = lazy(() => import("./desk2/forecast/ForecastPage"));
const BroadsheetGradingPage = lazy(() => import("./desk2/forecast/GradingPage"));
const BroadsheetGlobalCapPage = lazy(() => import("./desk2/globalcap/GlobalCapPage"));
const BroadsheetNewsPage = lazy(() => import("./desk2/news/NewsPage"));
const BroadsheetCapFightPage = lazy(() => import("./desk2/capfight/CapFightPage"));
const SpaceGalleryPage = lazy(() => import("./neo/SpaceGalleryPage"));
const InvestmentVideosPage = lazy(() => import("./desk2/discover/DiscoveryPages").then(m => ({ default: m.InvestmentVideosPage })));
const InvestorsPage = lazy(() => import("./desk2/discover/DiscoveryPages").then(m => ({ default: m.InvestorsPage })));
const InvestorPortfolioPage = lazy(() => import("./desk2/discover/DiscoveryPages").then(m => ({ default: m.InvestorPortfolioPage })));
const BroadsheetWorldPage = lazy(() => import("./desk2/world/WorldPage"));
/* The entrance. "/" is a gateway rather than a dashboard — the stock desk it
   used to be is reached from the star at the centre of the page, and anything
   that means "open a stock" targets /desk?code=.

   The desk moved. Every link on the site — the star and the two stock moons in
   the sky, every page's home link and back link, the footer, and every "open
   this stock" from a map tile, a board card or a prediction row — now points at
   /desk, and the command palette's own "클래식 대시보드" entry is the last
   thing on the site that still points at /dashboard on purpose. Old
   bookmarks, shared links and search results keep sending real traffic there
   regardless — see DashboardRedirect below, which is the whole handling that
   gets any of it onto the desk instead of the retired page.

   Two entrances have been built against that same site map. This is the second
   one: the solar system rendered in WebGL rather than in CSS 3D transforms.
   The first one — components/Hub.tsx, with hub.css and CelestialBody.tsx —
   is deliberately still in the tree but is no longer routed anywhere, so it
   ships in no chunk and is reachable from no URL. It is kept, not deleted, so
   the CSS-3D version stays available to read and to bring back; putting it
   back online is one `else if` here. Note that it is still type-checked, since
   tsconfig includes all of src/.

   Lazy like every other route and, unlike the CSS one, genuinely worth it:
   this chunk pulls in three.js and its post-processing stack. */
const HubType2 = lazy(() => import("./components/HubType2"));
const NeoHome = lazy(() => import("./neo/NeoAtlasHome"));
const InvestorTrendPage = lazy(() => import("./components/InvestorTrendPage"));
const SearchLandingPage = lazy(() => import("./components/SearchLandingPage"));
const IndexChartPage = lazy(() => import("./components/IndexChartPage"));
// The three sibling card boards — top 100 by size, grouped by 업종. All three render
// the same component, so they share a chunk rather than shipping three copies of it.
const KospiBoardPage = lazy(() => import("./components/KospiBoardPage"));
const KosdaqBoardPage = lazy(() => import("./components/KosdaqBoardPage"));
const NasdaqBoardPage = lazy(() => import("./components/NasdaqBoardPage"));
const KospiMapPage = lazy(() => import("./components/KospiMapPage"));
const KosdaqMapPage = lazy(() => import("./components/KosdaqMapPage"));
const Sp500MapPage = lazy(() => import("./components/Sp500MapPage"));
const Nasdaq100MapPage = lazy(() => import("./components/Nasdaq100MapPage"));
const NasdaqMapPage = lazy(() => import("./components/NasdaqMapPage"));
const DowMapPage = lazy(() => import("./components/DowMapPage"));
const MyHeatmapPage = lazy(() => import("./components/MyHeatmapPage"));
const RealEstateMapPage = lazy(() => import("./components/RealEstateMapPage"));
const DroneExplorePage = lazy(loadDroneExplorePage);
const DriveGamePage = lazy(() => import("./drivegame/DriveGamePage"));
const WalkPage = lazy(() => import("./walkmode/WalkPage"));
const TugOfWarPage = lazy(() => import("./components/TugOfWarPage"));
const GlobalStockPage = lazy(() => import("./components/GlobalStockPage"));
const UsStockIntelligencePage = lazy(() => import("./components/UsStockIntelligencePage"));
const MarketCapFightPage = lazy(() => import("./components/MarketCapFightPage"));
const GlobalTop100Page = lazy(() => import("./components/GlobalTop100Page"));
const EtfPage = lazy(() => import("./components/EtfPage"));
const NewsPage = lazy(() => import("./components/NewsPage"));
const MarketBriefPage = lazy(() => import("./components/MarketBriefPage"));
const AiPredictionPage = lazy(() => import("./components/AiPredictionPage"));
const PredictionGradingPage = lazy(() => import("./components/PredictionGradingPage"));
// Pulls in lightweight-charts, so it stays out of every other route's bundle.
const DramPriceHistoryPage = lazy(() => import("./components/DramPriceHistoryPage"));
const DiscussionExplorerPage = lazy(() => import("./components/DiscussionExplorerPage"));
const MarketBubblePage = lazy(() => import("./components/MarketBubblePage"));
const MarketBubbleType2 = lazy(() => import("./components/MarketBubbleType2"));
const KospiOrbitPage = lazy(() => import("./components/KospiOrbitPage"));
const StocksPage = lazy(() => import("./components/StocksPage"));
const StockIntelligencePage = lazy(() => import("./components/StockIntelligencePage"));
const AdminLoginPage = lazy(() => import("./components/AdminLoginPage"));
const AdminDashboardPage = lazy(() => import("./components/AdminDashboardPage"));
const AdminSystemAtlasPage = lazy(() => import("./components/AdminSystemAtlasPage"));
const AdminDbPage = lazy(() => import("./components/AdminDbPage"));
const AdminGrowthPage = lazy(() => import("./components/AdminGrowthPage"));
const AdminSupportLogPage = lazy(() => import("./components/AdminSupportLogPage"));
const AdminLivePage = lazy(() => import("./components/AdminLivePage"));
// The neuron monitor is the one route that pulls in three.js. Lazy like every other
// page, so that ~150KB gzipped lands only when an admin actually opens it and never
// touches a visitor's bundle.
const MonitorPage = lazy(() => import("./components/MonitorPage"));
// Floating "최근 본 종목" rail — docked outside the content column on wide
// desktop viewports, only on the pages in RECENT_DOCK_PATHS below. Lazy and
// wrapped in its own silent Suspense so it never delays the page it floats
// beside, and self-hides on any allowed route without enough gutter room for
// it — see RecentStocksDock.tsx.
const RecentStocksDock = lazy(() => import("./components/RecentStocksDock"));
const DeskBgmFloat = lazy(() => import("./desk2/DeskBgmFloat"));

/** The one handling old /dashboard traffic gets: straight to the desk, query
 * string carried along as-is (?code=/&name= are exactly what MarketDeskPage
 * itself reads off /desk). Rendered instead of <Dashboard/> so a visitor who
 * still has the old URL bookmarked never sees the retired page, even briefly
 * — Dashboard's own chunk is never requested for this path. */
function DashboardRedirect() {
  useEffect(() => {
    navigate(`/desk${window.location.search}`);
  }, []);
  return null;
}

/** Retired research pages (2026-12-11): the server already answers their URLs with a
 *  301; in-app history that still holds one is replaced by the closest live page. */
function RetiredRedirect({ to }: { to: string }) {
  useEffect(() => { window.location.replace(to); }, [to]);
  return null;
}

const PUBLIC_PAGE_SEO: Record<string, { title: string; description: string }> = {
  "/wave-zone": { title: "Wave Zone · 밤바다 3D 라운지 | KOSPIMAP", description: "달빛 아래 파도를 감상하며 3D 라운지를 탐험하세요. 투명 LED 창에서 코스피·코스닥·나스닥100 각 100종목의 등락을 확인할 수 있습니다." },
  "/wave-zone/rail": { title: "Wave Zone 스카이 레일 · 500km/h 미래 진공 열차 | KOSPIMAP", description: "에테르 터미널에서 출발해 피오르 대폭포·설산·2050 미래 도시를 최고 시속 500km로 질주하는 3D 진공 튜브 스카이 레일 체험." },
  "/world-markets": { title: "전세계 증시 | 세계 주요 지수와 국가별 증시 뉴스 | K-Stock Hub", description: "14개 시장의 S&P 500, 코스피, 나스닥 등 주요 지수 17개를 히트맵과 수익률 차트로 비교하세요. 환율, 미국 국채 금리, 시가총액과 국가별 증시 뉴스를 함께 확인할 수 있습니다." },
  ...Object.fromEntries([["kr", "국내 증시"], ["global", "해외 증시"], ["property", "부동산"]].map(([id, name]) => [`/community/${id}`, { title: `${name} 커뮤니티 | K-Stock Hub`, description: `${name} 커뮤니티의 공개 글을 최신순으로 모아 보고 원문과 댓글을 편리하게 확인하세요.` }])),
  ...Object.fromEntries(SERVICES.map(s => [s.path, { title: `${s.name} | K-Stock Hub`, description: s.question + " " + s.criteria }])),
  ...Object.fromEntries(MARKET_ASSETS.map(asset => [`/prices/${asset.key}`, { title: `${asset.ko} 시세·1년 차트·일별 가격 | K-Stock Hub`, description: `${asset.ko}의 최근 1년 가격 차트와 일자별 시가, 고가, 저가, 종가 및 등락률을 확인하세요.` }])),
  "/investors": { title: "거물 포트폴리오 | K-Stock Hub", description: "해외 투자 거물과 연관 운용사의 공개 주식 보유 비중, 신규 편입, 공통 보유 종목을 확인하세요." },
  "/space": { title: "우주 힐링 갤러리 — NASA 로먼 우주망원경 첫 이미지 확대 감상 | KOSPIMAP", description: "NASA 로먼 우주망원경이 처음 공개한 오리온 성운·우리 은하 중심·용골자리 성운 등 초고해상도 이미지를 전체 화면으로 끝없이 확대해 감상하세요." },
  "/wreckfang": { title: "레크팽 WRECKFANG 제작기 · 개발 방식과 주행 스킬 | KOSPIMAP", description: "12월 17일부터 26일까지 레크팽을 만든 10일간의 기록. 실제 게임 화면으로 3D 그래픽과 주행 물리의 변화를 비교하고 퍼펙트 스타트, 클린 추월, 팽 모드를 익혀 보세요." },
  "/investment-videos": { title: "오늘의 투자 영상 | K-Stock Hub", description: "국내 주식과 나스닥·미국 주식 한국어 영상. 전일부터 오늘 오전 8시까지 공개된 영상 중 수집 후보를 조회수로 정렬합니다." },
  "/support": {
    title: "커피 한 잔 후원하기 | K-Stock Hub",
    description: "커피 한 잔으로 마켓데스크의 꾸준한 업데이트와 안정적인 서버 운영을 응원해 주세요. Buy Me a Coffee와 카카오페이로 간편하게 후원하실 수 있습니다.",
  },
  "/": {
    title: "코스피맵 | 코스피·코스닥 히트맵, 오늘 증시와 급등주 한눈에",
    description: "코스피·코스닥·미국 증시 시세와 시가총액 맵, 주식·ETF 거래대금 순위, 뉴스와 종목토론을 한눈에 확인하세요.",
  },
  "/desk": {
    title: "오늘의 주식 시황과 실시간 시세 | K-Stock Hub",
    description: "코스피·코스닥 시장 현황, 국내외 주식 실시간 시세, 거래대금·상승·하락 종목 순위와 주요 뉴스를 확인하세요.",
  },
  "/map": {
    title: "코스피맵 | 코스피 시가총액 맵과 주식 히트맵",
    description: "코스피 상위 500개 종목을 시가총액 비중과 등락률로 표현한 실시간 주식 히트맵입니다. 업종별 시장 흐름을 한눈에 확인하세요.",
  },
  "/kosdaq-map": {
    title: "코스닥 시가총액 맵·주식 히트맵 | K-Stock Hub",
    description: "코스닥 주요 종목의 시가총액 비중과 등락률을 업종별 히트맵으로 비교하고 오늘의 시장 흐름을 확인하세요.",
  },
  "/sp500-map": {
    title: "S&P500 시가총액 맵·미국 주식 히트맵 | K-Stock Hub",
    description: "S&P500 종목의 시가총액 비중과 등락률을 한눈에 비교하는 미국 주식 시장 히트맵입니다.",
  },
  "/nasdaq-map": {
    title: "나스닥 시가총액 맵 · 나스닥 상위 500종목 히트맵 | K-Stock Hub",
    description: "나스닥 상장 시가총액 상위 500종목의 비중과 등락률을 업종별 실시간 주식 히트맵으로 한눈에 확인하세요.",
  },
  "/dow-map": {
    title: "다우 30 맵 · 다우존스 구성 종목 히트맵 | K-Stock Hub",
    description: "다우존스 산업평균지수 30개 구성 종목의 지수 내 가격 비중과 등락률을 히트맵으로 확인하세요.",
  },
  "/my-heatmap": {
    title: "나만의 히트맵 · 내 종목으로 만드는 주식 히트맵 | K-Stock Hub",
    description: "코스피·코스닥·S&P 500·나스닥·다우 30에서 원하는 종목만 골라 나만의 주식 히트맵을 만들고, 여러 개를 탭으로 저장해 PC와 모바일에서 함께 쓰세요.",
  },
  "/nasdaq100-map": {
    title: "나스닥100 시가총액 맵·미국 증시 | K-Stock Hub",
    description: "나스닥100 주요 기술주의 시가총액 비중과 등락률을 실시간 주식 히트맵으로 확인하세요.",
  },
  "/etf": {
    title: "국내·미국 ETF 순위와 거래대금 | K-Stock Hub",
    description: "국내 ETF와 미국 ETF의 시세, 등락률, 수익률과 거래대금 순위를 검색하고 비교하세요.",
  },
  "/etf/kr": {
    title: "국내 ETF 마켓 · 인기 순위·수익률 비교 | K-Stock Hub",
    description: "국내 상장 ETF의 거래대금 인기 순위, 현재가, 기간별 수익률과 테마별 거래 흐름을 확인하고 최대 4개 상품을 비교하세요.",
  },
  "/etf/us": {
    title: "해외 ETF 마켓 · 미국 ETF 인기 순위·수익률 비교 | K-Stock Hub",
    description: "미국 상장 해외 ETF의 거래대금 인기 순위, 달러 시세, 기간별 수익률과 테마별 흐름을 확인하고 최대 4개 상품을 비교하세요.",
  },
  "/kospi-100": {
    title: "코스피 시가총액·등락률 순위 TOP 100 | K-Stock Hub",
    description: "코스피 상위 100종목의 시가총액, 거래량, 등락률과 기간별 수익률을 카드와 비교표로 확인하세요.",
  },
  "/kosdaq-100": {
    title: "코스닥 시가총액·등락률 순위 TOP 100 | K-Stock Hub",
    description: "코스닥 상위 100종목의 시가총액, 거래량, 등락률과 기간별 수익률을 카드와 비교표로 확인하세요.",
  },
  "/nasdaq-100": {
    title: "나스닥 종목 시세와 순위 TOP 100 | K-Stock Hub",
    description: "나스닥 100 구성 종목의 주가, 지수 비중, 등락률과 기간별 수익률을 카드와 비교표로 확인하세요.",
  },
  "/global-top100": {
    title: "세계 기업 시가총액 순위 TOP 100 | K-Stock Hub",
    description: "글로벌 기업 시가총액 순위와 국가·업종별 주요 기업 정보를 한눈에 확인하세요.",
  },
  "/discussion-explorer": {
    title: "주식·ETF 종목토론 | K-Stock Hub",
    description: "국내외 주식과 ETF의 최근 게시글과 댓글을 3D 공간에서 탐색하고 종목별 투자자 의견을 확인하세요.",
  },
  "/market-bubbles": {
    title: "증시버블 · 시가총액 TOP 20 | K-Stock Hub",
    description: "코스피·코스닥·나스닥 시가총액 상위 20개 종목의 현재가와 등락률을 움직이는 버블로 확인하세요.",
  },
  "/market-bubbles2": {
    title: "증시버블 NEO · 3D 은하 시가총액 | K-Stock Hub",
    description: "코스피·코스닥·나스닥 시가총액 TOP 20을 심우주 은하에서 탐험하세요. 워프 이동, 시네마 투어, 레이더 탐색과 실시간 버스트 이펙트로 종목 흐름을 확인할 수 있습니다.",
  },
  "/kospi-orbit": {
    title: "코스피 증시궤도 · 업종과 주도주 3D 시각화 | K-Stock Hub",
    description: "코스피 시가총액과 등락률을 3D 항성계로 탐색하고 오늘의 주도 업종, 급등주와 거래 집중 종목을 한눈에 확인하세요.",
  },
  "/kosdaq-orbit": {
    title: "코스닥 증시궤도 · 업종과 주도주 3D 시각화 | K-Stock Hub",
    description: "코스닥 주요 종목의 시가총액과 등락률을 3D 궤도로 비교하고 강한 업종과 오늘의 주도주를 빠르게 확인하세요.",
  },
  "/nasdaq100-orbit": {
    title: "나스닥100 증시궤도 · 미국 주식 3D 시각화 | K-Stock Hub",
    description: "나스닥100 시가총액과 등락률을 3D 우주에서 탐색하고 미국 증시 주도 업종과 강한 종목을 한눈에 확인하세요.",
  },
  "/ai-prediction": {
    title: "AI 주가 예측과 종목 분석 | K-Stock Hub",
    description: "국내 주식과 미국 주식의 AI 예측 결과, 근거 지표와 과거 예측 채점 결과를 확인하세요.",
  },
  "/news": {
    title: "오늘의 국내외 증시 뉴스 | K-Stock Hub",
    description: "국내 증시와 미국 증시에 영향을 주는 주요 글로벌 경제·기업 뉴스를 한곳에서 확인하세요.",
  },
  "/market-brief": {
    title: "오늘 브리핑 | K-Stock Hub",
    description: "오늘 코스피·코스닥 종가, 외국인·기관 수급, 거래대금, 상승 종목 비중과 업종 흐름을 분석한 데이터 기반 오늘 브리핑입니다.",
  },
  "/fight": {
    title: "기업 시가총액 비교·시총대결 | K-Stock Hub",
    description: "국내외 주요 기업의 시가총액과 기업 정보를 직관적으로 비교하세요.",
  },
  "/dram-price": {
    title: "D램·메모리 반도체 가격 추이 | K-Stock Hub",
    description: "D램 현물가격과 메모리 반도체 가격 변화를 기간별 차트로 확인하세요.",
  },
};

// Pages the recent-stocks dock is allowed on — the reader-facing "browsing a
// stock or a ranking" surfaces, not the maps, battles, admin tools or the two
// full-bleed 3D pages. Deliberately an explicit allowlist rather than "every
// page with an .app column": that would also cover the map pages, /battle,
// /ai-prediction/grading and friends, none of which were asked for.
const BGM_FLOAT_PATHS = new Set([
  "/market-bubbles",
  "/market-bubbles2",
  "/kospi-orbit",
  "/kosdaq-orbit",
  "/nasdaq100-orbit",
  "/sp500-orbit",
  "/admin",
  "/admin/dashboard",
  "/admin/monitor",
  "/admin/growth",
  "/admin/live",
  "/admin/support-log",
  "/admin/db",
]);
const RECENT_DOCK_PATHS = new Set([
  "/desk", "/desk2", "/global", "/etf", "/kospi-100", "/kosdaq-100", "/nasdaq-100",
  "/ai-prediction", "/global-top100", "/fight", "/news",
]);

export default function App() {
  useEffect(() => {
    if (window.self === window.top || window.name !== "facility-browser") return;
    const escape = (e: KeyboardEvent) => { if (e.code === "Escape") window.parent.postMessage({ type: "facility-close" }, "*"); };
    window.addEventListener("keydown", escape, true); return () => window.removeEventListener("keydown", escape, true);
  }, []);
  const design = useDesignMode();
  const path = useRoute();
  const location = navigationSnapshot();
  // kospimap.com/ opens the KOSPI map on every device; the command home stays at /?command.
  const mapHome = path === "/" && !new URLSearchParams(window.location.search).has("command");
  // Restore/scroll as /map so phones land on the map's start, as a /map visit does.
  const restorationUrl = mapHome ? location.url.replace(/^\/(?=[?#]|$)/, "/map") : location.url;
  const facilityFrame = window.self !== window.top && (window.name === "facility-browser" || new URLSearchParams(window.location.search).get("inframe") === "1");
  useEffect(() => {
    if (facilityFrame) window.parent.postMessage({ type: "facility-navigation", url: window.location.href }, "*");
  }, [facilityFrame, location.url]);
  useLayoutEffect(() => syncThemeForPath(path), [path]);
  const briefMatch = path.match(/^\/market-brief\/(\d{4}-\d{2}-\d{2})\/(kospi|kosdaq|samsung|hynix|hyundai|sksquare|semco|\d{6})\/?$/i);
  const briefLatestMatch = path.match(/^\/market-brief\/latest\/(kospi|kosdaq|samsung|hynix|hyundai|sksquare|semco)\/?$/i);
  const stockMatch = path.match(/^\/stock\/([A-Za-z0-9.-]{1,16})\/?$/);
  const stockReportMatch = path.match(/^\/stock\/([A-Za-z0-9.-]{1,16})\/report\/?$/);
  const stockLandingMatch = path.match(/^\/stock\/(\d{6})\/(investor|outlook|news)\/?$/);
  const etfCompareMatch = path.match(/^\/etf\/compare\/([A-Za-z0-9.-]+)\/([A-Za-z0-9.-]+)\/?$/);
  useActivityTracking(path);

  useEffect(() => {
    if (keepServerMetadata()) return;
    let canonicalPath = path === "/type2" ? "/hub" : path.replace(/\/$/, "") || "/";
    const noindex = canonicalPath === "/desk2" || canonicalPath === "/support-success"
      || canonicalPath === "/admin" || canonicalPath.startsWith("/admin/") || canonicalPath.startsWith("/market-brief/latest/");
    document.querySelector<HTMLMetaElement>('meta[name="robots"]')?.setAttribute("content",
      noindex ? "noindex,follow" : "index,follow,max-image-preview:large,max-snippet:-1,max-video-preview:-1");
    document.getElementById("route-structured-data")?.remove();
    const params = new URLSearchParams(window.location.search);
    if (canonicalPath === '/walk' || canonicalPath.startsWith('/walk/')) { updateWalkShare(params); return; }
    if (canonicalPath === "/etf") canonicalPath = params.get("region") === "US" ? "/etf/us" : "/etf/kr";
    const code = params.get("code")?.replace(/[^A-Za-z0-9.-]/g, "").slice(0, 16) || "";
    const keepsStockCode = code && ["/desk", "/global", "/discussion-explorer"].includes(canonicalPath);
    const canonicalName = params.get("name")?.replace(/[<>\r\n]/g, "").trim().slice(0, 80) || "";
    if (canonicalPath === "/desk" && /^\d{6}$/.test(code)) canonicalPath = `/stock/${code}`;
    const market = publicMarket(window.location.search);
    if (canonicalPath === "/global" && /^[A-Za-z][A-Za-z0-9.-]{0,15}$/.test(code)) canonicalPath = `/stock/${code.toUpperCase().replace(".", "-")}`;
    if (stockMatch) canonicalPath = `/stock/${stockMatch[1].toUpperCase()}`;
    if (stockReportMatch) canonicalPath = `/stock/${stockReportMatch[1].toUpperCase()}/report`;
    const shareQuery = keepsStockCode && canonicalPath === "/discussion-explorer"
      ? `?code=${encodeURIComponent(code)}${canonicalName ? `&name=${encodeURIComponent(canonicalName)}` : ""}` : "";
    const canonicalQuery = ["/today", "/share-market"].includes(canonicalPath) && market !== "kospi" ? `?market=${market}` : "";
    const canonicalUrl = `https://kospimap.com${canonicalPath}${canonicalQuery}`;
    document.querySelector<HTMLLinkElement>('link[rel="canonical"]')?.setAttribute("href", canonicalUrl);
    document.querySelector<HTMLMetaElement>('meta[property="og:url"]')?.setAttribute("content", canonicalUrl + shareQuery);

    // /stock/<code>, /stock/<code>/outlook|news and /investor/<code> already arrive
    // with per-URL title/description rendered by services/seo.py, using the company
    // name this effect does not have. Falling back to the generic /desk copy here is
    // what left every one of those ~3,000 pages advertising the same title and
    // description to a crawler that renders JavaScript. The page components refine
    // the title themselves once the name has loaded.
    if (/^\/(stock|investor)\//.test(canonicalPath)) return;

    const social = SOCIAL_CARDS[canonicalPath.replace(/\/$/, "") || "/"];
    const seo = briefMatch ? PUBLIC_PAGE_SEO["/market-brief"]
      : canonicalPath === "/today" ? todayMetadata(market)
      : GROWTH_SEO[canonicalPath] ?? GUIDE_SEO[canonicalPath] ?? social ?? PUBLIC_PAGE_SEO[canonicalPath];
    if (!seo) return;
    const name = canonicalName || code;
    const briefRaw = briefMatch ? briefMatch[2].toUpperCase() : "";
    const nameMap: Record<string, string> = {
      "SAMSUNG": "삼성전자", "005930": "삼성전자",
      "HYNIX": "SK하이닉스", "000660": "SK하이닉스",
      "HYUNDAI": "현대차", "005380": "현대차",
      "SKSQUARE": "SK스퀘어", "402340": "SK스퀘어",
      "SEMCO": "삼성전기", "009150": "삼성전기",
    };
    const displayMarketName = nameMap[briefRaw] || briefRaw;
    const briefTitle = briefMatch
      ? `${briefMatch[1]} ${displayMarketName} 오늘 브리핑 | K-Stock Hub`
      : "";
    const title = briefTitle || (keepsStockCode && name ? `${name} 주가·차트·종목정보 | K-Stock Hub` : seo.title);
    const description = briefMatch
      ? `${briefMatch[1]} ${displayMarketName} 종가, 외국인·기관 수급, 거래대금과 핵심 이슈 및 확인할 사항을 분석한 오늘 브리핑입니다.`
      : keepsStockCode && name ? `${name}(${code}) 현재가, 등락률, 차트와 최신 종목 정보를 확인하세요.` : seo.description;
    document.title = title;
    document.querySelector<HTMLMetaElement>('meta[name="description"]')?.setAttribute("content", description);
    document.querySelector<HTMLMetaElement>('meta[property="og:title"]')?.setAttribute("content", title);
    document.querySelector<HTMLMetaElement>('meta[property="og:description"]')?.setAttribute("content", description);
    document.querySelector<HTMLMetaElement>('meta[property="og:type"]')?.setAttribute("content", briefMatch || (GUIDE_SEO[canonicalPath] && canonicalPath !== "/guides") ? "article" : "website");
    document.querySelector<HTMLMetaElement>('meta[name="twitter:title"]')?.setAttribute("content", title);
    document.querySelector<HTMLMetaElement>('meta[name="twitter:description"]')?.setAttribute("content", description);
    const imageRoot = social?.cdnRoot && !import.meta.env.DEV
      ? (import.meta.env.VITE_STATIC_CDN || social.cdnRoot).replace(/\/$/, "")
      : "https://kospimap.com";
    const image = GROWTH_SEO[canonicalPath] ? `https://kospimap.com/market-card/${market}.png` : briefMatch
      ? `https://kospimap.com/market-brief/og/${briefMatch[1]}/${briefMatch[2].toLowerCase()}.png`
      : social ? new URL(imageRoot + social.image, "https://kospimap.com").href : "https://kospimap.com/img/kospi-map-preview.png";
    document.querySelector<HTMLMetaElement>('meta[property="og:image"]')?.setAttribute("content", image);
    document.querySelector<HTMLMetaElement>('meta[property="og:image:secure_url"]')?.setAttribute("content", image);
    document.querySelector<HTMLMetaElement>('meta[property="og:image:type"]')?.setAttribute("content", /\.jpe?g$/i.test(image) ? "image/jpeg" : "image/png");
    document.querySelector<HTMLMetaElement>('meta[name="twitter:image"]')?.setAttribute("content", image);
    document.querySelector<HTMLMetaElement>('meta[property="og:image:width"]')?.setAttribute("content", String(social?.width ?? 1200));
    document.querySelector<HTMLMetaElement>('meta[property="og:image:height"]')?.setAttribute("content", String(social?.height ?? 630));
    const imageAlt = briefMatch
      ? `${briefMatch[1]} ${displayMarketName} 오늘 브리핑 핵심 지표`
      : social?.alt ?? "K-Stock Hub 시장 데이터";
    document.querySelector<HTMLMetaElement>('meta[property="og:image:alt"]')?.setAttribute("content", imageAlt);
    document.querySelector<HTMLMetaElement>('meta[name="twitter:image:alt"]')?.setAttribute("content", imageAlt);
  }, [path, window.location.search]);

  let page;
  const hotIssueEdition = HOT_ISSUE_EDITION.exec(path);
  const moversEdition = MOVERS_EDITION.exec(path);
  const usMoversEdition = US_MOVERS_EDITION.exec(path);
  const portfolioMatch = path.match(/^\/investors\/([a-z]+)\/?$/);
  const investorMatch = path.match(/^\/investor\/([^/]+)\/?$/);
  const indexMatch = path.match(/^\/index\/(kospi|kosdaq)\/?$/i);
  const marketAsset = MARKET_ASSETS.find(asset => path.replace(/\/$/, "") === `/prices/${asset.key}`);
  const retiredTarget = RETIRED_SERVICES[path.replace(/\/$/, "")];
  const guideRoute = path.replace(/\/$/, "");
  if (facilityFrame && ["/walk", "/drive", "/drone-explore", "/realestate-map"].includes(guideRoute)) {
    page = <div style={{ padding: "12vh 8vw", color: "#b6f8ff", background: "#07141f", minHeight: "70vh" }}><h1>3D 화면은 새 탭에서 이용해 주세요</h1><p>컴퓨터 화면과 3D 장면이 함께 실행되지 않도록 새 탭으로 엽니다.</p><a href={window.location.href.replace(/([?&])inframe=1&?/, "$1")} target="_blank" rel="noopener noreferrer">새 탭에서 열기 ↗</a></div>;
  } else if (GROWTH_SEO[guideRoute]) {
    page = <MarketPulsePage key={guideRoute} sharing={guideRoute === "/share-market"} />;
  } else if (GUIDE_SEO[guideRoute]) {
    page = <GuidesPage key={guideRoute} path={guideRoute} />;
  } else if (retiredTarget) {
    page = <RetiredRedirect to={retiredTarget} />;
  } else if (serviceForPath(path)) {
    page = <ServiceWorkspacePage key={path} path={path} />;
  } else if (marketAsset) {
    page = <AssetPricePage key={marketAsset.key} asset={marketAsset} />;
  } else if (portfolioMatch) {
    page = <InvestorPortfolioPage investorId={portfolioMatch[1]} />;
  } else if (/^\/community\/(kr|global|property)$/.test(path)) {
    page = <CommunityPage key={path} board={path.split("/")[2] as "kr" | "global" | "property"} />;
  } else if (path === "/investors") {
    page = <InvestorsPage />;
  } else if (path === "/space") {
    page = <SpaceGalleryPage />;
  } else if (path === "/wreckfang" || path === "/wreckfang/") {
    page = <WreckfangPage />;
  } else if (path === "/investment-videos") {
    page = <InvestmentVideosPage />;
  } else if (investorMatch) {
    page = <InvestorTrendPage code={investorMatch[1]} />;
  } else if (stockLandingMatch?.[2] === "investor") {
    page = <InvestorTrendPage code={stockLandingMatch[1]} />;
  } else if (stockLandingMatch?.[2] === "outlook" || stockLandingMatch?.[2] === "news") {
    page = <SearchLandingPage kind={stockLandingMatch[2]} code={stockLandingMatch[1]} />;
  } else if (path === "/sector/semiconductor") {
    page = <SearchLandingPage kind="sector" slug="semiconductor" />;
  } else if (path === "/ranking/trading-value") {
    page = <SearchLandingPage kind="trading" />;
  } else if (path === "/market/kospi/foreign-buying") {
    page = <SearchLandingPage kind="investor-ranking" />;
  } else if (path === "/ranking/us-etf") {
    page = <SearchLandingPage kind="us-etf" />;
  } else if (path === "/ranking/sp500-market-cap") {
    page = <SearchLandingPage kind="sp500" />;
  } else if (etfCompareMatch) {
    page = <SearchLandingPage kind="etf-compare" codes={[etfCompareMatch[1], etfCompareMatch[2]]} />;
  } else if (indexMatch) {
    page = <IndexChartPage symbol={indexMatch[1].toUpperCase() as "KOSPI" | "KOSDAQ"} />;
  } else if (path === "/dashboard") {
    page = <DashboardRedirect />;
  } else if (path === "/desk") {
    page = <Desk2Page />;
  } else if (path === "/support" || path === "/support/") {
    page = <SupportPage />;
  } else if (path === "/support-success" || path === "/support-success/") {
    page = <SupportSuccessPage />;
  } else if (path === "/desk2") {
    page = <MarketDeskPage />;
  } else if (stockReportMatch) {
    const detailCode = stockReportMatch[1].toUpperCase();
    const isEtf = isServerEtf(detailCode) || new URLSearchParams(window.location.search).get("asset")?.toUpperCase() === "ETF";
    page = <StockReportPage key={`${detailCode}-${isEtf}`} code={detailCode} isEtf={isEtf} />;
  } else if (stockMatch) {
    const detailCode = stockMatch[1].toUpperCase();
    const isEtf = isServerEtf(detailCode) || new URLSearchParams(window.location.search).get("asset")?.toUpperCase() === "ETF";
    page = <BroadsheetStockPage key={`${detailCode}-${isEtf}`} code={detailCode} isEtf={isEtf} />;
  } else if (isPulseBoardPath(path)) {
    // Keep the original deep dive available alongside the new board.
    if (path !== "/pulse-board") window.history.replaceState(window.history.state, "", "/pulse-board" + window.location.search + window.location.hash);
    page = new URLSearchParams(window.location.search).get("world") === "deep" ? <PulseBoardPage variant="deep" /> : <SkyBoard />;
  } else if (path === "/pulse-board-ship") {
    page = <PulseBoardPage variant="sea" />;
  } else if (path === "/christmas" || path === "/christmas/") {
    page = <ChristmasVillage />;
  } else if (path === "/wave-zone" || path === "/wave-zone/") {
    page = <WaveZone />;
  } else if (path === "/wave-zone/rail" || path === "/wave-zone/rail/") {
    page = <WaveZone autoRail />;
  } else if (path === "/exchange" || path === "/exchange/") {
    page = <ExchangePage />;
  } else if (path === "/stocks") {
    page = <BroadsheetStocksPage />;
  } else if (path === "/stocks/catalog" || path.startsWith("/stocks/catalog/")) {
    page = <StockCatalogPage />;
  } else if (path === "/kospi" || path === "/kosdaq" || path === "/nasdaq" || path === "/nasdaq100" || path === "/dow" || path === "/sp500") {
    page = <IndexLandingPage key={path} index={path.slice(1) as IndexLandingKey} />;
  } else if (path === "/world-markets") {
    page = <WorldMarketsPage />;
  } else if (path === "/hot-issues" || path === "/hot-issues/" || hotIssueEdition) {
    page = <HotIssuesPage key={path} archiveDay={hotIssueEdition?.[1]} archiveTime={hotIssueEdition?.[2]} />;
  } else if (/^\/themes(?:\/[a-z-]{1,40})?\/?$/.test(path)) {
    page = <ThemesPage key={path} slug={path.split("/")[2] || undefined} />;
  } else if (path === "/movers/us" || path === "/movers/us/" || usMoversEdition) {
    page = <MoversPage key={path} market="us" archiveDay={usMoversEdition?.[1]} archiveTime={usMoversEdition?.[2]} />;
  } else if (path === "/movers" || path === "/movers/" || moversEdition) {
    page = <MoversPage key={path} archiveDay={moversEdition?.[1]} archiveTime={moversEdition?.[2]} />;
  } else if (path === "/kospi-100") {
    page = <NeoTop100Page market="kospi" />;
  } else if (path === "/kosdaq-100") {
    page = <NeoTop100Page market="kosdaq" />;
  } else if (path === "/nasdaq-100") {
    page = <NeoTop100Page market="nasdaq" />;
  } else if (path === "/map" || mapHome) {
    page = <KospiMapPage />;
  } else if (path === "/kosdaq-map") {
    page = <KosdaqMapPage />;
  } else if (path === "/sp500-map") {
    page = <Sp500MapPage />;
  } else if (path === "/nasdaq100-map") {
    page = <Nasdaq100MapPage />;
  } else if (path === "/nasdaq-map") {
    page = <NasdaqMapPage />;
  } else if (path === "/dow-map") {
    page = <DowMapPage />;
  } else if (path === "/my-heatmap") {
    page = <MyHeatmapPage />;
  } else if (path === "/realestate-map") {
    page = <RealEstateMapPage />;
  } else if (path === "/drone-explore" || path === "/drone-explore/") {
    page = <DroneExplorePage />;
  } else if (path === "/drive") {
    page = <DriveGamePage />;
  } else if (path === "/walk") {
    page = <WalkPage />;
  } else if (/^\/global\/treasuries\/(2|5|10)\/?$/.test(path)) {
    page = <TreasuryDetailPage tenor={path.split("/")[3] as "2" | "5" | "10"} />;
  } else if (path === "/global") {
    page = <BroadsheetWorldPage />;
  } else if (path === "/battle") {
    page = <TugOfWarPage />;
  } else if (path === "/fight") {
    page = <BroadsheetCapFightPage />;
  } else if (path === "/global-top100") {
    page = <BroadsheetGlobalCapPage />;
  } else if (path === "/etf" || path === "/etf/kr" || path === "/etf/us") {
    const region = path === "/etf/us" || path === "/etf" && new URLSearchParams(window.location.search).get("region") === "US" ? "US" : "KR";
    page = <EtfMarketPage key={region} region={region} />;
  } else if (path === "/news") {
    page = <BroadsheetNewsPage />;
  } else if (path === "/market-brief") {
    page = <NeoMarketBriefPage />;
  } else if (briefLatestMatch) {
    // "Latest" for a subject — the date picker's first option. Was unrouted, so it
    // fell through to the desk.
    page = <NeoMarketBriefPage key={`latest-${briefLatestMatch[1]}`} initialMarket={briefLatestMatch[1]} />;
  } else if (briefMatch) {
    const raw = briefMatch[2].toUpperCase();
    const codeMap: Record<string, string> = {
      "005930": "SAMSUNG", "SAMSUNG": "SAMSUNG",
      "000660": "HYNIX", "HYNIX": "HYNIX",
      "005380": "HYUNDAI", "HYUNDAI": "HYUNDAI",
      "402340": "SKSQUARE", "SKSQUARE": "SKSQUARE",
      "009150": "SEMCO", "SEMCO": "SEMCO",
      "KOSPI": "KOSPI", "KOSDAQ": "KOSDAQ",
    };
    const normalized = codeMap[raw] || raw;
    page = <NeoMarketBriefPage key={`${briefMatch[1]}-${normalized}`} initialDate={briefMatch[1]} initialMarket={normalized} />;
  } else if (path === "/ai-prediction") {
    page = <BroadsheetForecastPage />;
  } else if (path === "/ai-prediction/grading") {
    page = <BroadsheetGradingPage />;
  } else if (path === "/dram-price") {
    page = <DramPriceHistoryPage />;
  } else if (path === "/discussion-explorer") {
    page = <DiscussionExplorerPage />;
  } else if (path === "/market-bubbles") {
    page = <MarketBubblePage />;
  } else if (path === "/market-bubbles2") {
    page = <MarketBubbleType2 />;
  } else if (path === "/kospi-orbit") {
    page = <KospiOrbitPage key="kospi-orbit" />;
  } else if (path === "/kosdaq-orbit") {
    page = <KospiOrbitPage key="kosdaq-orbit" market="kosdaq" />;
  } else if (path === "/nasdaq100-orbit" || path === "/sp500-orbit") {
    page = <KospiOrbitPage key="nasdaq100-orbit" market="nasdaq100" />;
  } else if (path === "/admin") {
    page = <AdminLoginPage />;
  } else if (path === "/admin/dashboard") {
    page = <AdminDashboardPage />;
  } else if (path === "/admin/system-atlas") {
    page = <AdminSystemAtlasPage />;
  } else if (path === "/admin/monitor") {
    page = <MonitorPage />;
  } else if (path === "/admin/db") {
    page = <AdminDbPage />;
  } else if (path === "/admin/growth") {
    page = <AdminGrowthPage />;
  } else if (path === "/admin/support-log") {
    page = <AdminSupportLogPage />;
  } else if (path === "/admin/live") {
    page = <AdminLivePage />;
  } else {
    // "/" is the entrance; "/hub" and legacy "/type2" land here too. Unknown
    // paths keep the market desk fallback rather than masquerading as the home page.
    page = path === "/" && design === "neo" ? <NeoHome /> : path === "/" || path === "/hub" || path === "/type2" ? <HubType2 /> : <Desk2Page />;
  }

  // Keep the floating recent-stocks rail on browsing/ranking workspaces only.
  // A stock detail page records the visit for use elsewhere, but must not render
  // the desk's rail itself (regardless of viewport size or navigation history).
  const christmas = path === "/christmas" || path === "/christmas/";
  useLayoutEffect(() => { if (christmas) setDeskBgmOn(false, false); }, [christmas]);
  const keepBgm = !christmas && !["/", "/hub", "/type2", "/drive", "/walk", "/exchange", "/exchange/"].includes(path) && !path.startsWith("/admin");
  useEffect(() => keepBgm ? attachDeskBgm() : undefined, [keepBgm]);
  const showRecentDock = RECENT_DOCK_PATHS.has(path);
  // The desk's music carries on into these full-screen pages (see DeskBgmFloat).
  const showBgmFloat = BGM_FLOAT_PATHS.has(path);

  // The fallback stays silent for its first 2.5s (see LoadingState): a cached route
  // chunk resolves in milliseconds, and the old fallback made every navigation flash a
  // loading line before the page it was standing in for even had a chance to render.
  return (
    <>
      {/* Keep the explorer's warp alive while its keyed 3D destination rebuilds. */}
      <NeoShell path={mapHome ? "/map" : path}><Suspense key={path==='/drone-explore'||path==='/drone-explore/'?'/drone-explore':path === '/map' || mapHome ? location.entry : location.url} fallback={<LoadingState />}>{path === "/admin" || path.startsWith("/admin/") ? <AdminWorkspace path={path}>{page}</AdminWorkspace> : page}<ReadingRestoration key={location.entry} {...location} url={restorationUrl} /></Suspense></NeoShell>
      {(showRecentDock || isBrowsingPage(path) || stockMatch || stockReportMatch || path === "/stocks") && <ReadingTools route={location.url} />}
      <VoltarisIngressLink path={path} />
      <HeaderVisitorBadge path={path} />
      <HeaderBookmark path={path} />
      {showBgmFloat && (
        <Suspense fallback={null}>
          <DeskBgmFloat />
        </Suspense>
      )}
      {showRecentDock && (
        <Suspense fallback={null}>
          <RecentStocksDock />
        </Suspense>
      )}
    </>
  );
}
