import type { ExtendedHours } from "../api/client";
import { useT } from "../i18n/LanguageContext";
import { pct } from "../mapTile";

/** Korean label of an extended-hours print: which venue and which window. */
export function extendedLabel(quote: ExtendedHours): string {
  if (quote.extended_venue === "KRX") return "시간외 단일가";
  const window = quote.session === "pre" ? "프리마켓" : quote.session === "overnight" ? "야간거래" : "애프터마켓";
  return quote.extended_venue === "NXT" ? `NXT ${window}` : window;
}

/** True when the headline price is the extended print and the regular close rides beside it. */
export function headlineIsExtended(quote: ExtendedHours): boolean {
  return !!quote.extended_headline && quote.regular_close != null;
}

export function formatExtendedPrice(quote: ExtendedHours, price: number): string {
  return quote.extended_venue
    ? `${Math.round(price).toLocaleString("ko-KR")}원`
    : `$${price.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

/** The extended-hours line under a regular-session price.
 *
 * Site convention (2026-12-03, as on Naver, Yahoo and Google): the headline price and
 * change are always the regular session (KRX 15:30 / US 16:00 close against the
 * previous regular close). A print struck after or before it — NXT pre/after market,
 * the KRX after-hours single price, US pre/post market — is shown here, on its own
 * labelled line, with its move measured against that regular close. Before this, the
 * after-hours print replaced the headline, so a stock that closed up on KRX could read
 * as a faller all evening.
 *
 * Renders nothing when there is no extended print, so any card can mount it. */
export default function SessionSplit({ quote, className = "" }: { quote: ExtendedHours; className?: string }) {
  const t = useT();
  const { extended_price, extended_change_pct } = quote;
  if (headlineIsExtended(quote)) {
    // The headline is already the price trading now; show the regular session beside it.
    const regularPct = quote.regular_change_pct;
    return (
      <span className={`session-split${className ? ` ${className}` : ""}`} title={t("가격·등락률은 시간외(NXT·프리/애프터) 실시간 시세이며, 정규장 종가를 함께 표시합니다.")}>
        <span className="session-split-leg">
          <span className="session-split-label">{t("정규장 종가")}</span>{" "}
          <span className="session-split-price">{formatExtendedPrice(quote, quote.regular_close!)}</span>
          {regularPct != null && <>{" "}<b data-dir={regularPct > 0 ? "up" : regularPct < 0 ? "down" : "flat"}>{pct(regularPct)}</b></>}
        </span>
      </span>
    );
  }
  if (extended_price == null || extended_change_pct == null) return null;

  return (
    <span className={`session-split${className ? ` ${className}` : ""}`} title={t("가격·등락률은 정규장 종가 기준이며, 시간외 시세는 정규장 종가 대비입니다.")}>
      <span className="session-split-leg">
        <span className="session-split-label">{t(extendedLabel(quote))}</span>{" "}
        <span className="session-split-price">{formatExtendedPrice(quote, extended_price)}</span>{" "}
        <b data-dir={extended_change_pct > 0 ? "up" : extended_change_pct < 0 ? "down" : "flat"}>{pct(extended_change_pct)}</b>
      </span>
    </span>
  );
}
