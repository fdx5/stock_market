const BASE = "/api";

export interface AssetDailyPoint {
  date: string; open: number | null; high: number | null; low: number | null;
  close: number; volume: number | null; change: number | null; change_pct: number | null;
}
export interface AssetHistoryResponse {
  asset: string; symbol: string; unit: string; source: string; timezone: string;
  start_date: string; end_date: string; latest_date: string; fetched_at: string; points: AssetDailyPoint[];
}

export interface StockSearchResult {
  code: string;
  name: string;
  market: string;
  asset_type?: "STOCK" | "ETF";
}

export interface PopularStock {
  code: string;
  name: string;
  market: string;
  count: number;
}

export interface OhlcvPoint {
  date: string;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

export interface IndicatorPoint extends OhlcvPoint {
  sma5: number | null;
  sma20: number | null;
  sma60: number | null;
  sma120: number | null;
  ema12: number | null;
  ema26: number | null;
  macd: number | null;
  macd_signal: number | null;
  macd_hist: number | null;
  rsi14: number | null;
  bb_upper: number | null;
  bb_mid: number | null;
  bb_lower: number | null;
  volume_ma20: number | null;
  obv: number | null;
  atr14: number | null;
  volatility20: number | null;
}

export interface NewsItem {
  title: string;
  link: string;
  press: string;
  date: string;
  /** Naver's search snippet. Only the US path fills it in — finance.naver's per-code
   * news tab (the KR source) publishes headlines without one. */
  summary?: string;
}

export interface StockSummary {
  code: string;
  name: string;
  date: string;
  close: number;
  change: number;
  change_pct: number;
  volume: number;
}

export interface StockQuote {
  code: string;
  name: string;
  close: number;
  change: number;
  change_pct: number;
  marcap: number;
}

export interface StockValuation {
  code: string;
  pbr: number | null;
  bps: number | null;
  period: string | null;
  source: "Naver Finance" | "Yahoo Finance" | null;
  basis: "provider" | "regular_price_to_book" | null;
  fetched_at: string | null;
}

export interface CompanyOverview {
  code: string;
  name: string;
  overview: string[];
  per_estimate: string | null;
  shares_outstanding: number | null;
}

/** Which US trading session a quote came from. Anything without a pre/post session
 * of its own — FX, futures, crypto, indices — is always "regular". */
/** "overnight": the US night session — Nasdaq/NYSE Arca 23/5 from 2026-12-06, 21:00-04:00 ET (Blue Ocean ATS 20:00-04:00 before). */
export type MarketSession = "pre" | "regular" | "post" | "overnight";

export interface MarketTickerItem {
  quote_time?: number | null;
  symbol: string;
  label: string;
  price: number;
  change: number;
  change_pct: number;
  points: number[];
  currency: string;
  session: MarketSession;
  extended_price?: number | null;
  extended_change_pct?: number | null;
}

export interface MarketTickerTailItem extends MarketTickerItem {
  points_len: number;
  points_first: number | null;
  points_sum: number;
}

export interface NasdaqFuturesQuote {
  close: number;
  change_pct: number | null;
  quote_time: number;
  quote_source: string;
  stale: boolean;
}
export interface NasdaqFuturesQuotes {
  day: NasdaqFuturesQuote | null;
  night: NasdaqFuturesQuote | null;
}

/** The regular / extended split every stock quote on this site carries (KR and US).
 *
 * Site convention (2026-12-03, as on Naver, Yahoo and Google Finance): `close` and
 * `change_pct` are ALWAYS the regular session (KRX 15:30 close, US 16:00 close) against
 * the previous regular close. A print struck outside it — NXT pre/after market, the
 * KRX after-hours single price, US pre/post market — is carried apart in `extended_*`,
 * measured against that regular close, and shown on its own labelled line. */
export interface ExtendedHours {
  /** Unix timestamp of the actual trade, independent of the API fetch time. */
  quote_time?: number | null;
  quote_source?: string | null;
  /** "pre"/"post" when an extended print newer than the regular close exists. */
  session?: MarketSession;
  /** The regular session's own last print (same as `close`). */
  regular_close?: number | null;
  regular_change_pct?: number | null;
  /** True when `close`/`change_pct` are that pre/post print (outside regular hours,
   * 2026-12-04): the regular session then sits in regular_close/regular_change_pct. */
  extended_headline?: boolean | null;
  /** The newest pre/post-market print, or null. */
  extended_price?: number | null;
  /** The extended print versus `regular_close`. */
  extended_change?: number | null;
  extended_change_pct?: number | null;
  extended_time?: number | null;
  /** KR only: "NXT" (넥스트레이드) or "KRX" (시간외 단일가). Absent for US. */
  extended_venue?: "NXT" | "KRX" | null;
}

export interface MarketMapItem extends ExtendedHours {
  /** Server receipt time for sources without a trade timestamp; not response time. */
  quote_received_at?: number | null;
  code: string;
  name: string;
  sector: string;
  marcap: number;
  close: number;
  change: number;
  change_pct: number;
  /* The two KR maps carry these as well, and always have — they were simply
   * never declared, because the treemaps size by cap and colour by change and
   * needed none of them. The spotlight board is built out of them: turnover
   * (close × volume) is how it tells a real move from a thin one, and the rest
   * are what its commentary is written from.
   *
   * Optional because this same type backs the S&P 500 and NASDAQ 100 maps,
   * whose upstream is a different scraper. Anything reading them has to cope
   * with absence rather than assume a number. `per` and `roe` are null for a
   * few dozen names even on the KR side — a company with no earnings has no
   * ratio, which is a fact about the company and not a gap in the data. */
  volume?: number;
  /** Session-consistent accumulated trading value. On KR maps this is Naver's
   * reported value rather than the less accurate close × volume estimate. */
  turnover?: number;
  shares?: number;
  foreign_ratio?: number;
  per?: number | null;
  roe?: number | null;
  /** US maps only, and the field that has to be read instead of `marcap` there:
   * on a US constituent `marcap` is the index *weight* in per cent, not a
   * capitalisation, so the two names mean different quantities on the two sides.
   * This is the real one, in dollars. */
  market_cap?: number | null;
  /** US maps only: the stock's usual daily volume, for "trading far above normal". */
  average_volume?: number | null;
}

export interface MarketMapResponse {
  generated_at: string;
  count: number;
  items: MarketMapItem[];
  ranking_basis?: "market_cap" | "index_weight";
  /** Which US session the whole snapshot is quoting from — the page badges its header
   * with it. Absent on the two KR maps. */
  session?: MarketSession;
}

export interface SectorMap {
  code: string;
  market: "KOSPI" | "KOSDAQ";
  sector: string;
  /** Market-cap-weighted change across `items`, matching how the full map's sector
   * zone headers compute theirs. */
  avg_change_pct: number;
  count: number;
  items: MarketMapItem[];
}

/** The /global page's counterpart to SectorMap: the S&P 500 cohort sharing one US
 * ticker's GICS sector. `marcap` on each item is the constituent's index weight (%),
 * not an absolute market cap — see MarketMapPage's note on the same field. */
export interface UsSectorMap {
  code: string;
  index: "S&P500";
  /** null when the ticker is in neither index snapshot, which also means no `items`. */
  sector: string | null;
  /** Which US session the cohort's prices came from. */
  session?: MarketSession;
  /** Weight-weighted change across `items`, matching how the S&P500 map's own sector
   * zone headers compute theirs. */
  avg_change_pct: number;
  count: number;
  items: MarketMapItem[];
}

/** Just a stock's sector name — the cheap counterpart to SectorMap, which also
 * builds/filters the full ranked cohort. Used purely to decide whether a
 * sector-specific panel (e.g. the DRAM price panel for 반도체/전자) applies. */
export interface SectorName {
  code: string;
  market: "KOSPI" | "KOSDAQ";
  sector: string;
}

/** Just a US ticker's GICS sector name — the cheap counterpart to UsSectorMap, which
 * also builds/sorts the full S&P 500 cohort. `sector` is null when the ticker isn't
 * found in either cached constituent snapshot. */
export interface UsSectorName {
  code: string;
  sector: string | null;
}

/** One item's current print off TrendForce's DRAM spot-price table — `price` is the
 * table's own "Session Average", `change_pct` its signed day-over-day move. */
export interface DramPriceItem {
  item_name: string;
  price: number;
  daily_high: number | null;
  daily_low: number | null;
  change_pct: number | null;
}

/** The dashboard's DRAM price panel's data — whatever the daily batch last stored.
 * `price_date` is null before the very first batch run has ever completed. */
export interface DramPriceResponse {
  price_date: string | null;
  items: DramPriceItem[];
}

/** One commodity contract on the 선물가격 board.
 *
 * `unit` is what the price is quoted in ("¢/bu", "$/oz") and is not decoration: the
 * board puts corn at 460 next to cocoa at 5637 next to copper at 6.63, and without the
 * unit those read as one scale with outliers. `decimals` is chosen server-side from the
 * price's own magnitude for the same reason — see futures_fetcher._decimals. */
export interface FuturesItem {
  symbol: string;
  name: string;
  name_en: string;
  /** Key into CommodityIcon's glyph set, not a URL. */
  icon: string;
  unit: string;
  flag: string;
  market_name: string;
  updated_at: string;
  price: number;
  change: number;
  change_pct: number;
  decimals: number;
}

/** One point on one item's price history. */
export interface DramHistoryPoint {
  price_date: string;
  price: number;
  change_pct: number | null;
}

/** One item's whole recorded series, oldest first. */
export interface DramHistorySeries {
  item_name: string;
  points: DramHistoryPoint[];
}

/** Every item's series for the 이력 page's chart.
 *
 * `dates` is the union of every date any item has a print for — the chart's x-domain.
 * An item's `points` can be shorter than it (TrendForce adds and drops items over
 * time), which is why the series carry their own dates rather than being positional
 * against this list. */
export interface DramHistoryResponse {
  dates: string[];
  items: DramHistorySeries[];
}

/** Trailing returns off the same daily series the sparkline is drawn from. Any of
 * them is null when the window doesn't reach that far back — a stock listed three
 * weeks ago has no 3-month return, and `ytd` is null until the series crosses a New
 * Year. Null renders as "—", never as 0%. */
export interface BoardReturns {
  w1: number | null;
  m1: number | null;
  m3: number | null;
  ytd: number | null;
}

/** One card on a /kospi-100 · /kosdaq-100 · /nasdaq-100 board. */
export interface StockBoardItem extends ExtendedHours {
  rank: number;
  code: string;
  name: string;
  /** NASDAQ only: the Korean rendering of `name`, or null while the translate cache
   * is still warming (the card then shows the English name). */
  name_ko?: string | null;
  sector: string;
  close: number;
  change: number;
  change_pct: number;
  /** Won for the KR boards; index weight (%) for NASDAQ — see `marcap_kind`. */
  marcap: number;
  /** NASDAQ only: absolute market capitalization in USD. */
  market_cap?: number | null;
  /** KR boards only — these ride along on the market-cap page scrape. Null when the
   * figure genuinely doesn't exist (a loss-making company has no PER). */
  volume?: number | null;
  per?: number | null;
  roe?: number | null;
  foreign_ratio?: number | null;
  /** ~3 months of closes, oldest first, with the last point pinned to `close`. */
  points: number[];
  week52_high: number | null;
  week52_low: number | null;
  /** Where `close` sits in the 52-week range, 0 (low) to 1 (high). Null when the
   * range is unusable. */
  week52_pos: number | null;
  returns: Partial<BoardReturns>;
}

export interface StockBoardSector {
  sector: string;
  count: number;
  marcap: number;
  /** Cap-weighted, matching how the market map's sector zones compute theirs. */
  avg_change_pct: number;
  up: number;
  flat: number;
  down: number;
}

export interface StockBoard {
  market: "kospi" | "kosdaq" | "nasdaq";
  label: string;
  currency: "KRW" | "USD";
  /** What `marcap` on each item means — an absolute won figure, or an index weight. */
  marcap_kind: "krw" | "weight";
  /** Which US session the whole board is quoting from — NASDAQ only; the KR boards
   * always report "regular". The page header badges it once instead of every card
   * repeating it. */
  session: MarketSession;
  generated_at: string;
  /** The sparkline window's session dates (YYYYMMDD), sent once for the whole board
   * instead of repeated on every card. Align to an item's `points` from the END. */
  spark_dates: string[];
  count: number;
  breadth: { up: number; flat: number; down: number; avg_change_pct: number };
  /** Ordered by combined size — the order the page stacks its groups in. */
  sectors: StockBoardSector[];
  items: StockBoardItem[];
}

/* ────────────────────────── 종목정보 (/stocks) ──────────────────────────
   The page's left rail is one cap-ranked list rendered three times over, so its rows
   arrive already normalised: `marcap` is a real capitalisation in `currency` on every
   market, never the index weight the US snapshot calls by that name, and there is no
   per-market branch anywhere in the list. See services/stock_universe_page.py. */

export type StockUniverseMarket = "kospi" | "kosdaq" | "kr_etf" | "sp500" | "us_etf";
export type StockUniverseSort = "default" | "change_asc" | "change_desc";

export interface StockUniverseRow {
  rank: number;
  code: string;
  name: string;
  /** US only, and null until the translate cache warms — render `name` in that case. */
  name_ko: string | null;
  sector: string;
  close: number | null;
  change: number | null;
  change_pct: number | null;
  marcap: number | null;
  volume?: number | null;
  per?: number | null;
  roe?: number | null;
  /** This company's mark is dark ink throughout and would disappear on the dark theme,
   *  so it gets a light plate behind it (see services/logo_tone.py). Arrives false on
   *  the very first request for a row and true from the next refresh — the server
   *  measures logos behind the response rather than making the page wait on them. */
  logo_dark?: boolean;
  asset_type?: "STOCK" | "ETF";
}

export interface StockUniverseSector {
  sector: string;
  count: number;
  marcap: number;
}

export interface StockUniversePage {
  market: StockUniverseMarket;
  label: string;
  currency: "KRW" | "USD";
  /** The active 업종, or ALL_SECTORS. */
  sector: string;
  /** The active name search, echoed back so a stale response can be told apart from a
   *  current one — the same role `sector` and `page` play. */
  query: string;
  sort: StockUniverseSort;
  /** Every 업종 in the market, biggest first — computed from the *unfiltered* roster,
   *  so the dropdown holds the same options whichever one is chosen. */
  sectors: StockUniverseSector[];
  page: number;
  page_size: number;
  total: number;
  total_pages: number;
  generated_at: string;
  items: StockUniverseRow[];
}

/* ─────────────────────── 글로벌 시가총액 TOP 100 페이지 ─────────────────────── */

export interface GlobalTop100Returns {
  d1: number | null;
  w1: number | null;
  m1: number | null;
  m3: number | null;
  m6: number | null;
  y1: number | null;
  all: number | null;
}

export type AnalystRecommendation = "strong_buy" | "buy" | "hold" | "sell" | "strong_sell";

export interface GlobalTop100Item extends ExtendedHours {
  rank: number;
  /** Positive = climbed that many ranks since yesterday, negative = fell, null = no
   * prior-day snapshot yet for this symbol (first day after launch, or a new entrant
   * to the TOP 100 since yesterday) — render as nothing rather than a placeholder. */
  rank_change: number | null;
  symbol: string;
  name: string;
  country: string;
  flag_url: string | null;
  logo_url: string | null;
  detail_path: string | null;
  /** Current CEO's name + a freely-licensed real photo, sourced from Wikidata (see
   * backend/app/data/ceo_photo_fetcher.py) — null whenever that company or its CEO
   * isn't findable there, which the row falls back from gracefully. */
  ceo_name: string | null;
  ceo_photo_url: string | null;
  /** Null only if the live batch-quote overlay hasn't reached this symbol yet. */
  price: number | null;
  currency: string | null;
  market_cap_usd: number | null;
  change_pct: number | null;
  returns: Partial<GlobalTop100Returns>;
  spark_points: number[];
  spark_dates: string[];
  sector: string | null;
  industry: string | null;
  description_ko: string | null;
  description_en: string | null;
  trailing_eps: number | null;
  profit_margin: number | null;
  earnings_growth: number | null;
  trailing_pe: number | null;
  recommendation_key: AnalystRecommendation | null;
  recommendation_label: string | null;
  analyst_count: number | null;
}

export interface GlobalTop100Response {
  items: GlobalTop100Item[];
  /** When the slow layer (roster/fundamentals/returns) was last rebuilt — see
   * services/global_top100.py. Null before the very first refresh has completed. */
  updated_at: string | null;
  /** When the live price/market-cap overlay was last refreshed — a few seconds to
   * ~20s old under normal polling. */
  live_updated_at: string | null;
}

/* ────────────────────── the board's 10s refresh payload ──────────────────────
   A board is mostly sparkline history — 100 names × 60 daily closes — and none of
   that moves during a session except each series' last point, which is that item's
   own `close`. So a page that already has the board refreshes with `slim=true`,
   which sends everything that does change and leaves the bars out, and splices the
   new closes onto the series it is already holding.

   Worth the two extra types: at a 10s cadence the alternative is re-sending a year
   of bars six times a minute per viewer, and this app pays for its outbound. */

export type StockBoardRefreshItem = Omit<StockBoardItem, "points">;

export interface StockBoardRefresh extends Omit<StockBoard, "items" | "spark_dates"> {
  items: StockBoardRefreshItem[];
}

/** Folds a slim refresh onto the board already in hand.
 *
 * Returns null when the refresh names a stock we hold no history for — i.e. the
 * roster gained a name since the last full load. The caller re-fetches the whole
 * board instead; that costs one extra request on an event that happens about as
 * often as the top 100 actually changes, and the alternative is a card drawn with
 * an empty chart. */
export function mergeBoardRefresh(prev: StockBoard, next: StockBoardRefresh): StockBoard | null {
  // A board fetched while the backend's sparkline cache was cold carries no bars at all
  // — that cache is per-market, so it misses all-or-nothing, and the window is real: for
  // ~40s after a deploy the live board serves 100 empty series. Splicing prices onto
  // nothing would leave every chart blank until the reader reloaded, so hand it back to
  // be fetched whole, which is the only thing that carries bars. Costs nothing extra
  // exactly when it fires: with no history to send, a full response IS a slim one.
  //
  // Deliberately "no item has bars", not "some item lacks them" — a name whose own
  // series is missing is a different and ordinary thing (KOSPI usually has one), and
  // treating that as cold would mean a full fetch every 10s forever.
  if (!prev.items.some((it) => it.points.length > 0)) return null;

  const history = new Map(prev.items.map((it) => [it.code, it.points]));
  const items: StockBoardItem[] = [];
  for (const item of next.items) {
    const points = history.get(item.code);
    if (!points) return null;
    // The backend pins a series' final point to the live close (see `_apply_spark`);
    // do the same here so the line still ends at the number printed above it.
    const pinned = points.length > 0 ? [...points.slice(0, -1), item.close] : points;
    items.push({ ...item, points: pinned });
  }
  // The session dates belong to the points, which are the ones we kept.
  return { ...next, spark_dates: prev.spark_dates, items };
}

export interface BoardPost {
  nid: string;
  title: string;
  date: string;
  author: string;
  views: number;
  likes: number;
  dislikes: number;
}

export interface BoardStreamPost extends BoardPost {
  preview: string;
  image_count: number;
  thumbnail: string | null;
  holder_verified: boolean;
  is_reply: boolean;
}

export interface BoardStreamPage {
  code: string;
  name: string;
  items: BoardStreamPost[];
  next_offset: string | null;
  source?: string;
  source_label?: string;
  source_url?: string;
}

/** One stock's board, as served by the batched /stock/discussions endpoint the desk's
 * 오늘의 종목 토론 band reads. `posts` is empty for a stock whose board is quiet or
 * whose upstream fetch failed — the band draws that as "아직 글이 없습니다", not as an
 * error, because the two are indistinguishable from here and neither is worth an
 * error state. */
export interface StockDiscussionGroup {
  name: string;
  posts: BoardPost[];
}

export interface BoardBlock {
  type: "text" | "image";
  text?: string;
  src?: string;
}

export interface BoardDetail {
  nid: string;
  title: string;
  author: string;
  written_at: string;
  blocks: BoardBlock[];
}

export interface BoardComment {
  id: string;
  author: string;
  text: string;
  written_at: string;
  likes: number;
  dislikes: number;
}

export interface IndexLandingQuote { close: number; change: number | null; change_pct: number | null; status: string | null; as_of: string | null; partner?: IndexLandingQuote | null }
export interface IndexLandingStock { code: string; name: string; close: number; change_pct: number | null; sector: string }
export interface IndexLanding {
  key: "kospi" | "kosdaq" | "dow" | "sp500" | "nasdaq" | "nasdaq100"; path: string; name: string; en: string; title: string; description: string;
  map: string; map_label: string; partner_name: string | null; related?: { path: string; label: string }[]; live: IndexLandingQuote | null;
  stats: { high_52w: number | null; low_52w: number | null; return_1w: number | null; return_1m: number | null; return_3m: number | null; return_ytd: number | null; ma20: number | null; ma60: number | null };
  history: { date: string; open: number | null; high: number | null; low: number | null; close: number }[];
  chart: { date: string; close: number }[];
  investor: { individual_amount: number | null; foreign_amount: number | null; institution_amount: number | null } | null;
  breadth: { count: number; up: number; down: number; flat: number; gainers: IndexLandingStock[]; losers: IndexLandingStock[]; largest: IndexLandingStock[]; sectors: { name: string; count: number; average_change: number }[]; collected_at: string; currency: string } | null;
  faq: { q: string; a: string }[]; generated_at: string;
}
export interface HotIssueStory {
  id: string; rank: number; title: string; original_title: string; category: string; region: "global" | "korea";
  impact: "호재" | "악재" | "중립" | "혼재"; importance: number; summary: string; body: string[]; why_it_matters: string;
  affected: { name: string; code: string; direction: "up" | "down" | "mixed" }[];
  sources: { publisher: string; title: string; url: string; language: string; published_at: string }[];
  image: { url: string; alt: string; credit: string; license: string; source_url: string } | null;
  video: { youtube_id: string; title: string; channel: string } | null;
}
export interface HotIssueEdition {
  slot?: string; edition?: string; slot_label?: string; generated_at?: string; model?: string;
  headline?: string; dek?: string; mood?: { tone: "risk-on" | "risk-off" | "mixed"; summary: string };
  key_numbers?: { label: string; value: string; change: string; note: string }[];
  stories: HotIssueStory[]; watchlist?: { when: string; event: string; note: string }[]; takeaways?: string[];
  latest_slot?: string; is_latest?: boolean; next_update?: string; today_slots?: { slot: string; label: string; published: boolean }[];
}
export interface MoverNews { title: string; summary: string; press: string; at: string; url: string }
export interface MoverStock {
  code: string; name: string; market: string; close: number; change_pct: number; limit: string;
  turnover_100m: number; marcap_100m: number; direction: "up" | "down"; reason: string; theme: string;
  news: MoverNews[]; line: number[]; line_dates?: string[]; ret_20d?: number | null; ret_20d_from?: string | null; ret_20d_to?: string | null;
  price_label?: string; turnover_label?: string; marcap_label?: string;
}
export interface MoversEdition {
  market?: "kr" | "us"; slot?: string; edition?: string; slot_label?: string; slot_name?: string; generated_at?: string;
  headline?: string; dek?: string; social_hook?: string; themes?: { name: string; codes: string[] }[];
  indices?: { name: string; close: number | null; change_pct: number | null }[]; limit_up?: number; limit_down?: number;
  stocks: MoverStock[]; next_update?: string; day_slots?: { slot: string; label: string; name: string; published: boolean }[];
}
export interface MoverThemeSummary {
  slug: string; name: string; updated: string; day_count: number; stock_count: number; up: number; down: number;
  stocks: { code: string; name: string; change_pct: number }[];
}
export interface MoverTheme {
  slug: string; name: string; updated: string;
  stocks: { code: string; name: string; days: number; best: number }[];
  days: { day: string; up: number; down: number; stocks: {
    code: string; name: string; change_pct: number; reason: string; theme: string; path: string; slot_label: string;
    news: { title: string; url: string }[];
  }[] }[];
}
export interface MoverEntry {
  edition: string; slot_label: string; path: string; name: string; change_pct: number; reason: string;
  theme: string; limit: string; direction: "up" | "down";
}
export interface HotIssueHeadlines {
  slot?: string; edition?: string; slot_label?: string; headline?: string; is_latest?: boolean;
  stories: Pick<HotIssueStory, "id" | "rank" | "title" | "impact">[];
}
export interface OrderBookLevel {
  price: number;
  qty: number;
}

export interface OrderBook {
  code: string;
  delayed_minutes: number;
  /** False when KRX isn't actively trading (nights, weekends, holidays) — Naver
   * serves the 호가 table with every row blank in that state rather than an error,
   * and this app reads that the same way rather than treating it as a fetch failure. */
  available: boolean;
  asks: OrderBookLevel[];
  bids: OrderBookLevel[];
  total_ask_qty: number;
  total_bid_qty: number;
}

/* ───────────────────── 공매도 수급, by session ─────────────────────
   One stock's published 공매도 figures, newest session first. Each arrives with its
   own move against the previous *row* — the previous session the source actually
   published, which over a weekend is not "yesterday" — computed on the backend so
   the two views of it never drift apart.

   `series` names what this stock actually has, in display order, and `units` says
   what each one counts. Both are the backend's answer rather than a constant here,
   because what is available is a per-source question, and not even a per-stock one:
   the 공매도 figures come from KRX and 대차잔고 from SEIBro, so a SEIBro outage drops
   that one series and leaves the rest. 공매도잔고 and 신용융자잔고 have no free
   source at all (the backend balance_fetcher header records exactly what was tried),
   so they are typed but never sent. The modal renders whatever it is handed and
   nothing for what it isn't, so wiring one later is a backend-only change. */

export type BalanceSeriesKey =
  | "short_volume"
  | "short_weight"
  | "short_value"
  | "loan"
  | "uptick_applied"
  | "uptick_exempt"
  // Reserved: see the note above. No source, so never present in `series`.
  | "short_balance"
  | "credit";

/** How the value column formats: "주"/"원" as grouped integers, "%" to two decimals. */
export type BalanceUnit = "주" | "원" | "%";

export interface BalanceFigure {
  /** Null when the session published no figure — rendered as "—", never as 0. */
  value: number | null;
  /** Move against the previous published session, in the series' own unit — so
   * percentage points for a "%" series. Null on the oldest row, and whenever either
   * side of the subtraction is missing. */
  change: number | null;
  /** Null when `change` is; when the previous figure was 0, since a rate off a zero
   * base is undefined rather than infinite; and always for a "%" series, where a
   * rate of change of a rate is not a number anyone reads. */
  change_pct: number | null;
}

export type BalanceRow = { date: string } & Partial<Record<BalanceSeriesKey, BalanceFigure>>;

export interface BalanceHistory {
  code: string;
  series: BalanceSeriesKey[];
  units: Partial<Record<BalanceSeriesKey, BalanceUnit>>;
  count: number;
  items: BalanceRow[];
}

export interface DailyPricePoint {
  date: string;
  close: number;
  change: number;
  change_pct: number;
  volume: number;
  /** 거래대금, derived from volume x typical price — see the backend's daily_prices
   * service for why no free feed carries the exchange's own figure. */
  value: number;
  open: number;
  high: number;
  low: number;
}

export interface DailyPricePage {
  code: string;
  name: string;
  items: DailyPricePoint[];
  has_more: boolean;
  total: number;
}

export interface IndexQuote {
  symbol: string;
  name: string;
  close: number;
  change: number;
  change_pct: number;
  market_status: string;
  updated_at: string;
}

export interface MarketInvestorSummary {
  individual_amount: number;
  foreign_amount: number;
  institution_amount: number;
  business_date?: string;
  fetched_at?: number;
}

export interface InvestorSummaryItem {
  code: string;
  name: string;
  date: string;
  individual_amount: number;
  institution_amount: number;
  foreign_amount: number;
}

export interface WeeklyForeignItem {
  code: string;
  name: string;
  amount: number;
  close: number;
  weekly_change_pct: number;
  foreign_buy_days: number;
  foreign_sell_days: number;
  institution_amount: number;
  individual_amount: number;
}

/** One code's trailing return off a year of daily bars — see
 * backend/app/services/market_map.get_returns_for_codes. Null when the series doesn't
 * reach back that far (a recent listing) or the fetch failed for that symbol. */
export interface MarketReturns {
  w1: number | null;
  d20: number | null;
  d60: number | null;
  d120: number | null;
  d240: number | null;
}

export interface MarketSparkline {
  points: number[];
  dates: string[];
  returns: MarketReturns;
}

export type ScannerStockMarket = "kospi" | "kosdaq" | "nasdaq100" | "nasdaq" | "dow";
/** US scanner markets: their codes are tickers and their quotes come from the US feeds. */
export const US_SCANNER_MARKETS: ReadonlySet<ScannerStockMarket> = new Set(["nasdaq100", "nasdaq", "dow"]);
export interface ScannerStockRange {
  week52_low: number;
  week52_high: number;
}
export interface ScannerStockQuote {
  code: string;
  name: string;
  close: number | null;
  change: number | null;
  change_pct: number | null;
  marcap?: number | null;
  market_cap?: number | null;
}

export interface EtfItem {
  code: string;
  naver_code: string;
  name: string;
  benchmark: string;
  category: string;
  region: "KR" | "US";
  currency: string;
  close: number;
  change: number;
  change_pct: number;
  volume: number;
  turnover: number;
  average_volume: number | null;
  session: "regular" | "pre" | "post" | "overnight";
  returns: { d20: number | null; d60: number | null; d120: number | null; ytd: number | null };
  week52_high: number | null;
  week52_low: number | null;
  sparkline: number[];
}

export interface EtfMarketResponse {
  region: "KR" | "US";
  updated_at: string;
  items: EtfItem[];
}

export interface InvestorTrendRecord {
  date: string;
  /** The official KRX 15:30 close (not the KRX+NXT integrated price). */
  close: number;
  change: number;
  /** Versus the previous KRX close; absent on rows older than Naver's split. */
  change_pct?: number | null;
  individual_amount: number;
  institution_amount: number;
  foreign_amount: number;
}

export interface BattleSide {
  code: string;
  name: string;
  close: number;
  change: number;
  change_pct: number;
  marcap: number;
}

export interface ExchangeRate {
  rate: number;
  change: number;
  change_pct: number;
}

export type CheerSide = "samsung" | "skhynix";

export interface CheerComment {
  id: number;
  side: CheerSide;
  username: string;
  text: string;
  created_at: string;
}

export interface GlobalTop20Item {
  rank: number;
  name: string;
  code: string;
  logo_url: string | null;
  marcap_usd: number;
  change_pct: number | null;
  flag_url: string | null;
  country: string;
  detail_path: string | null;
}

export interface CompanyNewsItem {
  title: string;
  link: string;
  source: string;
  published: string;
  image_url: string | null;
  snippet: string | null;
}

export interface FightComment {
  id: number;
  company_code: string;
  username: string;
  text: string;
  created_at: string;
}

export interface UsStockQuote extends ExtendedHours {
  code: string;
  name: string;
  close: number;
  change: number;
  change_pct: number;
  market_cap?: number | null;
  session: MarketSession;
}

export interface GlobalIndexPoint {
  date: string;
  close: number;
}

export interface KospiNightQuote {
  close: number | null;
  change: number | null;
  change_pct: number | null;
  quote_time: number | null;
  stale: boolean;
  fetch_failed: boolean;
  session_state: "open" | "closed";
  reference_window?: { from: number; until: number } | null;
  source?: string;
  source_url?: string;
  refresh_seconds?: number;
}

export interface TreasuryHeadline {
  tenor: "2" | "10";
  symbol: string;
  yield_pct: number | null;
  change_bp: number | null;
  quote_time_label?: string | null;
  received_at?: string | null;
  stale?: boolean;
}

export interface GlobalIndexWidget {
  key: string;
  label: string;
  code: string;
  unit: "index" | "usd";
  close: number | null;
  change: number | null;
  change_pct: number | null;
  session?: MarketSession;
  quote_time?: number | null;
  stale?: boolean;
  points: GlobalIndexPoint[];
  /** Country code resolved to /img/flag/<flag>.svg, shown ahead of the label. */
  flag?: string;
  /** Which rolling flip-tile this index belongs to: the US majors or the overseas
   * markets. The live KOSPI 200 futures print joins "us" while its session is open. */
  group?: "us" | "overseas";
}

export interface GlobalEnrichment {
  logo_url: string;
  marcap_usd: number | null;
  marcap_krw: number | null;
  description: string | null;
}

export interface GlobalDiscussionPost {
  id: string;
  title: string;
  text: string;
  author: string;
  written_at: string;
  likes: number;
  dislikes: number;
  views: number;
  is_reply: boolean;
}

export interface GlobalDiscussionPage {
  items: GlobalDiscussionPost[];
  next_offset: string | null;
  source?: "toss" | "naver";
  source_label?: string;
  source_url?: string;
}

/** One article in Toss's per-company news feed.
 *
 * Deliberately close to `NewsItem` — the news tab renders both through one list — but
 * addressed by `id` rather than by URL, because Toss serves the body itself and only
 * discloses the outlet's own link on the detail response. */
export interface TossNewsItem {
  id: string;
  title: string;
  press: string;
  press_logo: string;
  date: string;
  summary: string;
  image_url: string | null;
}

export interface TossNewsArticle {
  title: string;
  press: string;
  date: string;
  /** Toss's own digest of the article, three sentences or so. Shown above the body. */
  summary_sentences: string[];
  /** Null only when the article could not be read at all; Toss supplies the body as
   *  data, so unlike the Naver path this is not the common case. */
  paragraphs: string[] | null;
  link: string;
}

export type PredictionDirection = "상승" | "하락" | "보합";

/** One input the call was actually computed from. Categories with no data are absent
 * from the list rather than present-and-empty — see prediction_quality.build_evidence. */
export interface PredictionEvidence {
  category: "주가" | "거래량" | "수급" | "업종지수" | "환율" | "뉴스" | "호가" | "야간선물";
  label: string;
  value: string;
  impact: "positive" | "negative" | "neutral";
}

/** `rate` is null when the window holds no graded predictions at all — which is a
 * different fact from a 0% hit rate and has to render differently. */
export interface AccuracyWindow {
  total: number;
  hit: number;
  rate: number | null;
}

export interface AccuracyWindows {
  recent20: AccuracyWindow;
  recent60: AccuracyWindow;
  all: AccuracyWindow;
}

export interface SessionScore {
  predict_date: string;
  total: number;
  hit: number;
  rate: number | null;
}

/** One stock's next-session call, as written by the batch (see prediction_store).
 *
 * Fields fall into three groups: the call itself (result/predict_price/change_rate),
 * the call's account of itself (probabilities, reliability, close explanation,
 * evidence), and what actually happened (the actual_ fields and `hit`) — the last of
 * which stays null until the predicted session has traded and been graded. */
export type PremarketScope = "all" | "kr" | "us";
export type PremarketMarket = "KOSPI" | "KOSDAQ" | "NASDAQ";

export interface PremarketGroup {
  market: PremarketMarket;
  date: string;
  hide_at: number;
  items: Pick<PredictionItem,
    "code" | "name" | "result" | "base_price" | "predict_price" | "change_rate" |
    "prob_up" | "prob_flat" | "prob_down" | "reliability"
  >[];
}

export interface PredictionItem {
  /** 수집일자 — the session the prediction was computed from. */
  collect_date: string;
  /** 예측일자 — the session being predicted. */
  predict_date: string;
  code: string;
  name: string;
  market: string;
  result: PredictionDirection;
  base_price: number;
  predict_price: number;
  change_rate: number;
  /** Combined 40% technical + 60% qualitative score, -1..1. Drives the conviction bar. */
  score: number;
  confidence: "강" | "중" | "약";
  detail: string;

  /** Whole percentages summing to exactly 100. Null on rows written before the
   * probability model shipped. */
  prob_up: number | null;
  prob_flat: number | null;
  prob_down: number | null;
  /** The ±% band this row counts as 보합, and the band its grade was judged against. */
  flat_band: number | null;

  /** 0-100 with its grade and the specific reasons it isn't 100. Distinct from
   * `confidence`: that is how hard the inputs lean, this is what they're worth. */
  reliability: number | null;
  reliability_grade: "높음" | "보통" | "낮음" | null;
  reliability_notes: string[];

  /** The 수집일자 session's own move, and why it closed there. */
  close_change_rate: number | null;
  close_summary: string | null;
  evidence: PredictionEvidence[];

  /** 시가총액 as of the 수집일자, snapshotted on the row. KRX rows carry won; NASDAQ
   * rows carry index weight, a cap-share proxy — comparable within a market but not
   * across them, which is fine because the page only ever sorts inside one group. */
  market_cap: number | null;

  /** KRX only: the KOSPI200 night-futures move the call was revised with before the
   * open, and the evening call it replaced. Null until (or unless) revised. */
  night_fut_pct?: number | null;
  night_applied_at?: string | null;
  pre_night_result?: PredictionDirection | null;
  pre_night_change_rate?: number | null;

  /** Null until the predicted session has closed and been graded. */
  actual_price: number | null;
  actual_change_rate: number | null;
  actual_result: PredictionDirection | null;
  hit: boolean | null;
  graded_at: string | null;

  /** Attached by the API for every code on the page, so a card can show its track
   * record without a request per card. */
  accuracy?: AccuracyWindows | null;

  created_at: string;
  updated_at: string;
}

export interface PredictionSummary {
  up: number;
  down: number;
  flat: number;
  avg_change_rate: number;
  strong: number;
  avg_reliability: number | null;
  low_reliability: number;
  /** How many of this group's rows have been graded, and how many of those were right.
   * Both zero on a day whose session hasn't traded yet. */
  graded: number;
  hit: number;
}

export interface PredictionGroup {
  market: string;
  label: string;
  items: PredictionItem[];
  summary: PredictionSummary;
}

export interface PredictionDateOption {
  date: string;
  iso: string;
  weekday: string;
  label: string;
  /** Markets with rows on this 예측일자. The KR and US batches usually target
   * different days, so this is how the page finds where a missing market went.
   * Absent on `previous_session`, which is a scoreboard entry rather than a
   * navigator option. */
  markets?: string[];
}

export interface PredictionDay extends PredictionDateOption {
  groups: PredictionGroup[];
  count: number;
  generated_at: string | null;
  collect_dates: string[];
  /** Recent graded sessions, newest first — the header's 적중 이력 strip. */
  scoreboard: SessionScore[];
  /** The most recent graded session older than the one on screen. Today's own
   * predictions are ungraded by definition, so this is the last checkable result. */
  previous_session: (SessionScore & PredictionDateOption) | null;
}

export interface PredictionAccuracy {
  markets: Record<string, AccuracyWindows>;
  sessions: SessionScore[];
  /** `sessions`, split per market — KOSPI/KOSDAQ/NASDAQ grade on independent
   * calendars, so a pooled tally hides which one a stretch actually belongs to. */
  sessions_by_market: Record<string, SessionScore[]>;
  windows: { short: number; long: number };
}

/** One stock x 예측일자 cell in the 채점결과 매트릭스. Absent (rather than present with
 * nulls) when that stock had no prediction on that date at all — a roster only
 * partially overlaps across sessions as market-cap rank shifts. */
export interface GradingMatrixCell {
  result: PredictionDirection;
  predict_price: number;
  change_rate: number;
  confidence: "강" | "중" | "약";
  /** Null until the session has traded and been graded — a real "not yet known"
   * state, distinct from a miss. */
  actual_result: PredictionDirection | null;
  actual_price: number | null;
  actual_change_rate: number | null;
  hit: boolean | null;
}

export interface GradingMatrixRow {
  code: string;
  name: string;
  market: string;
  cells: Record<string, GradingMatrixCell>;
}

export interface GradingMatrixResponse {
  dates: PredictionDateOption[];
  rows: GradingMatrixRow[];
}

export type RealEstatePeriod = "today" | "7d" | "3m" | "6m" | "1y";

export interface RealEstateSgg {
  code: string;
  name: string;
  dongs: string[];
}

export interface RealEstateSido {
  code: string;
  name: string;
  sgg: RealEstateSgg[];
}

export interface RealEstatePriceEvidence {
  price_source?: "sale" | "rights";
  price_sample_count?: number;
  price_sample_from?: string;
  price_samples?: RealEstateTrade[];
  price_basis?: "brokered" | "direct";
  baseline_kind?: "before_period" | "within_period" | null;
  type_trades_1y?: number;
}

export interface RealEstateItem extends RealEstatePriceEvidence {
  price_rank?: number;
  leader?: {
    rank: number | null; score: number | null; price_score: number | null; persistence_score: number | null; demand_score: number | null;
    status?: "established" | "provisional" | "unranked";
    reasons?: string[]; scope_label?: string;
    confidence: "high" | "limited";
    bands: { band: number; sample_count: number; window_months: number; active_months: number;
      annual_count: number; quarters: number; top_quarters: number; peers: number;
      source?: "sale" | "rights"; price_basis?: "direct" | "brokered"; last_trade?: string;
      price_per_m2?: number; expanded_comparison?: boolean;
      persistence_score?: number | null; demand_score?: number | null }[];
  } | null;
  id: string;
  sgg_code?: string;
  name: string;
  brand: string | null;
  sgg: string;
  dong: string;
  group: string;
  /** 대표 평형의 최신 실거래가, 만원 */
  price: number;
  area: number;
  pyeong: number;
  deal_date: string;
  floor: number | null;
  built: number | null;
  base_price: number | null;
  base_date: string | null;
  /** null: 기간 안에 대표 평형 거래가 없거나 비교할 이전 거래가 없음 */
  change_pct: number | null;
  trades: number;
  trades_all: number;
  /** 대표 평형의 거래, 오래된 순 (최근 40건): [yyyymmdd, 만원, 층, 직거래 1/0] */
  history: [number, number, number, number][];
  high_1y: RealEstateTrade | null;
  low_1y: RealEstateTrade | null;
  /** 모든 평형의 최근 1년 거래 건수 */
  trades_1y: number;
  /** 대표 평형 외 평형, 1년 거래 많은 순 최대 4개 */
  types: { area: number; price: number; date: string; trades_1y: number }[];
}

/** One 평형 of a complex, laid out as the map lays out its 대표 평형. */
export interface RealEstateTypeView extends RealEstatePriceEvidence {
  key: number;
  price: number;
  area: number;
  pyeong: number;
  deal_date: string;
  floor: number | null;
  base_price: number | null;
  base_date: string | null;
  change_pct: number | null;
  trades: number;
  history: [number, number, number, number][];
  high_1y: RealEstateTrade | null;
  low_1y: RealEstateTrade | null;
  trades_1y: number;
  /** Every trade of this 평형 held, newest first: [yyyymmdd, 만원, 층, 직거래 0/1].
   * Only on /complex (the pinned card), older years included. */
  deals?: [number, number, number, number][];
  trades_total: number;
}

export interface RealEstateTradeHistory {
  /** The oldest month collected for the district, "YYYY-MM". */
  from: string;
  /** How far back the history goes once collected, "YYYY-MM". */
  target: string;
  complete: boolean;
}

export interface RealEstateComplexResponse {
  id: string;
  item?: RealEstateItem;
  name: string;
  period: RealEstatePeriod;
  types: RealEstateTypeView[];
  history?: RealEstateTradeHistory;
}

export type RealEstateRegionLevel = "sido" | "sgg" | "dong";

/** How one region moved: the price-weighted mean move of its complexes. */
export interface RealEstateRegionMove {
  /** 시·도 or 시·군·구 code; a 읍·면·동's name. */
  code: string;
  name: string;
  change: number | null;
  complexes: number;
  moved: number;
  up: number;
  down: number;
  /** Share of the region's districts already summarised (시·도 and 시·군·구 levels). */
  ready?: number;
}

export interface RealEstateSummaryResponse {
  level: RealEstateRegionLevel;
  period: RealEstatePeriod;
  /** Districts still being summarised; ask again while this is above zero. */
  pending: number;
  items: RealEstateRegionMove[];
}

/** 전세·월세 of one 평형 of a complex (/api/realestate/rent). 만원 throughout. */
export interface RealEstateRentType {
  key: number;
  area: number;
  jeonse: { price: number | null; date: string | null; trades_1y: number; high_1y: number | null; low_1y: number | null };
  wolse: { deposit: number | null; rent: number | null; date: string | null; trades_1y: number };
  /** [yyyymmdd, 보증금, 월세 (0 = 전세), 층, 계약 1 신규 / 2 갱신 / 0, 종전 보증금, 종전 월세], newest first. */
  deals: [number, number, number, number, number, number, number][];
}

export interface RealEstateRentResponse {
  id: string;
  types: RealEstateRentType[];
  status: { configured: boolean; coverage: number; collecting: boolean; error: string | null; from: string };
}

/** 세대수·주차대수 of a complex, from 공동주택관리정보 (K-apt). */
/** One building's card (드론 signs): its 건축물대장 rows, the place and photographs of its name,
 * a geotagged Wikipedia article — each null where its source had nothing. */
export type RealEstateBuildingRegisterRow = {
  name: string | null; dong: string | null; kind: string | null; use: string | null; useDetail: string | null;
  structure: string | null; roof: string | null; floors: number | null; basements: number | null; height: number | null;
  totalArea: number | null; buildingArea: number | null; siteArea: number | null; households: number | null; lifts: number | null;
  permitted: string | null; started: string | null; approved: string | null; address: string | null; seismic: boolean | null;
};
export type RealEstateBuildingCard = {
  name: string; lat: number; lon: number; pnu: string | null; area: string | null;
  register: RealEstateBuildingRegisterRow[] | null;
  place: { name: string; category: string | null; address: string | null; phone: string | null; url: string | null; distance: number | null } | null;
  photos: { thumb: string; image: string | null; site: string | null; link: string | null; w: number | null; h: number | null; near?: boolean; related?: boolean }[] | null;
  wiki: { title: string; extract: string | null; url: string | null; thumb: string | null; image?: string | null } | null;
  sources: string[];
};

export interface RealEstateFacts {
  id: string;
  matched: boolean;
  households: number | null;
  parking: number | null;
  parking_ground?: number | null;
  parking_under?: number | null;
  parking_per_household: number | null;
  kapt_name?: string;
  error?: string;
}

export interface RealEstateTrade {
  date: string;
  price: number;
  floor: number;
  direct: boolean;
}

export interface RealEstateBuilding {
  /** Outer ring then holes, metres east/north of the complex centre. */
  rings: [number, number][][];
  height: number; floors: number; base: number;
  height_source: "measured" | "floors" | "estimated";
  name: string | null; use: string | null;
  /** The building's registered name (건물명: 아파트, 학교, 백화점…), when known. */
  title?: string | null;
  /** 사용승인 year from the building register, when known. */
  approved?: number | null;
  wallFinish?: string | null; wallColour?: string | null; roofColour?: string | null;
  /** Provider frame attributes; these do not certify the exterior cladding. */
  structureCode?: string | null; structureName?: string | null;
}

export interface RealEstateParcel { ring: [number, number][]; kind: string; holes?: [number,number][][];
  /** the sea (OpenStreetMap's coastline, /realestate/water): water to its outline, at sea level */
  sea?: boolean;
  /** the square it was cut to (view frame): past its edge the water goes on, no bank */
  open?: [number, number, number, number] }

export interface DriveBoardRow { rank: number; name: string; score: number; drives: number; deliveries: number; me: boolean }
export interface DriveBoard { top: DriveBoardRow[]; me: DriveBoardRow | null; players: number }
export interface RealEstateRoad {
  line: [number, number][]; width: number; lanes: number;
  id?: string; source?: string;
  structure?: 'ground' | 'bridge' | 'elevated' | 'underpass' | 'tunnel' | 'unknown';
  /** National topographic map PVQT (pavement) and RDDV (road class), when supplied. */
  pvqt?: string; rddv?: string;
  /** Directionally matched motorway or ramp. No urban footway. */
  motorway?: boolean;
  /** Verified ramp seams in scene metres: x, y, shared miter, width and lane count. */
  deckJoins?: [number,number,number,number,number,number][];
  /** Ordinal road level, never metres of measured elevation. */
  layer?: number; link_id?: string; structure_source?: string;
  /** Full official link, used to interpolate DEM bank heights consistently across fragments. */
  profile_line?: [number, number][];
  /** A chained bridge's deck along profile_line (bridgeChains.ts): stations (m) and heights (view frame). */
  profile_s?: number[]; profile_z?: number[];
  /** A road at grade a bridge's deck runs on along (its approach to the bank: bridgeChains): that
   * deck's line, stations and heights — the road is laid no lower than it. */
  lift_line?: [number, number][]; lift_s?: number[]; lift_z?: number[];
  /** One direction of travel only (a road drawn from one official link: roadLinkFallback.ts). */
  oneway?: boolean;
}

/** A parcel round a complex with the 공동주택 on it (x east, y north of the view's centre, m). */
export interface RealEstateNearbyParcel {
  pnu: string; addr: string;
  buildings: { x: number; y: number; name: string; dong: string; floors: number }[];
}
/** A complex on one of those parcels, for the 3D view's 주변 단지 selector. */
export interface RealEstateNearbyComplex {
  id: string; name: string; dong: string; built: number | null;
  x: number; y: number; towers: number; floors: number | null;
}

export interface RealEstateBuildingsResponse {
  id: string; name: string; address: string; built: number | null;
  found: boolean; source?: "vworld" | "osm"; attribution?: string;
  center?: { lat: number; lon: number };
  site: [number, number][][];
  buildings: RealEstateBuilding[];
  context: RealEstateBuilding[];
  /** Cleared parcel with surviving current towers; applies to later surrounding-data loads too. */
  cleared_site?: { built: number | null; rings: [number, number][][] };
  /** Surveyed road centrelines (국가기본도 도로중심선) within ~150 m of the parcel,
   * with their registered width (m) and lane count; major roads only. */
  roads?: RealEstateRoad[];
  /** Above-ground building boundaries covering the complete road query area. */
  road_building_footprints?: [number, number][][];
  /** Client street/terrain ownership revision, independent of provider metadata. */
  road_surface_version?:number;
  road_context?: { names?: {name:string;line:[number,number][]}[]; source: string; fetched_at: string; coverage: 'complete' | 'partial'; links: number; matched: number; total: number;
    rivers: { id: string; name: string; rings: [number, number][][] }[] };
  /** 연속지적도 parcels around the complex with their 지목 (대, 도, 공, 학, 천, 임 …),
   * outer ring in the same metre frame; the ground is painted by land use from them. */
  parcels?: RealEstateParcel[];
  /** 도로명주소 도로 centrelines (every named road, alleys included), same frame; used to
   * tell a covered stream (a road over a water parcel) from open water. */
  streets?: [number, number][][];
  coverage?: { buildings: number; with_height: number };
  vworld: boolean; error: string | null; fetched_at: string;
  /** peek: nothing kept yet — the browser asks VWorld with this parcel address and key. */
  pending?: boolean; query?: { parcel: string | null; name: string }; vworld_key?: string | null; vworld_domain?: string;
}

export interface RealEstateMapResponse {
  ranking?: { model: string; as_of: string; eligible_count: number; region_count: number;
    mode: "leader" | "price"; pinned_count: number; provisional_count?: number };
  matched_count?: number;
  offset?: number;
  generated_at: string;
  level: "sido" | "sgg" | "dong";
  period: RealEstatePeriod;
  top_n: number;
  /** On a 시·도 map, how many of its own priciest complexes each 시·군·구 always keeps. */
  group_floor: number | null;
  latest_deal_date: string | null;
  window_start: string | null;
  status: { configured: boolean; coverage: number; collecting: boolean; error: string | null; calls_today: number;
    rights?: { coverage: number; collecting: boolean; error: string | null } };
  count: number;
  items: RealEstateItem[];
}

async function getJSON<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, init);
  if (!res.ok) {
    const body = await res.json().catch(() => ({}) as { detail?: string });
    throw new Error(body.detail || `요청 실패 (${res.status})`);
  }
  return res.json() as Promise<T>;
}

/** Like getJSON but requires HTTP revalidation. For realtime reads (the live quote) that
 * must reflect the server's current value on every call — including an immediate re-entry
 * into a detail view (KOSPI map tile / search) where the browser could otherwise serve a
 * previously cached response and flash a stale price. */
async function getJSONFresh<T>(url: string, signal?: AbortSignal): Promise<T> {
  // Revalidate live reads instead of discarding their previous bytes. The backend's
  // ETag makes an unchanged poll a header-only 304; changed data still arrives now.
  const res = await fetch(url, { cache: "no-cache", signal });
  if (!res.ok) {
    const body = await res.json().catch(() => ({}) as { detail?: string });
    throw new Error(body.detail || `요청 실패 (${res.status})`);
  }
  return res.json() as Promise<T>;
}

/** Outbound bandwidth: the US map lists (S&P 500 ~31 KB gzipped) were fetched whole every
 * 10-20 s although most rows do not change between polls. After one full response, a refresh
 * sends back the server's `delta_seq`/`delta_token` and receives only the rows changed since,
 * plus the full ordered code list and a close checksum (backend services/map_delta.py). The
 * full response is rebuilt here, so callers get exactly what a full fetch returns; anything
 * that does not reproduce makes an immediate full request, and a full one runs every 5 min. */
interface MapDeltaResponse extends MarketMapResponse {
  delta?: boolean;
  delta_seq?: number;
  delta_token?: string;
  codes?: string[];
  close_sum?: number;
}
interface MapDeltaHeld { token: string; seq: number; byCode: Map<string, MarketMapItem>; fullAt: number }
const mapDeltaHeld = new Map<string, MapDeltaHeld>();
const MAP_FULL_EVERY_MS = 5 * 60_000;

export function rebuildMapDelta(held: Map<string, MarketMapItem> | undefined, res: MapDeltaResponse): MarketMapItem[] | null {
  if (!held || !res.codes || typeof res.close_sum !== "number") return null;
  const changed = new Map(res.items.map((item) => [item.code, item]));
  const items: MarketMapItem[] = [];
  let total = 0;
  for (const code of res.codes) {
    const item = changed.get(code) ?? held.get(code);
    if (!item) return null;
    items.push(item);
    if (typeof item.close === "number") total += item.close;
  }
  if (items.length !== res.count || Math.abs(total - res.close_sum) > 1e-9 * Math.max(1, Math.abs(res.close_sum))) return null;
  return items;
}

async function mapDelta(url: string, retry = true): Promise<MarketMapResponse> {
  const held = mapDeltaHeld.get(url);
  const useDelta = held && Date.now() - held.fullAt < MAP_FULL_EVERY_MS;
  const res = await getJSONFresh<MapDeltaResponse>(useDelta ? `${url}&since=${held.seq}&token=${encodeURIComponent(held.token)}` : url);
  const { delta, delta_seq, delta_token, codes: _codes, close_sum: _sum, ...rest } = res;
  let items = res.items;
  if (delta) {
    const rebuilt = rebuildMapDelta(held?.byCode, res);
    if (!rebuilt) {
      mapDeltaHeld.delete(url);
      if (retry) return mapDelta(url, false);
      throw new Error("지도 데이터를 다시 불러오지 못했습니다.");
    }
    items = rebuilt;
  }
  if (typeof delta_seq === "number" && delta_token) {
    mapDeltaHeld.set(url, { token: delta_token, seq: delta_seq, byCode: new Map(items.map((item) => [item.code, item])),
      fullAt: delta && held ? held.fullAt : Date.now() });
  }
  return { ...rest, items };
}

async function postJSON<T>(url: string, payload: unknown, signal?: AbortSignal): Promise<T> {
  const res = await fetch(url, {
    method: "POST",
    signal,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  if (!res.ok) {
    const body = await res.json().catch(() => ({}) as { detail?: string });
    throw new Error(body.detail || `요청 실패 (${res.status})`);
  }
  return res.json() as Promise<T>;
}

export const api = {
  realEstateRegions: () => getJSON<{ source: string; sido: RealEstateSido[] }>(`${BASE}/realestate/regions`),
  realEstateComplex: (id: string, period: RealEstatePeriod, signal?: AbortSignal) =>
    getJSONFresh<RealEstateComplexResponse>(`${BASE}/realestate/complex?id=${encodeURIComponent(id)}&period=${period}`, signal),
  /** Open water round a point (OpenStreetMap lakes, ponds, river areas): rings in metres about it. */
  realEstateWater: (lat: number, lon: number, r: number) =>
    getJSON<{ rings: { ring: [number, number][]; kind: string; name: string | null; islands?: [number, number][][] }[]; beaches?: { ring: [number, number][]; name: string | null }[]; works?: { kind: string; closed: boolean; pts: [number, number][] }[]; source: string | null }>(`${BASE}/realestate/water?lat=${lat.toFixed(4)}&lon=${lon.toFixed(4)}&r=${Math.round(r)}&v=3`),
  /** Mapped crosswalks and traffic signals round a point (OpenStreetMap), in metres about it. */
  realEstateCrossings: (lat: number, lon: number, r: number) =>
    getJSON<{ crossings: { line: [number, number][]; signals: boolean; layer?:number }[]; points: { at: [number, number]; signals: boolean; marked: boolean }[]; signals: [number, number][]; signal_details?:{id:string;at:[number,number];layer:number;direction:string|null;state:null}[]; source: string | null }>(`${BASE}/realestate/crossings?lat=${lat.toFixed(4)}&lon=${lon.toFixed(4)}&r=${Math.round(r)}&v=3`),
  /** 3D 단지뷰 배송 게임: a finished drive recorded; the board (players by total score, rank 1
   * first) and the player's own rank. */
  driveScorePost: (p: { player_id: string; name: string; score: number; deliveries: number; vehicle: string }) =>
    postJSON<DriveBoard>(`${BASE}/realestate/drive/scores`, p),
  driveScores: (playerId?: string) =>
    getJSONFresh<DriveBoard>(`${BASE}/realestate/drive/scores?limit=50${playerId ? `&player_id=${playerId}` : ""}`),
  realEstateRent: (id: string) =>
    getJSONFresh<RealEstateRentResponse>(`${BASE}/realestate/rent?id=${encodeURIComponent(id)}`),
  realEstateBuildings: (id: string, signal?: AbortSignal, peek = false) =>
    getJSONFresh<RealEstateBuildingsResponse>(`${BASE}/realestate/buildings?id=${encodeURIComponent(id)}${peek ? "&peek=true" : ""}`, signal),
  realEstateNearby: (id: string, parcels: RealEstateNearbyParcel[], signal?: AbortSignal) =>
    postJSON<{ id: string; items: RealEstateNearbyComplex[] }>(`${BASE}/realestate/nearby`, { id, parcels }, signal),
  realEstateBuildingInfo: (q: { name: string; lat: number; lon: number; pnu?: string; area?: string }, signal?: AbortSignal) => {
    const params = new URLSearchParams({ name: q.name, lat: q.lat.toFixed(6), lon: q.lon.toFixed(6) });
    if (q.pnu) params.set("pnu", q.pnu);
    if (q.area) params.set("area", q.area);
    return getJSON<RealEstateBuildingCard>(`${BASE}/realestate/building-info?${params}`, { signal });
  },
  realEstateFacts: (id: string) =>
    getJSONFresh<RealEstateFacts>(`${BASE}/realestate/facts?id=${encodeURIComponent(id)}`),
  realEstateSummary: (q: { level: RealEstateRegionLevel; sido?: string; sgg?: string; period: RealEstatePeriod }) => {
    const params = new URLSearchParams({ level: q.level, period: q.period });
    if (q.sido) params.set("sido", q.sido);
    if (q.sgg) params.set("sgg", q.sgg);
    return getJSONFresh<RealEstateSummaryResponse>(`${BASE}/realestate/summary?${params}`);
  },
  realEstateMap: (q: { sido?: string; sgg?: string; dong?: string; period: RealEstatePeriod; top?: number }) => {
    const params = new URLSearchParams({ period: q.period });
    if (q.sgg) params.set("sgg", q.sgg);
    else if (q.sido) params.set("sido", q.sido);
    if (!q.sgg && q.top) params.set("top", String(q.top));
    if (q.dong) params.set("dong", q.dong);
    return getJSONFresh<RealEstateMapResponse>(`${BASE}/realestate/map?${params}`);
  },
  realEstateExplore: (params: URLSearchParams, signal?: AbortSignal) =>
    getJSON<RealEstateMapResponse>(`${BASE}/realestate/explore?${params}`, { signal, cache: "no-store" }),
  etfs: (region: "KR" | "US") => getJSONFresh<EtfMarketResponse>(`${BASE}/etfs?region=${region}`),
  etfQuote: (code: string, region: "KR" | "US") =>
    getJSONFresh<EtfItem>(`${BASE}/etfs/${encodeURIComponent(code)}/quote?region=${region}`),
  etfDiscussions: () => getJSONFresh<{ items: Record<string, BoardPost[]> }>(`${BASE}/etfs/discussions?region=KR`),
  etfGlobalDiscussions: () => getJSONFresh<{ items: Record<string, GlobalDiscussionPost[]> }>(`${BASE}/etfs/discussions?region=US`),
  tossEtfDiscussion: (code: string, limit = 10, offset?: string | null) =>
    getJSONFresh<GlobalDiscussionPage>(
      `${BASE}/etfs/${encodeURIComponent(code)}/toss-discussion?limit=${limit}${offset ? `&offset=${encodeURIComponent(offset)}` : ""}`
    ),
  search: (q: string, signal?: AbortSignal, includeEtf = false) => getJSON<StockSearchResult[]>(`${BASE}/search?q=${encodeURIComponent(q)}${includeEtf ? "&include_etf=true" : ""}`, { signal }),
  scannerStockSearch: (market: ScannerStockMarket, q: string, signal: AbortSignal) =>
    getJSON<StockSearchResult[]>(`${BASE}/search?scope=${market}&q=${encodeURIComponent(q)}&limit=12`, { signal }),
  /* `market` narrows the ranking to one side. The log is overwhelmingly KR, so a
     US-only strip taken from the combined top 20 is empty most days — the backend
     ranks a deeper pool and filters it, which is the only way the global page can
     show a US 실시간 인기 strip at all. Omitted keeps the combined ranking the KR
     surfaces have always shown. */
  popularSearches: (limit = 8, market?: "US" | "KR") =>
    getJSON<{ items: PopularStock[] }>(
      `${BASE}/search/popular?limit=${limit}${market ? `&market=${market}` : ""}`
    ),
  summary: (code: string, signal?: AbortSignal) => getJSON<StockSummary>(`${BASE}/stock/${code}/summary`, { signal }),
  quote: (code: string, signal?: AbortSignal) => getJSONFresh<StockQuote>(`${BASE}/stock/${code}/quote`, signal),
  stockValuation: (code: string, us: boolean, signal?: AbortSignal) =>
    getJSONFresh<StockValuation>(`${BASE}/${us ? "us-stock" : "stock"}/${encodeURIComponent(code)}/valuation`, signal),
  overview: (code: string, signal?: AbortSignal) => getJSON<CompanyOverview>(`${BASE}/stock/${code}/overview`, { signal }),
  history: (code: string, years = 3) =>
    getJSON<{ code: string; name: string; points: OhlcvPoint[] }>(
      `${BASE}/stock/${code}/history?years=${years}`
    ),
  indicators: (code: string, years = 3, signal?: AbortSignal) =>
    getJSON<{ code: string; name: string; points: IndicatorPoint[]; latest: IndicatorPoint }>(
      `${BASE}/stock/${code}/indicators?years=${years}`, { signal }
    ),
  news: (code: string) =>
    getJSON<{ code: string; name: string; items: NewsItem[] }>(`${BASE}/stock/${code}/news`),
  indexLanding: (key: "kospi" | "kosdaq" | "dow" | "sp500" | "nasdaq" | "nasdaq100") => getJSON<IndexLanding>(`${BASE}/market/index-landing/${key}`),
  hotIssues: () => getJSON<HotIssueEdition>(`${BASE}/hot-issues/current`),
  hotIssueHeadlines: () => getJSON<HotIssueHeadlines>(`${BASE}/hot-issues/headlines`),
  hotIssueSlot: (day: string, hhmm: string) => getJSON<HotIssueEdition>(`${BASE}/hot-issues/${day}/${hhmm}`),
  movers: (market: "kr" | "us" = "kr") => getJSON<MoversEdition>(`${BASE}/movers/current${market === "us" ? "?market=us" : ""}`),
  moversSlot: (day: string, hhmm: string, market: "kr" | "us" = "kr") => getJSON<MoversEdition>(`${BASE}/movers/${market === "us" ? "us/" : ""}${day}/${hhmm}`),
  moverThemes: () => getJSON<{ themes: MoverThemeSummary[] }>(`${BASE}/movers/themes`),
  moverTheme: (slug: string) => getJSON<MoverTheme>(`${BASE}/movers/themes/${encodeURIComponent(slug)}`),
  moverForStock: (code: string) => getJSON<{ entry: MoverEntry | null }>(`${BASE}/movers/stock/${encodeURIComponent(code)}`),
  orderbook: (code: string) => getJSON<OrderBook>(`${BASE}/stock/${code}/orderbook`),
  balanceHistory: (code: string) => getJSON<BalanceHistory>(`${BASE}/stock/${code}/balance`),
  dailyPrices: (code: string, offset = 0, limit = 20) =>
    getJSON<DailyPricePage>(`${BASE}/stock/${code}/daily?offset=${offset}&limit=${limit}`),
  globalTop100: () => getJSONFresh<GlobalTop100Response>(`${BASE}/global-top100`),
  marketMap: (limit = 500, fresh = false, signal?: AbortSignal) =>
    getJSONFresh<MarketMapResponse>(
      `${BASE}/market/map?limit=${limit}&fresh=${fresh}`, signal
    ),
  kosdaqMap: (limit = 200, fresh = false, signal?: AbortSignal) =>
    getJSONFresh<MarketMapResponse>(
      `${BASE}/market/kosdaq-map?limit=${limit}&fresh=${fresh}`, signal
    ),
  scannerLeaders: (market: Exclude<ScannerStockMarket, "kospi">, signal: AbortSignal) =>
    getJSONFresh<{ basis?: "turnover" | "marcap"; items: ScannerStockQuote[] }>(`${BASE}/market/scanner-leaders?market=${market}`, signal),
  scannerRanges: (codes: string[], market: "kr" | "us", signal: AbortSignal) =>
    getJSONFresh<{ items: Record<string, ScannerStockRange> }>(
      `${BASE}/market/scanner-ranges?market=${market}&codes=${encodeURIComponent(codes.join(","))}`, signal,
    ),
  /** 20일/120일 등락률 for just the given codes — call with the rows actually on
   * screen (a ranking table's 50 or 20 codes), not a whole screened universe. */
  marketReturns: (codes: string[], market: "kr" | "us" = "kr") =>
    getJSON<{ items: Record<string, MarketReturns> }>(
      `${BASE}/market/returns?codes=${codes.join(",")}&market=${market}`
    ),
  sp500Map: (limit = 503, fresh = false) =>
    fresh ? getJSONFresh<MarketMapResponse>(`${BASE}/market/sp500-map?limit=${limit}&fresh=true`)
      : mapDelta(`${BASE}/market/sp500-map?limit=${limit}&fresh=false`),
  sp500Ranking: (limit = 100, signal?: AbortSignal) =>
    getJSONFresh<MarketMapResponse>(`${BASE}/market/sp500-map?limit=${limit}&fresh=false&ranked=true`, signal),
  nasdaq100Map: (limit = 103, fresh = false) =>
    fresh ? getJSONFresh<MarketMapResponse>(`${BASE}/market/nasdaq100-map?limit=${limit}&fresh=true`)
      : mapDelta(`${BASE}/market/nasdaq100-map?limit=${limit}&fresh=false`),
  /** NASDAQ Composite: the 500 largest NASDAQ listings. */
  nasdaqMap: (limit = 500, fresh = false, signal?: AbortSignal) =>
    fresh ? getJSONFresh<MarketMapResponse>(`${BASE}/market/nasdaq-map?limit=${limit}&fresh=true`, signal)
      : mapDelta(`${BASE}/market/nasdaq-map?limit=${limit}&fresh=false`),
  /** Dow Jones Industrial Average: its 30 names, sized by the Dow's price weight. */
  dowMap: (limit = 30, fresh = false, signal?: AbortSignal) =>
    fresh ? getJSONFresh<MarketMapResponse>(`${BASE}/market/dow-map?limit=${limit}&fresh=true`, signal)
      : mapDelta(`${BASE}/market/dow-map?limit=${limit}&fresh=false`),
  /** A visitor's own KOSPI/KOSDAQ selection (/my-heatmap), quoted live; codes outside
   * that market are dropped by the server. */
  customMap: (market: "kospi" | "kosdaq", codes: string[], signal?: AbortSignal) =>
    getJSONFresh<MarketMapResponse>(`${BASE}/market/custom-map?market=${market}&codes=${encodeURIComponent(codes.join(","))}`, signal),
  stockBoard: (market: "kospi" | "kosdaq" | "nasdaq", fresh = false) =>
    getJSONFresh<StockBoard>(`${BASE}/market/board?market=${market}&fresh=${fresh}`),
  /** The same board without its sparkline history — for a page that already has one.
   * Pair with `mergeBoardRefresh`. */
  stockBoardRefresh: (market: "kospi" | "kosdaq" | "nasdaq") =>
    getJSONFresh<StockBoardRefresh>(`${BASE}/market/board?market=${market}&slim=true`),
  /** One page of a market's cap ranking for the 종목정보 rail. Always re-fetched:
   *  the page polls it every 10s for live prices. */
  stockUniverse: (market: StockUniverseMarket, page = 1, size = 50, sector?: string, q?: string, sort: StockUniverseSort = "default") =>
    getJSONFresh<StockUniversePage>(
      `${BASE}/market/stock-list?market=${market}&page=${page}&size=${size}` +
        (sector ? `&sector=${encodeURIComponent(sector)}` : "") +
        (q ? `&q=${encodeURIComponent(q)}` : "") +
        (sort !== "default" ? `&sort=${sort}` : "")
    ),
  /** Korean-language coverage of a US company, from Naver's news search — the S&P 500
   *  counterpart to `news`, which reads finance.naver's per-code tab. */
  usNews: (code: string, limit = 15) =>
    getJSON<{ code: string; name: string; query: string; items: NewsItem[] }>(
      `${BASE}/us-stock/${encodeURIComponent(code)}/news?limit=${limit}`
    ),
  /** One news article's body, extracted server-side, for reading it inside the
   *  종목정보 panel. `paragraphs` is null when the outlet's page cannot be reduced to
   *  an article — a paywall or a script-built page — and the panel then offers the
   *  headline and an external link. */
  newsArticle: (link: string, signal?: AbortSignal) =>
    getJSON<{ paragraphs: string[] | null }>(
      `${BASE}/stock/news-article?link=${encodeURIComponent(link)}`,
      { signal },
    ),
  sectorMap: (code: string, limit = 40, signal?: AbortSignal) =>
    getJSON<SectorMap & { generated_at: string }>(`${BASE}/market/sector-map?code=${code}&limit=${limit}`, { signal }),
  sector: (code: string) => getJSON<SectorName>(`${BASE}/market/sector?code=${code}`),
  usSector: (code: string) => getJSON<UsSectorName>(`${BASE}/market/us-sector?code=${encodeURIComponent(code)}`),
  dramPrice: () => getJSON<DramPriceResponse>(`${BASE}/market/dram-price`),
  futures: () => getJSON<{ items: FuturesItem[] }>(`${BASE}/market/futures`),
  dramPriceHistory: (days = 400) =>
    getJSON<DramHistoryResponse>(`${BASE}/market/dram-price/history?days=${days}`),
  usSectorMap: (code: string, limit = 40, signal?: AbortSignal) =>
    getJSONFresh<UsSectorMap & { generated_at: string }>(
      `${BASE}/market/us-sector-map?code=${encodeURIComponent(code)}&limit=${limit}`, signal
    ),
  marketTicker: () => getJSONFresh<{ items: MarketTickerItem[] }>(`${BASE}/market/ticker`),
  /** Same items with only the last `tail` sparkline points; see useMarketTicker. */
  marketTickerTail: (tail: number) => getJSONFresh<{ items: MarketTickerTailItem[] }>(`${BASE}/market/ticker?tail=${tail}`),
  assetHistory: (asset: string) => getJSONFresh<AssetHistoryResponse>(`${BASE}/market/assets/${encodeURIComponent(asset)}/history`),
  seoulWeather: () =>
    getJSON<{ temperature: number; code: number; is_day: boolean }>(`${BASE}/market/weather`),
  indexHistory: (symbol: "KOSPI" | "KOSDAQ", years = 3) =>
    getJSON<{ symbol: string; points: IndicatorPoint[]; latest: IndicatorPoint }>(
      `${BASE}/market/index/${symbol}/history?years=${years}`
    ),
  board: (code: string, page = 1, fresh = false) =>
    getJSON<{ code: string; name: string; page: number; items: BoardPost[] }>(
      `${BASE}/stock/${code}/board?page=${page}&fresh=${fresh}`
    ),
  boardStream: (code: string, limit = 50, offset?: string | null, fresh = false, signal?: AbortSignal) =>
    getJSON<BoardStreamPage>(
      `${BASE}/stock/${encodeURIComponent(code)}/board/stream?limit=${limit}&fresh=${fresh}${offset ? `&offset=${encodeURIComponent(offset)}` : ""}`,
      { signal },
    ),
  /** Several stocks' boards in one request — see the endpoint's docstring for why the
   *  desk band cannot do this one code at a time. */
  stockDiscussions: (codes: string[], limit = 5) =>
    getJSONFresh<{ items: Record<string, StockDiscussionGroup> }>(
      `${BASE}/stock/discussions?codes=${encodeURIComponent(codes.join(","))}&limit=${limit}`
    ),
  boardDetail: (code: string, nid: string, signal?: AbortSignal) => getJSON<BoardDetail>(`${BASE}/stock/${code}/board/${nid}`, { signal }),
  boardComments: (code: string, nid: string, signal?: AbortSignal) =>
    getJSON<{ nid: string; items: BoardComment[]; count: number }>(
      `${BASE}/stock/${code}/board/${nid}/comments`,
      { signal },
    ),
  marketSparklines: (codes: string[], market: "kr" | "us" = "kr") =>
    getJSON<{ items: Record<string, MarketSparkline> }>(
      `${BASE}/market/sparklines?codes=${codes.join(",")}&market=${market}`
    ),
  indices: (fresh = false) =>
    getJSONFresh<{
      kospi: IndexQuote | null;
      kosdaq: IndexQuote | null;
      kospi_investor: MarketInvestorSummary | null;
      kosdaq_investor: MarketInvestorSummary | null;
    }>(`${BASE}/investor/indices?fresh=${fresh}`),
  investorSummary: () => getJSON<{ items: InvestorSummaryItem[] }>(`${BASE}/investor/summary`),
  weeklyForeignTop: () =>
    getJSON<{ buy: WeeklyForeignItem[]; sell: WeeklyForeignItem[] }>(`${BASE}/investor/weekly-foreign-top`),
  investorTrend: (code: string, days = 20) =>
    getJSON<{ code: string; name: string; records: InvestorTrendRecord[] }>(
      `${BASE}/investor/${code}?days=${days}`
    ),
  battle: () => getJSON<{ samsung: BattleSide; skhynix: BattleSide }>(`${BASE}/battle/status`),
  exchangeRate: () => getJSON<ExchangeRate>(`${BASE}/battle/exchange`),
  cheerComments: () =>
    getJSON<{ items: CheerComment[]; counts: { samsung: number; skhynix: number } }>(`${BASE}/battle/comments`),
  postCheerComment: (side: CheerSide, username: string, text: string) =>
    postJSON<CheerComment>(`${BASE}/battle/comments`, { side, username, text }),
  globalTop20: () => getJSON<{ items: GlobalTop20Item[] }>(`${BASE}/battle/global-top20`),
  companyDetail: (path: string, lang: string = "ko") =>
    getJSON<{ description: string }>(
      `${BASE}/battle/global-top20/detail?path=${encodeURIComponent(path)}&lang=${lang}`
    ),
  translate: (texts: string[]) =>
    postJSON<{ translations: string[] }>(`${BASE}/translate`, { texts }),
  translateToKorean: (texts: string[]) =>
    postJSON<{ translations: string[] }>(`${BASE}/translate`, {
      texts,
      target_lang: "ko",
    }),
  fightStatus: (codeA: string, codeB: string) =>
    getJSON<{ a: GlobalTop20Item; b: GlobalTop20Item }>(
      `${BASE}/fight/status?a=${encodeURIComponent(codeA)}&b=${encodeURIComponent(codeB)}`
    ),
  fightComments: (codeA: string, codeB: string) =>
    getJSON<{ items: FightComment[]; counts: Record<string, number> }>(
      `${BASE}/fight/comments?a=${encodeURIComponent(codeA)}&b=${encodeURIComponent(codeB)}`
    ),
  postFightComment: (companyCode: string, username: string, text: string) =>
    postJSON<FightComment>(`${BASE}/fight/comments`, { company_code: companyCode, username, text }),
  fightNews: (code: string, name: string, lang: string = "ko", limit: number = 6) =>
    getJSON<{ items: CompanyNewsItem[] }>(
      `${BASE}/fight/news?code=${encodeURIComponent(code)}&name=${encodeURIComponent(name)}&lang=${lang}&limit=${limit}`
    ),
  fightArticle: (link: string, code: string, lang: string = "ko") =>
    getJSON<{ paragraphs: string[] | null }>(
      `${BASE}/fight/news/article?link=${encodeURIComponent(link)}&code=${encodeURIComponent(code)}&lang=${lang}`
    ),
  companyComments: (code: string, limit = 200) =>
    getJSON<{ items: FightComment[]; count: number }>(
      `${BASE}/fight/company-comments?code=${encodeURIComponent(code)}&limit=${limit}`
    ),
  usStockQuote: (code: string, signal?: AbortSignal) => getJSONFresh<UsStockQuote>(`${BASE}/us-stock/${code}/quote`, signal),
  usHistory: (code: string, years = 3) =>
    getJSON<{ code: string; name: string; points: OhlcvPoint[] }>(
      `${BASE}/us-stock/${encodeURIComponent(code)}/history?years=${years}`
    ),
  usStockIndicators: (code: string, years = 3, signal?: AbortSignal) =>
    getJSON<{ code: string; name: string; points: IndicatorPoint[]; latest: IndicatorPoint }>(
      `${BASE}/us-stock/${code}/indicators?years=${years}`, { signal }
    ),
  usDailyPrices: (code: string, offset = 0, limit = 20) =>
    getJSON<DailyPricePage>(`${BASE}/us-stock/${code}/daily?offset=${offset}&limit=${limit}`),
  globalIndices: () => getJSONFresh<{ items: GlobalIndexWidget[] }>(`${BASE}/global/indices`),
  nasdaqFutures: () => getJSONFresh<NasdaqFuturesQuotes>(`${BASE}/global/nasdaq-futures`),
  kospiNight: () => getJSONFresh<KospiNightQuote>(`${BASE}/global/kospi-night`),
  kospiFutures: () => getJSONFresh<KospiNightQuote>(`${BASE}/global/kospi-futures`),
  treasuryHeadlines: () => getJSONFresh<{ items: TreasuryHeadline[]; source: string }>(`${BASE}/global/treasuries/quotes`),
  globalEnrichment: (code: string, lang: string = "ko", signal?: AbortSignal) =>
    getJSON<GlobalEnrichment>(`${BASE}/global/${code}/enrichment?lang=${lang}`, { signal }),
  globalDiscussion: (code: string, limit = 10, offset?: string | null, discussionType: "foreignStock" | "foreignEtf" = "foreignStock") =>
    getJSON<GlobalDiscussionPage>(
      `${BASE}/global/${code}/discussion?limit=${limit}&discussion_type=${discussionType}${offset ? `&offset=${encodeURIComponent(offset)}` : ""}`
    ),
  /** A US listing's 종목토론 from Toss's board. Same response shape as
   *  `globalDiscussion`, which is what lets the backend fall back to Naver's 해외종목
   *  토론방 for a ticker Toss does not list without the caller noticing. */
  tossDiscussion: (code: string, limit = 10, offset?: string | null) =>
    getJSON<GlobalDiscussionPage>(
      `${BASE}/global/${encodeURIComponent(code)}/toss-discussion?limit=${limit}${offset ? `&offset=${encodeURIComponent(offset)}` : ""}`
    ),
  /** Korean-language news for a US listing, from Toss. Paged at the source, so `page`
   *  really does advance — unlike the Naver-search path, which answers one block. */
  tossNews: (code: string, limit = 12, page = 1) =>
    getJSON<{ items: TossNewsItem[]; has_next: boolean }>(
      `${BASE}/global/${encodeURIComponent(code)}/toss-news?limit=${limit}&page=${page}`
    ),
  tossNewsArticle: (id: string, signal?: AbortSignal) =>
    getJSON<TossNewsArticle>(
      `${BASE}/global/toss-news-article?id=${encodeURIComponent(id)}`,
      { signal },
    ),
  predictionDates: (limit = 30) =>
    getJSON<{ items: PredictionDateOption[] }>(`${BASE}/prediction/dates?limit=${limit}`),
  // `date` is the 예측일자 (the session being predicted), which is what the page's
  // date navigator moves through — a reader picks which day's forecast to look at,
  // not which day it was computed on.
  predictions: (date?: string | null, market?: string | null) => {
    const params = new URLSearchParams();
    if (date) params.set("date", date);
    if (market) params.set("market", market);
    const query = params.toString();
    return getJSON<PredictionDay>(`${BASE}/prediction${query ? `?${query}` : ""}`);
  },
  predictionHistory: (code: string, limit = 20) =>
    getJSON<{
      code: string;
      name: string;
      items: PredictionItem[];
      accuracy: AccuracyWindows | null;
    }>(`${BASE}/prediction/stock/${encodeURIComponent(code)}?limit=${limit}`),
  premarketForecasts: (scope: PremarketScope, signal: AbortSignal) =>
    getJSON<{ server_now: number; groups: PremarketGroup[] }>(`${BASE}/prediction/premarket?scope=${scope}`, {
      cache: "no-store", signal,
    }),
  predictionSession: (code: string, market: PremarketMarket, date: string, signal: AbortSignal) =>
    getJSON<PredictionItem>(
      `${BASE}/prediction/stock/${encodeURIComponent(code)}/session?market=${market}&date=${date}`,
      { signal },
    ),
  predictionAccuracy: () => getJSON<PredictionAccuracy>(`${BASE}/prediction/accuracy`),
  predictionGradingMatrix: (market?: string | null, limit = 20, signal?: AbortSignal) => {
    const params = new URLSearchParams();
    if (market) params.set("market", market);
    params.set("limit", String(limit));
    return getJSON<GradingMatrixResponse>(`${BASE}/prediction/grading-matrix?${params.toString()}`, { signal });
  },
};
