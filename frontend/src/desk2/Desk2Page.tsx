import AdZone from "../neo/AdZone";
import { useCallback, useEffect, useMemo, useState } from "react";
import { api } from "../api/client";
import { useLanguage } from "../i18n/LanguageContext";
import { reportStockView } from "../useActivityTracking";
import { useDocumentTitle } from "../useDocumentTitle";
import Breadth from "../neo/Breadth";
import { useMarketSnapshot } from "../useMarketSnapshot";
import { recordRecent } from "../watchlist";
import MarketOverview from "./discover/MarketOverview";
import { InvestorShowcase, VideoShowcase } from "./discover/DiscoverySections";
import PremarketForecast from "./forecast/PremarketForecast";
import Colophon from "./Colophon";
import CommandBar, { DeskSection } from "./CommandBar";
import CommodityDesk from "./CommodityDesk";
import Finder from "./Finder";
import FlowDesk from "./FlowDesk";
import GlobalDesk from "./GlobalDesk";
import Masthead from "./Masthead";
import MobileDock from "./MobileDock";
import RankingDesk from "./RankingDesk";
import { Radar, Talk } from "./RoomDesk";
import SpotlightDesk from "./SpotlightDesk";
import Tape from "./Tape";
import { SectionHead } from "./parts";
import { useL } from "./lib";
import { jumpTo, useBroadsheet, useFinderHotkey, useScrollSpy } from "./shell";

/* /desk — the market desk, reset as a live broadsheet. (The widget desk it
 * replaced lives on at /desk2.)
 *
 * Every panel the classic desk renders has a place here, fed by the same hooks
 * and endpoints (see the report for the one-to-one map). What changed is the
 * page itself: a masthead with a live dateline and session rail instead of a
 * header strip, a front page written from the numbers instead of a row of
 * widgets, numbered sections with a sticky index instead of a side rail, one
 * finder instead of a search box plus a palette, and a newspaper's type —
 * display serif for headings, text serif for prose, a Latin serif for the big
 * figures and a condensed face for the tables (see the tokens in desk2.css).
 *
 * It opens in the light 주간판 unless the visitor has chosen a theme.
 *
 * Its own stylesheet is scoped under `.d2` and a class on <html>, so nothing
 * here can leak into the classic desk or any other page. */

const SECTIONS: DeskSection[] = [
  { id: "d2-breadth", no: "01", ko: "시장 확산도", en: "Breadth" },
  { id: "d2-front", no: "02", ko: "지수·환율", en: "Indices & FX" },
  { id: "d2-flow", no: "03", ko: "수급", en: "Flows" },
  { id: "d2-rank", no: "04", ko: "순위", en: "Rankings" },
  { id: "d2-spot", no: "05", ko: "주목", en: "Spotlight" },
  { id: "d2-room", no: "06", ko: "토론", en: "Talk" },
  { id: "d2-global", no: "07", ko: "해외", en: "Global" },
  { id: "d2-cmdty", no: "08", ko: "원자재", en: "Commodities" },
  { id: "d2-investors", no: "09", ko: "거물 포트폴리오", en: "Investors" },
  { id: "d2-videos", no: "10", ko: "국내 투자 영상", en: "KR videos" },
];

export default function Desk2Page() {
  const L = useL();
  const { lang } = useLanguage();
  useBroadsheet();
  useDocumentTitle("마켓 데스크 · K-Stock Hub");

  const [finderOpen, setFinderOpen] = useState(false);
  const [active, setActive] = useState(SECTIONS[0].id);
  const code = useMemo(() => {
    const raw = new URLSearchParams(window.location.search).get("code") ?? "";
    return /^\d[0-9A-Z]{5}$/i.test(raw) ? raw.toUpperCase() : "005930";
  }, []);

  /* A ?code= arrival counts as a visit to that stock, as it did on the classic
     desk; the default Samsung does not, or every desk view would inflate it. */
  useEffect(() => {
    const explicit = new URLSearchParams(window.location.search).get("code");
    if (!explicit) return;
    let cancelled = false;
    api
      .summary(code)
      .then((s) => {
        if (cancelled) return;
        reportStockView(s.code, s.name);
        recordRecent({ code: s.code, name: s.name, market: "KOSPI" });
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [code]);

  useFinderHotkey(setFinderOpen);

  useScrollSpy(SECTIONS.map((sec) => sec.id), setActive);

  const jump = useCallback((id: string) => {
    jumpTo(id);
    setActive(id);
  }, []);

  const snapshot = useMarketSnapshot();
  const marketItems = useMemo(() => [...snapshot.kospi, ...snapshot.kosdaq], [snapshot.kospi, snapshot.kosdaq]);
  const asOf = snapshot.generatedAt
    ? new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Seoul", hour: "2-digit", minute: "2-digit", hour12: false }).format(new Date(snapshot.generatedAt))
    : null;

  return (
    <div className="d2 ed-home" lang={lang}>
      <a className="d2-skip" href="#d2-breadth">
        {L("본문 바로가기", "Skip to content")}
      </a>
      <Masthead rail={false} onPrint={() => window.print()} />
      <Tape />
      <CommandBar sections={SECTIONS} active={active} onJump={jump} onFind={() => setFinderOpen(true)} />

      <main className="d2-main">
        <div id="d2-breadth"><Breadth page="comparison" /></div>
        <section id="d2-front" className="ed-summary-section" aria-label={L("시장 요약", "Market overview")}>
          <MarketOverview market="kr" items={marketItems} asOf={asOf} generatedAt={snapshot.generatedAt} />
        </section>
        <AdZone kind="break" />
        <PremarketForecast scope="kr" />

        <section id="d2-flow" className="d2-sec" aria-labelledby="d2-flow-h">
          <SectionHead id="d2-flow-h" no="03" kicker={L("수급 표", "Flow tables")} title={L("투자자별 순매수·순매도", "Who bought, who sold")} />
          <FlowDesk />
        </section>

        <section id="d2-rank" className="d2-sec" aria-labelledby="d2-rank-h">
          <SectionHead
            id="d2-rank-h"
            no="04"
            kicker={L("실시간 순위", "Live rankings")}
            title={L("거래대금과 등락률 순위", "Where the money went, what moved")}
            note={L("정렬 기준을 선택하면 같은 시점의 종목을 비교할 수 있습니다.", "Switching the ordering never refetches — it re-sorts the whole universe already on the page.")}
          />
          <RankingDesk />
        </section>

        <section id="d2-spot" className="d2-sec" aria-labelledby="d2-spot-h">
          <SectionHead id="d2-spot-h" no="05" kicker={L("오늘의 주목 종목", "In focus today")} title={L("주목할 국내 종목과 ETF", "Eight picked by the numbers, and four ETFs")} />
          <SpotlightDesk />
        </section>

        <section id="d2-room" className="d2-sec" aria-labelledby="d2-room-h">
          <SectionHead
            id="d2-room-h"
            no="06"
            kicker={L("레이더 · 종목 토론", "Radar · discussion")}
            title={L("사람들이 보고, 말하는 종목", "What people are watching, and saying")}
            note={L("왼쪽은 이 사이트 방문자가 많이 연 종목, 오른쪽은 오늘의 화제 종목 토론방 최신 글.", "Left: names this site's readers open most. Right: the newest posts on today's busiest boards.")}
          />
          <div className="d2-room">
            <Radar />
            <Talk />
          </div>
        </section>

        <section id="d2-global" className="d2-sec" aria-labelledby="d2-global-h">
          <SectionHead
            id="d2-global-h"
            no="07"
            kicker={L("해외 증시", "Global markets")}
            title={L("해외 주요 지수와 전일 대비 흐름", "Overnight, and across the water now")}
            note={L("선은 최근 흐름, 점선은 전일 종가.", "Line is the recent path; the dashed rule is the previous close.")}
          />
          <GlobalDesk />
        </section>

        <section id="d2-cmdty" className="d2-sec" aria-labelledby="d2-cmdty-h">
          <SectionHead id="d2-cmdty-h" no="08" kicker={L("원자재 · 산업 지표", "Commodities · industry")} title={L("산업 원자재와 농산물 가격", "Prices from the fields, mines and fabs")} />
          <CommodityDesk />
        </section>

        <InvestorShowcase id="d2-investors" />
        <VideoShowcase id="d2-videos" market="kr" />
      </main>

      <Colophon />
      <MobileDock sections={SECTIONS} active={active} onJump={jump} onFind={() => setFinderOpen(true)} code={code} />
      <Finder open={finderOpen} onClose={() => setFinderOpen(false)} />
    </div>
  );
}
