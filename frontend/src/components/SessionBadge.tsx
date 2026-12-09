import type { ExtendedHours, MarketSession } from "../api/client";
import { useT } from "../i18n/LanguageContext";
import { pct } from "../mapTile";

/** Says that an extended session is trading now, next to prices that stay regular.
 *
 * Every price on this site is the regular-session price (see SessionSplit); this
 * badge only tells the reader that a pre/post session is under way and that the
 * extended prints are shown separately. Renders nothing during regular hours. */
export default function SessionBadge({
  session,
  compact = false,
  premarketTiles = false,
}: {
  session: MarketSession | undefined;
  compact?: boolean;
  /** US maps in the pre-market window: the tiles are the pre-market move (Finviz). */
  premarketTiles?: boolean;
}) {
  const t = useT();
  if (session !== "pre" && session !== "post" && session !== "overnight") return null;

  const label = session === "pre" ? t("프리마켓 진행 중") : session === "overnight" ? t("야간거래 진행 중") : t("애프터마켓 진행 중");
  // US prices stay on the regular close (2026-12-07); pre/after-market prints are shown
  // apart, on their own labelled line.
  if (premarketTiles && session === "pre") {
    return (
      <span className={`session-badge is-pre ${compact ? "is-compact" : ""}`} title={t("프리마켓 시간에는 타일 등락률이 프리마켓 시세(전일 종가 대비)입니다. 거래 없는 종목은 0%입니다.")}>
        <span className="session-badge-dot" aria-hidden="true" />
        {compact ? "PRE" : `${label} · ${t("프리마켓 등락률")}`}
      </span>
    );
  }
  return (
    <span className={`session-badge is-${session} ${compact ? "is-compact" : ""}`} title={t("가격·등락률은 정규장 종가 기준이며, 시간외 시세는 따로 표시합니다.")}>
      <span className="session-badge-dot" aria-hidden="true" />
      {compact ? (session === "pre" ? "PRE" : session === "overnight" ? "NGT" : "AFT") : `${label} · ${t("정규장 종가 기준")}`}
    </span>
  );
}

/** A compact extended-hours chip for cards too small for a SessionSplit line:
 * "AFT +0.40%" beside the regular price. */
export function ExtendedChip({ quote }: { quote: ExtendedHours }) {
  const t = useT();
  if (quote.extended_change_pct == null || quote.extended_price == null) return null;
  const tag = quote.extended_venue === "KRX" ? t("시간외") : quote.session === "pre" ? "PRE" : "AFT";
  if (quote.extended_headline) {
    // The price beside it is already this print; the chip only names the session.
    return <span className={`session-badge is-compact is-${quote.session}`} title={t(quote.extended_venue ? "시간외 실시간 시세 (전일 종가 대비)" : "시간외 실시간 시세 (정규장 종가 대비)")}>{tag}</span>;
  }
  return (
    <span className={`session-badge is-compact is-${quote.session}`} title={t("시간외 시세 (정규장 종가 대비)")}>
      {tag} <b data-dir={quote.extended_change_pct > 0 ? "up" : quote.extended_change_pct < 0 ? "down" : "flat"}>{pct(quote.extended_change_pct)}</b>
    </span>
  );
}
