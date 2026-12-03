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
}: {
  session: MarketSession | undefined;
  compact?: boolean;
}) {
  const t = useT();
  if (session !== "pre" && session !== "post") return null;

  const label = session === "pre" ? t("프리마켓 진행 중") : t("애프터마켓 진행 중");
  return (
    <span className={`session-badge is-${session} ${compact ? "is-compact" : ""}`} title={t("가격·등락률은 정규장 종가 기준이며, 시간외 시세는 따로 표시합니다.")}>
      <span className="session-badge-dot" aria-hidden="true" />
      {compact ? (session === "pre" ? "PRE" : "AFT") : `${label} · ${t("가격은 정규장 기준")}`}
    </span>
  );
}

/** A compact extended-hours chip for cards too small for a SessionSplit line:
 * "AFT +0.40%" beside the regular price. */
export function ExtendedChip({ quote }: { quote: ExtendedHours }) {
  const t = useT();
  if (quote.extended_change_pct == null || quote.extended_price == null) return null;
  const tag = quote.extended_venue === "KRX" ? t("시간외") : quote.session === "pre" ? "PRE" : "AFT";
  return (
    <span className={`session-badge is-compact is-${quote.session}`} title={t("시간외 시세 (정규장 종가 대비)")}>
      {tag} <b data-dir={quote.extended_change_pct > 0 ? "up" : quote.extended_change_pct < 0 ? "down" : "flat"}>{pct(quote.extended_change_pct)}</b>
    </span>
  );
}
