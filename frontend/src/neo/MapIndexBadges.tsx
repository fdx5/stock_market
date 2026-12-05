import { Link } from "../router";
import { useMarketIndices } from "../useMarketIndices";
import { useMarketTicker } from "../useMarketTicker";

type Chip = { key: string; name: string; to: string; price?: number | null; change?: number | null; us?: boolean };

/** KOSPI·KOSDAQ·DOW·NASDAQ, same sources as the header pulse belt. US maps list the US indices first. */
export default function MapIndexBadges({ usFirst = false }: { usFirst?: boolean }) {
  const { kospi, kosdaq } = useMarketIndices();
  const ticker = useMarketTicker();
  const quote = (symbol: string) => ticker.find(item => item.symbol === symbol);
  const kr: Chip[] = [
    { key: "kospi", name: "KOSPI", to: "/kospi", price: kospi?.close, change: kospi?.change_pct },
    { key: "kosdaq", name: "KOSDAQ", to: "/kosdaq", price: kosdaq?.close, change: kosdaq?.change_pct },
  ];
  const us: Chip[] = [
    { key: "dow", name: "DOW", to: "/dow", price: quote("^DJI")?.price, change: quote("^DJI")?.change_pct, us: true },
    { key: "nasdaq", name: "NASDAQ", to: "/nasdaq", price: quote("^IXIC")?.price, change: quote("^IXIC")?.change_pct, us: true },
  ];
  return <>{(usFirst ? [...us, ...kr] : [...kr, ...us]).map(chip => {
    const c = chip.change;
    const tone = c == null ? "flat" : c > 0 ? "up" : c < 0 ? "down" : "flat";
    const price = chip.price != null && Number.isFinite(chip.price) && chip.price > 0
      ? chip.price.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : "—";
    return <Link key={chip.key} to={chip.to} className={`ng-map-index is-${tone}`} data-quote={chip.us ? "us" : "kr"}>
      <span>{chip.name}</span>
      <strong>{price}</strong>
      <b>{c != null ? `${c > 0 ? "+" : c < 0 ? "−" : ""}${Math.abs(c).toFixed(2)}%` : "—"}</b>
    </Link>;
  })}</>;
}
