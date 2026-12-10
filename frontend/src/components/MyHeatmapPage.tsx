import { ChangeEvent, KeyboardEvent, ReactNode, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { api, MarketMapItem, MarketMapResponse, MarketSession, StockSearchResult } from "../api/client";
import { useLanguage } from "../i18n/LanguageContext";
import { pct } from "../mapTile";
import { startVisibilityAwareInterval } from "../pollVisibility";
import {
  HEATMAP_INDICES, HeatmapIndex, HeatmapLibrary, HeatmapStock, MAX_HEATMAPS, MAX_NAME, MAX_STOCKS, MyHeatmap,
  defaultName, exportFileName, exportText, indexInfo, loadLibrary, mergeLibraries, newId, parseImport, saveLibrary,
} from "../myHeatmap/store";
import { flushSync, reportVisit, scheduleSync } from "../myHeatmap/telemetry";
import MarketMapPage from "./MarketMapPage";
import StockLogo from "./StockLogo";
import "../neo/myHeatmap.css";

/** Each index's own map feed: the browse list for the picker, and for US indices
 * also the live quotes (a US feed already quotes the whole index). The limits are the
 * ones the index maps request, so these reads share the server's warm caches. */
const UNIVERSE: Record<HeatmapIndex, () => Promise<MarketMapResponse>> = {
  kospi: () => api.marketMap(500),
  kosdaq: () => api.kosdaqMap(200),
  sp500: () => api.sp500Map(503),
  nasdaq: () => api.nasdaqMap(500),
  nasdaq100: () => api.nasdaq100Map(103),
  dow: () => api.dowMap(30),
};
const US_REFRESH_MS = 10_000;
const KR_REFRESH_MS = 20_000;
const RESULT_PAGE = 40;

interface Universe {
  index: HeatmapIndex;
  items: MarketMapItem[];
  generatedAt: string | null;
  session?: MarketSession;
  error: boolean;
}

type Undo = { message: string; library: HeatmapLibrary };

function Svg({ d, className }: { d: string; className?: string }) {
  return <svg className={`mh-svg ${className ?? ""}`} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={d} /></svg>;
}
const ICON = {
  plus: "M12 5v14M5 12h14",
  check: "m5 12.5 4.5 4.5L19 7",
  close: "M6 6l12 12M18 6 6 18",
  edit: "M4 20h4L19 9l-4-4L4 16v4ZM13.5 6.5l4 4",
  trash: "M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3",
  download: "M12 4v11m-5-5 5 5 5-5M5 20h14",
  upload: "M12 20V9m-5 5 5-5 5 5M5 4h14",
  search: "M11 18a7 7 0 1 0 0-14 7 7 0 0 0 0 14Zm5-2 4 4",
  sliders: "M4 7h10M18 7h2M4 17h4M12 17h8M14 4v6M8 14v6",
};

const changeClass = (value: number | undefined) => value == null || !Number.isFinite(value) ? "" : value > 0 ? "is-up" : value < 0 ? "is-down" : "is-flat";

export default function MyHeatmapPage() {
  const { lang } = useLanguage();
  const L = (ko: string, en: string) => lang === "ko" ? ko : en;

  // ── Library (localStorage) ──────────────────────────────────────────────────
  const [library, setLibrary] = useState<HeatmapLibrary>(() => loadLibrary());
  const [storageFailed, setStorageFailed] = useState(false);
  useEffect(() => { setStorageFailed(!saveLibrary(library)); scheduleSync(library); }, [library]);
  // One anonymous visit record per page entry, and any queued save sent before the tab goes away.
  useEffect(() => { reportVisit(library.heatmaps.length); }, []);
  useEffect(() => {
    const hidden = () => { if (document.visibilityState === "hidden") flushSync(); };
    window.addEventListener("pagehide", flushSync);
    document.addEventListener("visibilitychange", hidden);
    return () => { flushSync(); window.removeEventListener("pagehide", flushSync); document.removeEventListener("visibilitychange", hidden); };
  }, []);
  // Another tab editing the same heatmaps: take its version rather than overwrite it.
  useEffect(() => {
    const sync = (event: StorageEvent) => { if (event.key === "kstock.myHeatmaps.v1") setLibrary(loadLibrary()); };
    window.addEventListener("storage", sync);
    return () => window.removeEventListener("storage", sync);
  }, []);
  const active = library.heatmaps.find(h => h.id === library.activeId) ?? null;
  const info = active ? indexInfo(active.index) : null;
  const market = info?.market ?? "kr";

  const [undo, setUndo] = useState<Undo | null>(null);
  const undoTimer = useRef<number>();
  const remember = useCallback((message: string, previous: HeatmapLibrary) => {
    window.clearTimeout(undoTimer.current);
    setUndo({ message, library: previous });
    undoTimer.current = window.setTimeout(() => setUndo(null), 7000);
  }, []);
  useEffect(() => () => window.clearTimeout(undoTimer.current), []);

  const updateActive = useCallback((change: (heatmap: MyHeatmap) => MyHeatmap) => {
    setLibrary(current => ({
      ...current,
      heatmaps: current.heatmaps.map(h => h.id === current.activeId ? { ...change(h), updatedAt: new Date().toISOString() } : h),
    }));
  }, []);

  // ── Creating, renaming, deleting heatmaps ──────────────────────────────────
  const [creating, setCreating] = useState(false);
  const [editorOpen, setEditorOpen] = useState(false);
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState("");
  const [notice, setNotice] = useState<string | null>(null);

  const createHeatmap = (index: HeatmapIndex) => {
    if (library.heatmaps.length >= MAX_HEATMAPS) {
      setNotice(L(`히트맵은 최대 ${MAX_HEATMAPS}개까지 만들 수 있습니다.`, `Up to ${MAX_HEATMAPS} heatmaps.`));
      return;
    }
    const now = new Date().toISOString();
    const heatmap: MyHeatmap = { id: newId(), name: defaultName(index, library.heatmaps, lang), index, stocks: [], createdAt: now, updatedAt: now };
    setLibrary(current => ({ ...current, heatmaps: [...current.heatmaps, heatmap], activeId: heatmap.id }));
    setCreating(false);
    setEditorOpen(true);
    setQuery("");
    setSector(null);
  };

  const selectHeatmap = (id: string) => {
    if (id === library.activeId) {
      startRename(id);
      return;
    }
    setLibrary(current => ({ ...current, activeId: id }));
    setRenamingId(null);
    setQuery("");
    setSector(null);
  };

  const startRename = (id: string) => {
    const heatmap = library.heatmaps.find(h => h.id === id);
    if (!heatmap) return;
    setRenamingId(id);
    setRenameDraft(heatmap.name);
  };
  const commitRename = () => {
    if (!renamingId) return;
    const name = renameDraft.replace(/\s+/g, " ").trim().slice(0, MAX_NAME);
    if (name) {
      setLibrary(current => ({
        ...current,
        heatmaps: current.heatmaps.map(h => h.id === renamingId ? { ...h, name, updatedAt: new Date().toISOString() } : h),
      }));
    }
    setRenamingId(null);
  };
  const renameKey = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "Enter") { event.preventDefault(); commitRename(); }
    if (event.key === "Escape") { event.preventDefault(); setRenamingId(null); }
  };

  const deleteHeatmap = (id: string) => {
    const heatmap = library.heatmaps.find(h => h.id === id);
    if (!heatmap) return;
    remember(L(`'${heatmap.name}' 히트맵을 삭제했습니다.`, `Deleted '${heatmap.name}'.`), library);
    setLibrary(current => {
      const at = current.heatmaps.findIndex(h => h.id === id);
      const heatmaps = current.heatmaps.filter(h => h.id !== id);
      const activeId = current.activeId === id ? heatmaps[Math.min(at, heatmaps.length - 1)]?.id ?? null : current.activeId;
      return { ...current, heatmaps, activeId };
    });
    setRenamingId(null);
  };

  // ── Stocks in the active heatmap ───────────────────────────────────────────
  const selectedCodes = useMemo(() => new Set(active?.stocks.map(s => s.code) ?? []), [active]);
  const full = (active?.stocks.length ?? 0) >= MAX_STOCKS;

  const addStocks = (stocks: HeatmapStock[]) => {
    if (!active) return;
    const fresh = stocks.filter(s => !selectedCodes.has(s.code));
    const room = MAX_STOCKS - active.stocks.length;
    if (!fresh.length) return;
    if (room <= 0) {
      setNotice(L(`한 히트맵에는 최대 ${MAX_STOCKS}종목까지 넣을 수 있습니다.`, `Up to ${MAX_STOCKS} stocks per heatmap.`));
      return;
    }
    if (fresh.length > room) setNotice(L(`최대 ${MAX_STOCKS}종목까지라 ${room}종목만 추가했습니다.`, `Only ${room} added (limit ${MAX_STOCKS}).`));
    updateActive(h => ({ ...h, stocks: [...h.stocks, ...fresh.slice(0, room)] }));
  };
  const removeStock = (code: string) => {
    if (!active) return;
    const stock = active.stocks.find(s => s.code === code);
    remember(L(`${stock?.name ?? code} 종목을 뺐습니다.`, `Removed ${stock?.name ?? code}.`), library);
    updateActive(h => ({ ...h, stocks: h.stocks.filter(s => s.code !== code) }));
  };
  const toggleStock = (stock: HeatmapStock) => {
    if (selectedCodes.has(stock.code)) removeStock(stock.code);
    else addStocks([stock]);
  };
  const clearStocks = () => {
    if (!active?.stocks.length) return;
    remember(L(`'${active.name}'의 종목 ${active.stocks.length}개를 모두 뺐습니다.`, `Cleared ${active.stocks.length} stocks.`), library);
    updateActive(h => ({ ...h, stocks: [] }));
  };

  // ── Index data: picker list, and the US quotes ─────────────────────────────
  const [universe, setUniverse] = useState<Universe | null>(null);
  const activeIndex = active?.index ?? null;
  useEffect(() => {
    if (!activeIndex) return;
    let cancelled = false;
    const load = () => UNIVERSE[activeIndex]()
      .then(res => { if (!cancelled) setUniverse({ index: activeIndex, items: res.items, generatedAt: res.generated_at, session: res.session, error: false }); })
      .catch(() => { if (!cancelled) setUniverse(current => current?.index === activeIndex ? { ...current, error: true } : { index: activeIndex, items: [], generatedAt: null, error: true }); });
    load();
    // A KR browse list only needs names and caps; its quotes come from custom-map.
    const stop = indexInfo(activeIndex).market === "us" ? startVisibilityAwareInterval(load, US_REFRESH_MS) : () => {};
    return () => { cancelled = true; stop(); };
  }, [activeIndex]);
  const indexItems = universe?.index === activeIndex ? universe.items : [];
  const indexByCode = useMemo(() => new Map(indexItems.map(item => [item.code, item])), [indexItems]);

  // ── KR quotes: only the chosen codes ───────────────────────────────────────
  const [krQuotes, setKrQuotes] = useState<{ index: HeatmapIndex; byCode: Map<string, MarketMapItem>; generatedAt: string | null; pending: boolean; error: boolean } | null>(null);
  const krCodesKey = active && info?.market === "kr" ? active.stocks.map(s => s.code).join(",") : "";
  useEffect(() => {
    if (!activeIndex || indexInfo(activeIndex).market !== "kr") return;
    const codes = krCodesKey ? krCodesKey.split(",") : [];
    if (!codes.length) return;
    const krIndex = activeIndex as "kospi" | "kosdaq";
    let controller: AbortController | null = null;
    const load = () => {
      controller?.abort();
      const own = controller = new AbortController();
      setKrQuotes(current => current?.index === krIndex ? { ...current, pending: true } : { index: krIndex, byCode: new Map(), generatedAt: null, pending: true, error: false });
      api.customMap(krIndex, codes, own.signal)
        .then(res => {
          if (own.signal.aborted) return;
          setKrQuotes(current => {
            const byCode = new Map(current?.index === krIndex ? current.byCode : []);
            res.items.forEach(item => byCode.set(item.code, item));
            return { index: krIndex, byCode, generatedAt: res.generated_at, pending: false, error: false };
          });
        })
        .catch(() => {
          if (!own.signal.aborted) setKrQuotes(current => current?.index === krIndex ? { ...current, pending: false, error: true } : current);
        });
    };
    // Typing several picks in a row sends one request, not one per click.
    const debounce = window.setTimeout(load, 250);
    const stop = startVisibilityAwareInterval(load, KR_REFRESH_MS);
    return () => { window.clearTimeout(debounce); stop(); controller?.abort(); };
  }, [activeIndex, krCodesKey]);

  // ── What the map draws ─────────────────────────────────────────────────────
  const quoteFor = useCallback((code: string): MarketMapItem | undefined => {
    if (market === "kr" && krQuotes?.index === activeIndex) return krQuotes.byCode.get(code) ?? indexByCode.get(code);
    return indexByCode.get(code);
  }, [market, krQuotes, activeIndex, indexByCode]);
  const mapItems = useMemo(
    () => (active?.stocks ?? []).map(s => quoteFor(s.code)).filter((item): item is MarketMapItem => Boolean(item)),
    [active, quoteFor],
  );
  const waiting = active ? active.stocks.length - mapItems.length : 0;
  const universeLoading = Boolean(activeIndex) && universe?.index !== activeIndex;
  const quotesPending = market === "kr" ? Boolean(krQuotes?.pending) || (krCodesKey !== "" && krQuotes?.index !== activeIndex) : universeLoading;
  const quoteError = market === "kr" ? Boolean(krQuotes?.error) : Boolean(universe?.error);
  const externalData = {
    items: mapItems,
    generatedAt: market === "kr" ? krQuotes?.generatedAt ?? universe?.generatedAt ?? null : universe?.generatedAt ?? null,
    session: market === "us" ? universe?.session : undefined,
    loading: Boolean(active?.stocks.length) && mapItems.length === 0 && quotesPending,
    error: Boolean(active?.stocks.length) && mapItems.length === 0 && !quotesPending && quoteError ? L("시세를 불러오지 못했습니다. 잠시 후 다시 시도해 주세요.", "Quotes are unavailable. Try again shortly.") : null,
  };

  // ── Picker: browse by sector, search within the index ──────────────────────
  const [query, setQuery] = useState("");
  const [sector, setSector] = useState<string | null>(null);
  const [shown, setShown] = useState(RESULT_PAGE);
  const [remote, setRemote] = useState<{ term: string; items: StockSearchResult[]; error?: boolean } | null>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const term = query.trim();
  useEffect(() => setShown(RESULT_PAGE), [term, sector, activeIndex]);

  const sectors = useMemo(() => {
    const totals = new Map<string, number>();
    indexItems.forEach(item => totals.set(item.sector, (totals.get(item.sector) ?? 0) + item.marcap));
    return [...totals.entries()].sort((a, b) => b[1] - a[1]).map(([name]) => name);
  }, [indexItems]);

  // KR: the server knows every listed stock in the market. US: the index feed is the
  // whole index, so ticker/English matches are local; the site search adds Korean
  // names (애플 → AAPL), kept only when they belong to this index.
  useEffect(() => {
    if (!term || !activeIndex) return;
    const controller = new AbortController();
    const kr = indexInfo(activeIndex).market === "kr";
    const timer = window.setTimeout(() => {
      const request = kr ? api.scannerStockSearch(activeIndex as "kospi" | "kosdaq", term, controller.signal) : api.search(term, controller.signal);
      request.then(items => { if (!controller.signal.aborted) setRemote({ term, items }); })
        .catch(() => { if (!controller.signal.aborted) setRemote({ term, items: [], error: true }); });
    }, 220);
    return () => { controller.abort(); window.clearTimeout(timer); };
  }, [term, activeIndex]);

  type Candidate = HeatmapStock & { item?: MarketMapItem };
  const candidates = useMemo<Candidate[]>(() => {
    if (!activeIndex) return [];
    const kr = indexInfo(activeIndex).market === "kr";
    if (!term) {
      return indexItems.filter(item => !sector || item.sector === sector)
        .sort((a, b) => b.marcap - a.marcap)
        .map(item => ({ code: item.code, name: item.name, item }));
    }
    const needle = term.toLocaleLowerCase();
    const out = new Map<string, Candidate>();
    const local = indexItems.filter(item => item.code.toLocaleLowerCase().includes(needle) || item.name.toLocaleLowerCase().includes(needle))
      .sort((a, b) => Number(b.code.toLocaleLowerCase() === needle) - Number(a.code.toLocaleLowerCase() === needle) || b.marcap - a.marcap);
    local.forEach(item => out.set(item.code, { code: item.code, name: item.name, item }));
    if (remote?.term === term) {
      for (const hit of remote.items) {
        if (hit.asset_type === "ETF" || out.has(hit.code)) continue;
        if (kr) {
          if (/^\d[0-9A-Z]{5}$/.test(hit.code)) out.set(hit.code, { code: hit.code, name: hit.name, item: indexByCode.get(hit.code) });
        } else if (indexByCode.has(hit.code)) {
          const item = indexByCode.get(hit.code)!;
          out.set(hit.code, { code: hit.code, name: item.name, item });
        }
      }
    }
    return [...out.values()];
  }, [activeIndex, indexItems, indexByCode, sector, term, remote]);
  const searching = Boolean(term) && remote?.term !== term;
  const visibleCandidates = candidates.slice(0, shown);

  const addTop = (count: number) => {
    const top = [...indexItems].sort((a, b) => b.marcap - a.marcap).filter(item => !selectedCodes.has(item.code)).slice(0, count);
    addStocks(top.map(item => ({ code: item.code, name: item.name })));
  };
  const addAllShown = () => addStocks(candidates.filter(c => !selectedCodes.has(c.code)).map(({ code, name }) => ({ code, name })));

  const searchKey = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "Enter") {
      event.preventDefault();
      const first = candidates.find(c => !selectedCodes.has(c.code));
      if (first) { addStocks([{ code: first.code, name: first.name }]); setQuery(""); }
    }
    if (event.key === "Escape") setQuery("");
  };

  // ── Settings file ──────────────────────────────────────────────────────────
  const fileRef = useRef<HTMLInputElement>(null);
  const download = () => {
    const blob = new Blob([exportText(library)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = exportFileName();
    document.body.appendChild(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    setNotice(L(`히트맵 ${library.heatmaps.length}개를 설정 파일로 저장했습니다.`, `Saved ${library.heatmaps.length} heatmaps to a file.`));
  };
  const upload = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    if (file.size > 2_000_000) { setNotice(L("설정 파일이 너무 큽니다.", "The file is too large.")); return; }
    file.text().then(text => {
      const parsed = parseImport(text);
      if (!parsed.ok) { setNotice(L(parsed.reason, "That is not a heatmap settings file.")); return; }
      const merged = mergeLibraries(library, parsed.library);
      if (!merged.added) { setNotice(L("이미 같은 히트맵이 모두 있습니다.", "All of those heatmaps are already here.")); return; }
      remember(L(`히트맵 ${merged.added}개를 불러왔습니다.`, `Imported ${merged.added} heatmaps.`), library);
      setLibrary(merged.library);
    }).catch(() => setNotice(L("파일을 읽지 못했습니다.", "Could not read the file.")));
  };
  useEffect(() => {
    if (!notice) return;
    const timer = window.setTimeout(() => setNotice(null), 5000);
    return () => window.clearTimeout(timer);
  }, [notice]);

  // On a PC the search box takes the keyboard as soon as the editor opens (also after
  // a new heatmap is made); phones wait for a tap so the keyboard does not cover the list.
  const activeId = active?.id;
  useEffect(() => {
    if (!editorOpen || !window.matchMedia("(min-width: 900px)").matches) return;
    const timer = window.setTimeout(() => searchRef.current?.focus({ preventScroll: true }), 80);
    return () => window.clearTimeout(timer);
  }, [editorOpen, activeId]);

  // The phone editor is a sheet over the page; keep the page behind it still.
  useEffect(() => {
    if (!editorOpen) return;
    const query = window.matchMedia("(max-width: 899px)");
    if (!query.matches) return;
    const previous = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => { document.body.style.overflow = previous; };
  }, [editorOpen]);

  // ── Render ─────────────────────────────────────────────────────────────────
  const groups = (["kr", "us"] as const).map(m => ({ market: m, list: library.heatmaps.filter(h => indexInfo(h.index).market === m) }));
  const tabs = (
    <div className="mh-tabs" role="tablist" aria-label={L("내 히트맵", "My heatmaps")}>
      {groups.map(group => group.list.length > 0 && (
        <div className="mh-tab-group" key={group.market} data-market={group.market}>
          <span className="mh-tab-group-label">{group.market === "kr" ? L("국내", "Korea") : L("미국", "US")}</span>
          {group.list.map(h => {
            const selected = h.id === library.activeId;
            if (renamingId === h.id) {
              return (
                <span key={h.id} className="mh-tab is-active is-renaming">
                  <input
                    autoFocus
                    className="mh-rename"
                    value={renameDraft}
                    maxLength={MAX_NAME}
                    aria-label={L("히트맵 이름", "Heatmap name")}
                    onChange={event => setRenameDraft(event.target.value)}
                    onKeyDown={renameKey}
                    onBlur={commitRename}
                    onFocus={event => event.currentTarget.select()}
                  />
                </span>
              );
            }
            return (
              <button
                key={h.id}
                type="button"
                role="tab"
                aria-selected={selected}
                className={`mh-tab${selected ? " is-active" : ""}`}
                title={selected ? L("눌러서 이름 바꾸기", "Click to rename") : h.name}
                onClick={() => selectHeatmap(h.id)}
                onDoubleClick={() => startRename(h.id)}
              >
                <span className="mh-tab-index">{indexInfo(h.index).ko}</span>
                <span className="mh-tab-name">{h.name}</span>
                <span className="mh-tab-count">{h.stocks.length}</span>
                {selected && <Svg d={ICON.edit} className="mh-tab-edit" />}
              </button>
            );
          })}
        </div>
      ))}
      <button type="button" className={`mh-tab mh-tab-new${creating ? " is-active" : ""}`} onClick={() => setCreating(open => !open)} aria-expanded={creating}>
        <Svg d={ICON.plus} /><span>{L("새 히트맵", "New heatmap")}</span>
      </button>
    </div>
  );

  const indexChooser = (compact: boolean) => (
    <div className={`mh-index-chooser${compact ? " is-compact" : ""}`}>
      {(["kr", "us"] as const).map(m => (
        <div key={m} className="mh-index-group" data-market={m}>
          <h3>{m === "kr" ? L("국내 주식", "Korean stocks") : L("미국 주식", "US stocks")}<small>{m === "kr" ? L("빨강 상승 · 파랑 하락", "red up · blue down") : L("초록 상승 · 빨강 하락", "green up · red down")}</small></h3>
          <div className="mh-index-cards">
            {HEATMAP_INDICES.filter(i => i.market === m).map(i => (
              <button key={i.key} type="button" className="mh-index-card" onClick={() => createHeatmap(i.key)}>
                <b>{lang === "ko" ? i.ko : i.en}</b>
                <small>{L(`면적 = ${i.basisKo}`, `Area = ${i.basisEn}`)}</small>
                <span className="mh-index-card-go"><Svg d={ICON.plus} /></span>
              </button>
            ))}
          </div>
        </div>
      ))}
    </div>
  );

  const picker = active && info && (
    <section className={`mh-editor${editorOpen ? " is-open" : ""}`} aria-label={L("종목 편집", "Edit stocks")}>
      <div className="mh-editor-scrim" onClick={() => setEditorOpen(false)} />
      <div className="mh-editor-panel">
        <header className="mh-editor-head">
          <div>
            <span className="mh-chip-index" data-market={info.market}>{lang === "ko" ? info.ko : info.en}</span>
            <h2>{L("종목 담기", "Pick stocks")}</h2>
          </div>
          <span className="mh-count" role="status"><b>{active.stocks.length}</b> / {MAX_STOCKS}</span>
          <button type="button" className="mh-icon-button mh-editor-close" onClick={() => setEditorOpen(false)} aria-label={L("닫기", "Close")}><Svg d={ICON.close} /></button>
        </header>

        <div className="mh-editor-body">
          <div className="mh-pick">
            <label className="mh-search">
              <Svg d={ICON.search} />
              <input
                ref={searchRef}
                type="search"
                inputMode="search"
                enterKeyHint="done"
                autoComplete="off"
                maxLength={40}
                value={query}
                placeholder={info.market === "kr" ? L(`${info.ko} 종목명 또는 코드`, `${info.en} name or code`) : L(`${info.ko} 티커·회사명 (예: AAPL, 애플)`, `${info.en} ticker or name`)}
                aria-label={L("종목 검색", "Search stocks")}
                onChange={event => setQuery(event.target.value)}
                onKeyDown={searchKey}
              />
              {query && <button type="button" className="mh-search-clear" onClick={() => { setQuery(""); searchRef.current?.focus(); }} aria-label={L("검색어 지우기", "Clear")}><Svg d={ICON.close} /></button>}
            </label>

            {!term && (
              <>
                <div className="mh-quick">
                  <span>{L("빠르게 담기", "Quick add")}</span>
                  {[5, 10, 20, 30].filter(n => !indexItems.length || n <= indexItems.length).map(n => (
                    <button key={n} type="button" onClick={() => addTop(n)} disabled={!indexItems.length || full}>{L(`상위 ${n}`, `Top ${n}`)}</button>
                  ))}
                  {sector && <button type="button" onClick={addAllShown} disabled={full}>{L(`${sector} 전체`, `All ${sector}`)}</button>}
                </div>
                {sectors.length > 1 && (
                  <div className="mh-sectors" role="group" aria-label={L("업종", "Sectors")}>
                    <button type="button" className={!sector ? "is-active" : ""} onClick={() => setSector(null)}>{L("전체", "All")}</button>
                    {sectors.map(name => <button key={name} type="button" className={sector === name ? "is-active" : ""} onClick={() => setSector(current => current === name ? null : name)}>{name}</button>)}
                  </div>
                )}
              </>
            )}

            <div className="mh-results-head">
              <span>{term ? L(`'${term}' 검색 결과`, `Results for '${term}'`) : sector ? sector : info.market === "kr" ? L(`${info.ko} 시가총액 상위`, `${info.en} by market cap`) : L(`${info.ko} 구성 종목`, `${info.en} constituents`)}</span>
              <small>{L("눌러서 담기 / 빼기", "Tap to add / remove")}</small>
            </div>
            <ul className="mh-results">
              {visibleCandidates.map(c => {
                const chosen = selectedCodes.has(c.code);
                const change = c.item?.change_pct;
                return (
                  <li key={c.code}>
                    <button type="button" className={`mh-result${chosen ? " is-chosen" : ""}`} aria-pressed={chosen} disabled={!chosen && full} onClick={() => toggleStock({ code: c.code, name: c.name })}>
                      <StockLogo code={c.code} name={c.name} className="mh-result-logo" />
                      <span className="mh-result-name"><b>{info.market === "us" ? c.code : c.name}</b><small>{info.market === "us" ? c.name : c.code}{c.item?.sector ? ` · ${c.item.sector}` : ""}</small></span>
                      {change != null && Number.isFinite(change) && <span className={`mh-result-change ${changeClass(change)}`}>{pct(change)}</span>}
                      <span className="mh-result-toggle"><Svg d={chosen ? ICON.check : ICON.plus} /></span>
                    </button>
                  </li>
                );
              })}
            </ul>
            {candidates.length > shown && <button type="button" className="mh-more" onClick={() => setShown(n => n + RESULT_PAGE)}>{L(`더 보기 (${candidates.length - shown})`, `Show more (${candidates.length - shown})`)}</button>}
            {term && !candidates.length && <p className="mh-note" role="status">{searching ? L("검색 중…", "Searching…") : remote?.error ? L("검색에 실패했습니다. 다시 입력해 주세요.", "Search failed. Try again.") : L(`${info.ko}에서 찾은 종목이 없습니다.`, `Nothing in ${info.en} matches.`)}</p>}
            {!term && universeLoading && <p className="mh-note">{L("종목 목록을 불러오는 중…", "Loading the list…")}</p>}
          </div>

          <div className="mh-chosen">
            <div className="mh-chosen-head">
              <h3>{L("담은 종목", "In this heatmap")}<b>{active.stocks.length}</b></h3>
              {active.stocks.length > 0 && <button type="button" className="mh-text-button is-danger" onClick={clearStocks}><Svg d={ICON.trash} />{L("모두 빼기", "Remove all")}</button>}
            </div>
            {active.stocks.length ? (
              <ul className="mh-chips">
                {active.stocks.map(s => {
                  const quote = quoteFor(s.code);
                  return (
                    <li key={s.code} className={quote ? "" : "is-waiting"}>
                      <span className="mh-chip-name" title={`${s.name} ${s.code}`}>{info.market === "us" ? s.code : s.name}</span>
                      {quote && <span className={`mh-chip-change ${changeClass(quote.change_pct)}`}>{pct(quote.change_pct)}</span>}
                      <button type="button" onClick={() => removeStock(s.code)} aria-label={L(`${s.name} 빼기`, `Remove ${s.name}`)}><Svg d={ICON.close} /></button>
                    </li>
                  );
                })}
              </ul>
            ) : <p className="mh-note">{L("목록이나 검색 결과에서 종목을 누르면 담깁니다. 검색 후 엔터를 누르면 첫 번째 결과가 담겨요.", "Tap a stock in the list or search results to add it. Enter adds the first result.")}</p>}
          </div>
        </div>
        <footer className="mh-editor-foot">
          <button type="button" className="mh-primary" onClick={() => setEditorOpen(false)}>{L(`완료 · ${active.stocks.length}종목 히트맵 보기`, `Done · view ${active.stocks.length} stocks`)}</button>
        </footer>
      </div>
    </section>
  );

  const workbench = (
    <section className="mh-bench" aria-label={L("나만의 히트맵 만들기", "Build my heatmap")}>
      <div className="mh-bench-top">
        {library.heatmaps.length > 0 ? tabs : <p className="mh-lead">{L("지수를 고르고 원하는 종목만 담아 나만의 히트맵을 만드세요. 저장은 이 기기 브라우저에 됩니다.", "Pick an index, add the stocks you follow, and build your own heatmap. It is saved in this browser.")}</p>}
        <div className="mh-file">
          <button type="button" className="mh-text-button" onClick={download} disabled={!library.heatmaps.length} aria-label={L("설정 저장", "Export")} title={L("모든 히트맵을 설정 파일(JSON)로 저장", "Save all heatmaps to a JSON file")}><Svg d={ICON.download} />{L("설정 저장", "Export")}</button>
          <button type="button" className="mh-text-button" onClick={() => fileRef.current?.click()} aria-label={L("불러오기", "Import")} title={L("다른 기기에서 저장한 설정 파일 불러오기", "Load a settings file from another device")}><Svg d={ICON.upload} />{L("불러오기", "Import")}</button>
          <input ref={fileRef} type="file" accept="application/json,.json" hidden onChange={upload} />
        </div>
      </div>

      {creating && library.heatmaps.length > 0 && (
        <div className="mh-create">
          <div className="mh-create-head">
            <h2>{L("어떤 지수로 만들까요?", "Which index?")}</h2>
            <p>{L("히트맵은 고른 지수 안의 종목으로 만들어지고, 색은 국내·미국 기준을 따릅니다.", "A heatmap holds stocks from one index and follows that market's colours.")}</p>
            <button type="button" className="mh-icon-button" onClick={() => setCreating(false)} aria-label={L("닫기", "Close")}><Svg d={ICON.close} /></button>
          </div>
          {indexChooser(true)}
        </div>
      )}

      {active && info && (
        <div className="mh-active-bar">
          <span className="mh-chip-index" data-market={info.market}>{lang === "ko" ? info.ko : info.en}</span>
          <button type="button" className="mh-active-name" onClick={() => startRename(active.id)} title={L("이름 바꾸기", "Rename")}>
            <b>{active.name}</b><Svg d={ICON.edit} />
          </button>
          <span className="mh-active-meta">
            {L(`${active.stocks.length}종목`, `${active.stocks.length} stocks`)}
            {waiting > 0 && !quotesPending && <em>{L(` · 시세 없음 ${waiting}`, ` · ${waiting} without quote`)}</em>}
            {quotesPending && active.stocks.length > 0 && <em>{L(" · 시세 갱신 중", " · updating")}</em>}
          </span>
          <div className="mh-active-actions">
            <button type="button" className={`mh-primary${editorOpen ? " is-pressed" : ""}`} aria-expanded={editorOpen} onClick={() => setEditorOpen(open => !open)}>
              <Svg d={ICON.sliders} />{editorOpen ? L("편집 닫기", "Close editor") : L("종목 추가·빼기", "Add / remove stocks")}
            </button>
            <button type="button" className="mh-text-button is-danger" onClick={() => deleteHeatmap(active.id)} aria-label={L("히트맵 삭제", "Delete heatmap")}><Svg d={ICON.trash} />{L("히트맵 삭제", "Delete heatmap")}</button>
          </div>
        </div>
      )}

      {picker}

      {storageFailed && <p className="mh-warning" role="alert">{L("이 브라우저에 저장하지 못했습니다(사생활 보호 모드·저장공간 부족). 설정 저장으로 파일을 받아 두세요.", "This browser refused to save. Export a settings file to keep your heatmaps.")}</p>}
    </section>
  );

  let emptyContent: ReactNode;
  if (!active) {
    emptyContent = (
      <div className="mh-empty mh-empty--start">
        <h2>{L("1. 지수 고르기", "1. Choose an index")}</h2>
        <p>{L("지수를 누르면 새 히트맵이 생기고 바로 종목을 담을 수 있어요.", "Pick an index to start a heatmap and add stocks right away.")}</p>
        {indexChooser(false)}
        <p className="mh-privacy">{L("히트맵은 이 기기(브라우저)에 저장됩니다. 서비스 개선을 위해 만든 히트맵의 지수·종목 구성과 방문 기록을 익명 ID로 집계하며, 이름·연락처 같은 개인정보는 받지 않습니다.", "Heatmaps are saved in this browser. To improve the service we count heatmap indices, stocks and visits under an anonymous ID; no name or contact details are collected.")}</p>
      </div>
    );
  } else if (!active.stocks.length) {
    emptyContent = (
      <div className="mh-empty">
        <h2>{L("2. 종목 담기", "2. Add stocks")}</h2>
        <p>{L(`${info!.ko} 종목을 검색하거나 시가총액 상위 종목을 한 번에 담아 보세요.`, `Search ${info!.en} or start from its largest names.`)}</p>
        <div className="mh-empty-actions">
          <button type="button" className="mh-primary" onClick={() => setEditorOpen(true)}><Svg d={ICON.search} />{L("종목 검색해서 담기", "Search and add")}</button>
          {[10, 20].filter(n => !indexItems.length || n <= indexItems.length).map(n => <button key={n} type="button" className="mh-secondary" disabled={!indexItems.length} onClick={() => addTop(n)}>{L(`상위 ${n}종목으로 시작`, `Start with top ${n}`)}</button>)}
        </div>
      </div>
    );
  } else if (!mapItems.length && !externalData.loading) {
    emptyContent = <div className="mh-empty"><p>{L("담은 종목의 시세를 기다리는 중입니다.", "Waiting for quotes.")}</p></div>;
  }

  return (
    <>
      <MarketMapPage
        key={active?.id ?? "none"}
        section={{ ko: "나만의 히트맵", en: "My Heatmap", taglineKo: "지수를 고르고 원하는 종목만 담아 만드는 나만의 히트맵", taglineEn: "Your own heatmap, built from the stocks you pick" }}
        pageTitle="MY HEATMAP"
        loadingLabel="담은 종목 시세를 불러오는 중..."
        subtitlePrefix={active ? active.name : "나만의 히트맵"}
        filePrefix="my-heatmap"
        fetchMap={UNIVERSE.kospi}
        tier1Limit={MAX_STOCKS}
        tier2Limit={MAX_STOCKS}
        fullLimit={MAX_STOCKS}
        enhancedSectorView
        market={market}
        marcapLabel={info?.basisKo ?? "시가총액"}
        externalData={externalData}
        workbench={workbench}
        emptyContent={emptyContent}
      />
      {(undo || notice) && (
        <div className="mh-toast" role="status">
          <span>{undo?.message ?? notice}</span>
          {undo && <button type="button" onClick={() => { setLibrary(undo.library); setUndo(null); window.clearTimeout(undoTimer.current); }}>{L("되돌리기", "Undo")}</button>}
          <button type="button" className="mh-icon-button" aria-label={L("닫기", "Close")} onClick={() => { setUndo(null); setNotice(null); }}><Svg d={ICON.close} /></button>
        </div>
      )}
    </>
  );
}
