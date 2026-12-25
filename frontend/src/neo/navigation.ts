import { SERVICES } from "../markets/catalog";
import { GUIDE_SEO } from "../guides/catalog";
const BASE_NEO_GROUPS = [
  { id: "maps", ko: "시장 지도", en: "Market maps", icon: "map", links: [
    ["/map", "코스피 맵", "KOSPI map"], ["/kosdaq-map", "코스닥 맵", "KOSDAQ map"], ["/sp500-map", "S&P 500 맵", "S&P 500 map"], ["/nasdaq-map", "나스닥 맵", "NASDAQ map"], ["/nasdaq100-map", "나스닥 100 맵", "NASDAQ 100 map"], ["/dow-map", "다우 30 맵", "Dow 30 map"], ["/my-heatmap", "나만의 히트맵", "My heatmap"], ["/realestate-map", "부동산 실거래", "Real estate"],
  ] },
  { id: "markets", ko: "마켓 워크스페이스", en: "Markets", icon: "chart", links: [
    ["/", "관제 홈", "Command home"], ["/desk", "국내 증시", "Korea desk"], ["/global", "미국 증시", "US desk"], ["/world-markets", "전세계 증시", "World markets"], ["/themes", "테마주 급등 이유", "Why themes surged"], ["/pulse-board", "증시 전광판", "Pulse board"], ["/exchange", "증권 거래소", "Stock exchange"], ["/wave-zone", "Wave Zone", "Wave Zone"], ["/wave-zone/rail", "스카이 레일", "Sky Rail"], ["/hot-issues", "오늘의 핫이슈", "Today's hot issues"], ["/movers", "급등·급락 이유", "Why stocks moved"], ["/stocks", "종목 탐색", "Stock explorer"], ["/kospi", "코스피 지수", "KOSPI index"], ["/kosdaq", "코스닥 지수", "KOSDAQ index"], ["/dow", "다우 지수", "Dow Jones index"], ["/sp500", "S&P 500 지수", "S&P 500 index"], ["/nasdaq", "나스닥 지수", "NASDAQ index"], ["/nasdaq100", "나스닥 100 지수", "NASDAQ 100 index"],
  ] },
  { id: "etfs", ko: "ETF 마켓", en: "ETF markets", icon: "layers", links: [
    ["/etf/kr", "국내 ETF", "Korea ETFs"], ["/etf/us", "해외 ETF", "Overseas ETFs"],
  ] },
  { id: "intelligence", ko: "인텔리전스", en: "Intelligence", icon: "spark", links: [
    ["/market-brief", "오늘 브리핑", "Daily briefing"], ["/news", "마켓 뉴스", "Market news"], ["/ai-prediction", "AI 예측", "AI forecast"], ["/ai-prediction/grading", "예측 채점표", "Forecast results"], ["/investors", "거물 포트폴리오", "Investor portfolios"], ["/investment-videos", "투자 영상", "Video briefing"], ["/dram-price", "D램 가격", "DRAM prices"],
    ["/guides", "주식 시장 읽는 법", "Market reading guides"],
    ["/today", "오늘 증시 한눈에", "Market snapshot"], ["/share-market", "시장 카드·퍼가기", "Share market"],
  ] },
  { id: "rankings", ko: "순위 · 비교", en: "Rankings", icon: "layers", links: [
    ["/kospi-100", "코스피 TOP 100", "KOSPI TOP 100"], ["/kosdaq-100", "코스닥 TOP 100", "KOSDAQ TOP 100"], ["/nasdaq-100", "나스닥 TOP 100", "NASDAQ TOP 100"], ["/global-top100", "글로벌 시가총액", "Global market caps"], ["/fight", "시가총액 대결", "Market-cap battle"], ["/battle", "시장 줄다리기", "Market tug of war"], ["/index/kospi", "코스피 지수", "KOSPI chart"], ["/index/kosdaq", "코스닥 지수", "KOSDAQ chart"],
  ] },
  { id: "assets", ko: "환율 · 가상자산 · 원자재", en: "FX · crypto · commodities", icon: "chart", links: [
    ["/prices/usd-krw", "원/달러 환율", "USD/KRW"], ["/prices/bitcoin", "비트코인", "Bitcoin"], ["/prices/ethereum", "이더리움", "Ethereum"], ["/prices/xrp", "리플 XRP", "XRP"], ["/prices/wti", "WTI 유가 선물", "WTI futures"], ["/prices/gold", "금 선물", "Gold futures"], ["/prices/silver", "은 선물", "Silver futures"],
  ] },
  { id: "explore", ko: "탐험 · 커뮤니티", en: "Explore", icon: "orbit", links: [
    ["/community/kr", "국내 증시 커뮤니티", "Korea community"], ["/community/global", "해외 증시 커뮤니티", "Global community"], ["/community/property", "부동산 커뮤니티", "Property community"],
    ["/discussion-explorer?code=005930&name=삼성전자&market=KR&asset=STOCK", "종목 토론", "Discussions"], ["/kospi-orbit", "코스피 궤도", "KOSPI orbit"], ["/kosdaq-orbit", "코스닥 궤도", "KOSDAQ orbit"], ["/nasdaq100-orbit", "나스닥 궤도", "NASDAQ orbit"], ["/drone-explore", "드론 탐험", "Drone explorer"], ["/space", "우주 힐링 갤러리", "Space gallery"], ["/market-bubbles", "증시 버블", "Market bubbles"], ["/hub", "태양계 입구", "Solar entrance"], ["/support", "커피 한 잔 후원", "Support KOSPIMAP"], ["/desk2", "클래식 데스크", "Classic desk"],
    ["/wreckfang", "레크팽 레이싱 게임", "WRECKFANG"],
  ] },
 ] as const;
/** Menu destinations we want people to visit most: rendered in glowing gold. */
export const NEO_FEATURED = new Set(["/", "/desk", "/themes", "/hot-issues", "/map", "/sp500-map", "/my-heatmap", "/ai-prediction", "/wave-zone/rail", "/wreckfang"]);
/** Menu labels that carry the rainbow-star emblem. */
export const NEO_EMBLEM = new Set(["/", "/desk", "/hot-issues", "/map", "/sp500-map", "/my-heatmap", "/ai-prediction"]);
/** Menu labels that carry the "N" (new) badge. */
export const NEO_NEW = new Set(["/pulse-board", "/my-heatmap", "/wave-zone/rail", "/wreckfang"]);
const RESEARCH_SECTION: Record<string,string> = {};
export const NEO_GROUPS = BASE_NEO_GROUPS.map(group => ({...group, links:[...group.links, ...SERVICES.filter(s => (RESEARCH_SECTION[s.path] ?? "intelligence") === group.id).map(s => [s.path,s.name,s.name] as const)]}));
/** Pages kept reachable by address but no longer listed in the menu; titles and admin statistics still name them. */
const UNLISTED: Record<string, readonly [string, string]> = { "/christmas": ["크리스마스 산타마을", "Christmas Village"] };
/** The menu's own name for a page. Admin statistics use it too, so a page added to the menu is named there at once. */
export function menuLabel(path: string, lang: "ko" | "en"): string | undefined {
  return NEO_GROUPS.flatMap(group => [...group.links]).find(link => link[0].split("?")[0] === path)?.[lang === "ko" ? 1 : 2] ?? UNLISTED[path]?.[lang === "ko" ? 0 : 1];
}
export function routeLabel(path: string, lang: "ko" | "en") {
  if (GUIDE_SEO[path]) return lang === "ko" ? GUIDE_SEO[path].title.replace(/ \| K-Stock Hub$/, "") : "Market reading guides";
  const link = menuLabel(path, lang);
  if (link) return link;
  if (path.startsWith("/movers/")) return lang === "ko" ? "급등·급락 이유" : "Why stocks moved";
  if (path.startsWith("/themes/")) return lang === "ko" ? "테마주 급등 이유" : "Why themes surged";
  if (path.startsWith("/stock/")) return lang === "ko" ? "종목 분석" : "Stock intelligence";
  if (path.startsWith("/investor")) return lang === "ko" ? "투자자 분석" : "Investor intelligence";
  if (path.startsWith("/market-brief/")) return lang === "ko" ? "마켓 브리핑" : "Market briefing";
  if (path.startsWith("/admin")) return lang === "ko" ? "관리 워크스페이스" : "Administration";
  return lang === "ko" ? "마켓 인텔리전스" : "Market intelligence";
}
export function neoRouteFamily(path: string) {
  if (/^\/(drone-explore|drive|exchange|wave-zone|christmas|hub|type2|market-bubbles2?|.*-orbit)(\/|$)/.test(path)) return "immersive";
  if (/map$/.test(path)) return "map";
  if (/^\/stock\//.test(path)) return "stock";
  if (/^\/(news|market-brief|investment-videos|investors)(\/|$)/.test(path)) return "editorial";
  return "workspace";
}

export function neoHeaderCurrentTone(path: string, search = ""): "gold" | "violet" {
  const intelligence = NEO_GROUPS.find(group => group.id === "intelligence")!;
  const inIntelligence = intelligence.links.some(([to]) => path === to || path.startsWith(`${to}/`)) || path.startsWith("/investor/");
  const inEtf = path === "/etf" || path.startsWith("/etf/") || (path.startsWith("/stock/") && new URLSearchParams(search).get("asset")?.toUpperCase() === "ETF");
  return neoRouteFamily(path) === "map" || inEtf || inIntelligence ? "violet" : "gold";
}
