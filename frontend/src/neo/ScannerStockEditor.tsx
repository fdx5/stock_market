import { useEffect, useId, useRef, useState, type RefObject } from "react";
import { api, type ScannerStockMarket } from "../api/client";
import StockLogo from "../components/StockLogo";
import { useLanguage } from "../i18n/LanguageContext";
import NeoIcon from "./NeoIcon";
import { SCANNER_CARD_LIMIT, validScannerCode, type ScannerStock } from "./scannerStockPreferences";

type Props = {
  market: ScannerStockMarket;
  marketTitle: string;
  stocks: readonly ScannerStock[];
  suggestions: readonly ScannerStock[];
  customized: boolean;
  onSave: (stocks: ScannerStock[] | null) => void;
  onClose: () => void;
  returnFocus: RefObject<HTMLButtonElement>;
};

export default function ScannerStockEditor({ market, marketTitle, stocks, suggestions, customized, onSave, onClose, returnFocus }: Props) {
  const { lang } = useLanguage();
  const L = (ko: string, en: string) => lang === "ko" ? ko : en;
  const titleId = useId();
  const dialogRef = useRef<HTMLDialogElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const [original] = useState(() => [...stocks]);
  const [draft, setDraft] = useState(original);
  const [query, setQuery] = useState("");
  const [result, setResult] = useState<{ term: string; items: ScannerStock[]; error?: boolean } | null>(null);
  const term = query.trim();
  const full = draft.length >= SCANNER_CARD_LIMIT;
  const changed = draft.length !== original.length || draft.some((stock, index) => stock.code !== original[index]?.code);
  const selected = new Set(draft.map(stock => stock.code));
  const candidates = term ? result?.term === term ? result.items : [] : suggestions;
  const unique = new Map<string, ScannerStock>();
  for (const { code, name } of candidates) {
    if (validScannerCode(code, market) && !unique.has(code)) unique.set(code, { code, name });
  }
  const available = [...unique.values()].filter(stock => !selected.has(stock.code)).slice(0, 7);

  useEffect(() => {
    const dialog = dialogRef.current;
    dialog?.showModal();
    return () => {
      if (dialog?.open) dialog.close();
      returnFocus.current?.focus({ preventScroll: true });
    };
  }, [returnFocus]);

  useEffect(() => {
    if (!term) return;
    const controller = new AbortController();
    const debounce = window.setTimeout(() => {
      api.scannerStockSearch(market, term, controller.signal).then(items => {
        if (!controller.signal.aborted) setResult({ term, items });
      }).catch(() => {
        if (!controller.signal.aborted) setResult({ term, items: [], error: true });
      });
    }, 220);
    return () => { controller.abort(); window.clearTimeout(debounce); };
  }, [market, term]);

  function addStock(stock: ScannerStock) {
    setDraft(current => current.length < SCANNER_CARD_LIMIT && !current.some(item => item.code === stock.code)
      ? [...current, stock] : current);
    setQuery("");
    searchRef.current?.focus({ preventScroll: true });
  }

  const choices = <div className="sc-pin-choices">
    {full && <p className="sc-pin-editor-note" role="status">{L("12개가 찼습니다. 한 종목을 제거하면 추가할 수 있습니다.", "All 12 slots are used. Remove a stock to add another.")}</p>}
    {!!available.length && <ul className="sc-pin-search-results" aria-label={term ? L("검색 결과", "Search results") : L("종목 제안", "Suggested stocks")}>
      {available.map(stock => <li key={stock.code}>
        <button type="button" disabled={full} aria-label={L(`${stock.name} 추가`, `Add ${stock.name}`)} onClick={() => addStock(stock)}>
          <StockLogo code={stock.code} name={stock.name} className="sc-pin-result-logo" />
          <span>{stock.name}</span>
          <b aria-hidden="true">＋</b>
        </button>
      </li>)}
    </ul>}
    {term && !available.length && <p className="sc-pin-editor-note" role="status">
      {result?.term !== term ? L("검색 중…", "Searching…")
        : result.error ? L("검색에 실패했습니다. 다시 입력해 주세요.", "Search is unavailable. Try another query.")
          : L("추가할 수 있는 종목이 없습니다.", "No matching stocks to add.")}
    </p>}
  </div>;

  return <dialog className="sc-pin-dialog" ref={dialogRef} aria-labelledby={titleId}
    onCancel={event => { event.preventDefault(); onClose(); }} onClick={event => { if (event.target === event.currentTarget) onClose(); }}>
    <div className="sc-pin-editor">
      <header className="sc-pin-dialog-head">
        <div><span>{marketTitle}</span><h3 id={titleId}>{L("종목 카드 편집", "Edit stock cards")}</h3></div>
        <button className="sc-pin-icon-button" type="button" onClick={onClose} aria-label={L("닫기", "Close")}><NeoIcon name="close" /></button>
      </header>
      <label className="sc-pin-search">
        <NeoIcon name="search" />
        <input ref={searchRef} type="search" inputMode="search" maxLength={40} autoComplete="off" value={query}
          aria-label={L("종목명 또는 코드 검색", "Search by company or ticker")}
          placeholder={L("종목명 또는 코드 검색", "Search by company or ticker")}
          onChange={event => { setQuery(event.target.value); setResult(null); }} />
      </label>

      <div className="sc-pin-dialog-body">
        {term && choices}
        <div className="sc-pin-editor-label">
          <h4>{L("표시할 종목", "Displayed stocks")}</h4>
          <span role="status"><b>{draft.length}</b> / {SCANNER_CARD_LIMIT}</span>
        </div>
        {draft.length ? <ul className="sc-pin-draft">{draft.map(stock => <li key={stock.code}>
          <span title={stock.name}>{stock.name}</span>
          <button type="button" className="sc-pin-icon-button" aria-label={L(`${stock.name} 제거`, `Remove ${stock.name}`)}
            onClick={() => setDraft(items => items.filter(item => item.code !== stock.code))}><NeoIcon name="close" /></button>
        </li>)}</ul> : <p className="sc-pin-editor-note">{L("아래에서 종목을 찾아 추가하세요.", "Search below to add a stock.")}</p>}
        {!term && choices}
      </div>

      <footer className="sc-pin-dialog-foot">
        {customized && <button type="button" className="sc-pin-reset" onClick={() => onSave(null)}>{L("기본값 복원", "Restore defaults")}</button>}
        <button type="button" className="sc-pin-save" onClick={() => onSave(draft)} disabled={!changed}>{L("저장", "Save")}</button>
      </footer>
    </div>
  </dialog>;
}
