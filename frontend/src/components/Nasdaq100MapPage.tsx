import { api } from "../api/client";
import StockListIcon from "./StockListIcon";
import BattleIcon from "./BattleIcon";
import DiscussionIcon from "./DiscussionIcon";
import EtfIcon from "./EtfIcon";
import MarketBubbleIcon from "./MarketBubbleIcon";
import { MarketOrbitIcon } from "./MarketOrbitNavLink";
import GlobalNewsIcon from "./GlobalNewsIcon";
import GlobeRankIcon from "./GlobeRankIcon";
import MarketIcon from "./MarketIcon";
import MarketMapPage from "./MarketMapPage";
import PredictIcon from "./PredictIcon";
import RankIcon from "./RankIcon";

export default function Nasdaq100MapPage() {
  return (
    <MarketMapPage
      section={{ ko: "나스닥 100 지도", en: "NASDAQ 100 Map", taglineKo: "나스닥100 구성 종목 — 면적은 지수 비중, 색은 등락", taglineEn: "The NASDAQ-100 — area is index weight, colour is the move" }}
      pageTitle="NASDAQ100 MAP"
      loadingLabel="나스닥100 종목 데이터를 불러오는 중..."
      subtitlePrefix="나스닥100 지수 구성 100개"
      filePrefix="nasdaq100"
      fetchMap={api.nasdaq100Map}
      tier1Limit={20}
      tier2Limit={50}
      fullLimit={103}
      market="us"
      marcapLabel="지수 내 비중"
      enhancedSectorView
      navLinks={[
        { to: "/stocks", label: "종목정보", icon: <StockListIcon />, className: "kospi-map-nav-link--stocks" },
        { to: "/map", label: "KOSPI", icon: <MarketIcon /> },
        { to: "/kosdaq-map", label: "KOSDAQ", icon: <MarketIcon />, className: "kospi-map-nav-link--kosdaq" },
        { to: "/sp500-map", label: "S&P500", icon: <MarketIcon />, className: "kospi-map-nav-link--sp500" },
        { to: "/etf", label: "ETF", icon: <EtfIcon />, className: "kospi-map-nav-link--etf" },
        { to: "/market-brief", label: "오늘 브리핑", className: "kospi-map-nav-link--brief" },
        { to: "/discussion-explorer?code=005930&name=삼성전자&market=KR&asset=STOCK", label: "종목토론", icon: <DiscussionIcon />, className: "kospi-map-nav-link--discussion" },
        { to: "/kospi-orbit", label: "증시궤도", icon: <MarketOrbitIcon />, className: "kospi-map-nav-link--orbit" },
        { to: "/market-bubbles", label: "증시 물방울", icon: <MarketBubbleIcon />, className: "kospi-map-nav-link--bubbles" },
        { to: "/kospi-100", label: "TOP100", icon: <RankIcon />, className: "kospi-map-nav-link--top100" },
        { to: "/ai-prediction", label: "AI예측", icon: <PredictIcon />, className: "kospi-map-nav-link--predict" },
        {
          to: "/global-top100",
          label: "글로벌시총",
          icon: <GlobeRankIcon />,
          className: "kospi-map-nav-link--globaltop100",
        },
        { to: "/fight", label: "시총대결", icon: <BattleIcon />, className: "kospi-map-nav-link--battle" },
        { to: "/news", label: "NEWS", icon: <GlobalNewsIcon />, className: "kospi-map-nav-link--news" },
      ]}
    />
  );
}
