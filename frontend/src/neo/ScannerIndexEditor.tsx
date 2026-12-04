import { useEffect, useId, useRef, useState, type RefObject } from "react";
import { useLanguage } from "../i18n/LanguageContext";
import NeoIcon from "./NeoIcon";
import type { AtlasMarket } from "./useAtlasMiniMaps";
import { shownIndices, type ScannerIndexPreferences } from "./scannerIndexPreferences";

const LABEL: Record<AtlasMarket, { name: string; ko: string; en: string; region: string }> = {
  kospi: { name: "KOSPI", ko: "코스피", en: "Korea large caps", region: "KR" },
  kosdaq: { name: "KOSDAQ", ko: "코스닥", en: "Korea growth", region: "KR" },
  nasdaq: { name: "NASDAQ", ko: "나스닥", en: "US growth", region: "US" },
  dow: { name: "DOW", ko: "다우", en: "US blue chips", region: "US" },
};

type Props = {
  value: ScannerIndexPreferences;
  customized: boolean;
  onSave: (value: ScannerIndexPreferences | null) => void;
  onClose: () => void;
  returnFocus: RefObject<HTMLButtonElement>;
};

/** Pick which indices the scanner shows and their priority; the top shown one opens first. */
export default function ScannerIndexEditor({ value, customized, onSave, onClose, returnFocus }: Props) {
  const { lang } = useLanguage();
  const L = (ko: string, en: string) => lang === "ko" ? ko : en;
  const titleId = useId();
  const dialogRef = useRef<HTMLDialogElement>(null);
  const [draft, setDraft] = useState<ScannerIndexPreferences>(() => ({ order: [...value.order], hidden: [...value.hidden] }));
  const [dragging, setDragging] = useState<AtlasMarket | null>(null);
  const [notice, setNotice] = useState("");
  const shown = shownIndices(draft);
  const first = shown[0];
  const changed = draft.order.join() !== value.order.join() || [...draft.hidden].sort().join() !== [...value.hidden].sort().join();

  useEffect(() => {
    const dialog = dialogRef.current;
    dialog?.showModal();
    return () => {
      if (dialog?.open) dialog.close();
      returnFocus.current?.focus({ preventScroll: true });
    };
  }, [returnFocus]);

  const move = (market: AtlasMarket, to: number) => setDraft(current => {
    const order = current.order.filter(item => item !== market);
    order.splice(Math.max(0, Math.min(order.length, to)), 0, market);
    return { ...current, order };
  });
  const toggle = (market: AtlasMarket) => {
    if (draft.hidden.includes(market)) {
      setDraft({ ...draft, hidden: draft.hidden.filter(item => item !== market) });
      setNotice("");
    } else if (shown.length <= 1) {
      setNotice(L("최소 1개 지수는 선택되어 있어야 합니다.", "Keep at least one index selected."));
    } else {
      setDraft({ ...draft, hidden: [...draft.hidden, market] });
      setNotice("");
    }
  };

  return <dialog className="sc-pin-dialog sc-index-dialog" ref={dialogRef} aria-labelledby={titleId}
    onCancel={event => { event.preventDefault(); onClose(); }} onClick={event => { if (event.target === event.currentTarget) onClose(); }}>
    <div className="sc-pin-editor">
      <header className="sc-pin-dialog-head">
        <div><span>MARKET SCANNER</span><h3 id={titleId}>{L("지수 편집", "Edit indices")}</h3></div>
        <button className="sc-pin-icon-button" type="button" onClick={onClose} aria-label={L("닫기", "Close")}><NeoIcon name="close" /></button>
      </header>
      <div className="sc-pin-dialog-body">
        <p className="sc-index-hint">{L("보고 싶은 지수를 켜고, 끌어서 또는 화살표로 순서를 바꾸세요. 맨 위 지수가 첫 화면에 열립니다.", "Turn indices on or off and drag or use the arrows to reorder. The top index opens first.")}</p>
        <ol className="sc-index-list" aria-label={L("지수 우선순위", "Index priority")}>
          {draft.order.map((market, index) => {
            const on = !draft.hidden.includes(market), label = LABEL[market];
            const locked = on && shown.length <= 1;
            return <li key={market} className={`sc-index-row${on ? "" : " is-off"}${dragging === market ? " is-dragging" : ""}`}
              draggable onDragStart={event => { setDragging(market); event.dataTransfer.effectAllowed = "move"; event.dataTransfer.setData("text/plain", market); }}
              onDragEnd={() => setDragging(null)}
              onDragOver={event => { event.preventDefault(); if (dragging && dragging !== market) move(dragging, index); }}
              onDrop={event => { event.preventDefault(); setDragging(null); }}>
              <span className="sc-index-grip" aria-hidden="true">⠿</span>
              <b className="sc-index-rank">{index + 1}</b>
              <span className="sc-index-name"><strong>{label.name}</strong><small>{L(label.ko, label.en)} · {label.region}</small></span>
              {market === first && <em className="sc-index-first">{L("첫 화면", "Opens first")}</em>}
              <span className="sc-index-move-buttons">
                <button type="button" className="sc-pin-icon-button" disabled={index === 0} onClick={() => move(market, index - 1)} aria-label={L(`${label.name} 위로`, `Move ${label.name} up`)}><NeoIcon name="chevron" /></button>
                <button type="button" className="sc-pin-icon-button is-down" disabled={index === draft.order.length - 1} onClick={() => move(market, index + 1)} aria-label={L(`${label.name} 아래로`, `Move ${label.name} down`)}><NeoIcon name="chevron" /></button>
              </span>
              <button type="button" role="switch" className="sc-index-switch" aria-checked={on} aria-disabled={locked || undefined}
                title={locked ? L("최소 1개 지수는 선택되어 있어야 합니다.", "Keep at least one index selected.") : undefined}
                aria-label={L(`${label.name} 표시`, `Show ${label.name}`)} onClick={() => toggle(market)}><i /></button>
            </li>;
          })}
        </ol>
        <p className="sc-pin-editor-note" role="status">{notice || L(`${shown.length}개 표시 중 · 최소 1개`, `${shown.length} shown · at least 1`)}</p>
      </div>
      <footer className="sc-pin-dialog-foot">
        {customized && <button type="button" className="sc-pin-reset" onClick={() => onSave(null)}>{L("기본값 복원", "Restore defaults")}</button>}
        <button type="button" className="sc-pin-save" onClick={() => onSave(draft)} disabled={!changed}>{L("저장", "Save")}</button>
      </footer>
    </div>
  </dialog>;
}
