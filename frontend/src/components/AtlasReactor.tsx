import { lazy, Suspense, useEffect, useMemo, useRef, useState } from "react";
import type { AdminHealth } from "../adminApi";
import { HoloPanel } from "../neo/NeoComponents";
import type { AtlasArchitecture, AtlasEvent, AtlasSnapshot } from "./systemAtlasApi";
import type { MonitorView } from "./AtlasMonitoring";
import AtlasSessionWatch from "./AtlasSessionWatch";
import { OpticalMap, SignalMatrix } from "./AtlasOpticalMap";
import { clock, duration, nameOf, numberOf, signalNetwork, unassigned } from "./atlasSignalModel";
import { SignalSpectrum, TransmissionSamples } from "./AtlasSignalTelemetry";
import Icon from "./SystemAtlasIcon";
import "./atlasOptics.css";

const DeepExplorer = lazy(() => import("./SynapseObservatory"));
interface Props {
  graph: AtlasArchitecture; live: AtlasSnapshot | null; health: AdminHealth | null;
  selected: string; onSelect: (id: string) => void; onView: (view: MonitorView, filter?: string) => void;
  paused: boolean; stale: boolean; healthStale: boolean;
}

export default function AtlasReactor(props: Props) {
  const { graph, live, health, selected, onSelect, onView, paused, stale, healthStale } = props;
  const root = useRef<HTMLElement>(null);
  const [display, setDisplay] = useState<"map" | "matrix" | "sessions">("map"), [explore, setExplore] = useState(false);
  const [session, setSession] = useState<string | null>(null);
  const matrix = display === "matrix";
  const [pinned, setPinned] = useState<{ ids: Set<string>; ts: number; label: string } | null>(null);
  const [focus, setFocus] = useState(false), [observedOnly, setObservedOnly] = useState(false);
  const [query, setQuery] = useState(""), [picked, setPicked] = useState<string | null>(null);
  const [motion, setMotion] = useState(true), [speed, setSpeed] = useState(1);
  const [canAnimate, setCanAnimate] = useState(false), [fullscreenError, setFullscreenError] = useState("");
  useEffect(() => {
    const media = matchMedia("(prefers-reduced-motion: reduce)");
    const update = () => setCanAnimate(!media.matches && !document.hidden);
    update(); media.addEventListener("change", update); document.addEventListener("visibilitychange", update);
    return () => { media.removeEventListener("change", update); document.removeEventListener("visibilitychange", update); };
  }, []);
  const network = useMemo(() => signalNetwork(graph, live), [graph, live]);
  const node = network.byId.get(selected) ?? network.byId.get("gateway") ?? network.nodes[0];
  const neighbors = network.edges.filter(e => e.source === node?.id || e.target === node?.id);
  const term = query.trim().toLowerCase();
  const matches = useMemo(() => new Set(network.nodes.filter(n => !term || [n.id, n.label, n.subtitle, ...n.modules, ...(n.hosts ?? [])].some(s => s.toLowerCase().includes(term))).map(n => n.id)), [network, term]);
  const trace = pinned && live && live.at - pinned.ts <= live.api.window_s ? pinned : null;
  const links = network.edges.filter(e => (!trace || trace.ids.has(e.id)) && (!term || matches.has(e.source) || matches.has(e.target)) &&
    (!focus || e.source === node?.id || e.target === node?.id) && (!observedOnly || e.count > 0));
  const linkIds = new Set(links.map(e => e.id));
  const visible = new Set(links.flatMap(e => [e.source, e.target]));
  if (!focus && !observedOnly && !trace) for (const id of matches) visible.add(id);
  const edge = links.find(e => e.id === picked);
  const state = paused ? "관측 정지" : stale ? "수신 지연" : live ? "관측 중" : "표본 대기";
  const stats = node?.kind === "service" ? live?.api.groups[node.id] : node?.kind === "gateway" ? live?.api : node ? live?.external.groups[node.id] : undefined;
  const selectNode = (id: string) => { onSelect(id); setPicked(null); setPinned(null); };
  const selectEdge = (id: string) => {
    const chosen = network.edges.find(e => e.id === id);
    if (!chosen) return;
    if (!focus) onSelect(chosen.source);
    setPicked(id);
  };
  const toNode = (id: string) => { selectNode(id); setQuery(""); };
  const showPath = (request: AtlasEvent, calls: AtlasEvent[], external: boolean) => {
    const group = graph.endpoints.find(e => e.path === request.route)?.group;
    const ids = new Set<string>();
    if (!external && group) ids.add("gateway:" + group);
    for (const call of external ? [request] : calls) {
      if (call.target) ids.add((group ?? unassigned) + ":" + call.target);
    }
    setPinned({ ids, ts: request.ts, label: (external ? request.host : request.route) ?? request.method });
    setPicked(null); setQuery(""); setFocus(false); setObservedOnly(false); setDisplay("map");
    if (group) onSelect(group);
    root.current?.querySelector(".ao-board")?.scrollIntoView({ block: "start" });
  };
  const fullscreen = async () => {
    try {
      if (document.fullscreenElement) await document.exitFullscreen();
      else await root.current?.requestFullscreen();
      setFullscreenError("");
    } catch { setFullscreenError("이 브라우저에서 전체 화면을 사용할 수 없습니다."); }
  };
  if (explore) return <section className="ao-room"><button className="ao-return" onClick={() => setExplore(false)}>← 신호 관제실</button>
    <Suspense fallback={<p className="ao-empty">심층 탐색을 불러오는 중…</p>}><DeepExplorer {...props} selected={graph.nodes.some(n => n.id === selected) ? selected : "gateway"}/></Suspense></section>;
  return <section className="ao-room" ref={root} aria-label="시스템 신호 관제실">
    <header className="ao-heading"><div><div className="ao-kicker"><i/> SYSTEM ATLAS <span>/</span> SIGNAL OBSERVATORY</div>
      <h1>빛으로 짓는 <em>시스템</em></h1>
      <p>클라이언트에서 서비스와 외부망까지, 신호가 지나가는 경로를 따라가세요.</p></div>
      <div className="ao-stamp"><b data-online={!!live && !paused && !stale}><i/>{state}</b><time>{live ? clock(live.at) + " KST" : "—"}</time><span>마지막 표본 수신</span></div>
    </header>
    <div className="ao-metrics">
      {([
        ["API 요청", numberOf(live?.api.count), "건 / 60초", "gateway", "api"],
        ["응답 지연 P95", duration(live?.api.p95_ms), "API", "operations", "api"],
        ["외부 HTTP", numberOf(live?.external.count), "건 / 60초", "external", "external"],
        ["API 실패", numberOf(live?.api.errors), "건 / 60초", "trace", "traces"],
        ["프로세스 메모리", numberOf(health?.memory_mb), healthStale ? "MB · 점검 지연" : "MB", "cache", "overview"],
      ] as const).map(([label, value, unit, icon, view]) => <button key={label} onClick={() => onView(view)}><span><Icon name={icon} size={15}/>{label}</span>
        <strong data-danger={label === "API 실패" && !!live?.api.errors}>{value}</strong><small>{unit}</small></button>)}
    </div>
    <HoloPanel className="ao-board" title="시스템 신호 지도">
      <header className="ao-board-head"><div><small>SIGNAL ROUTING</small><h2>신호 경로</h2></div>
        <div className="ao-switch">{([["map", "광로 지도"], ["matrix", "연결 행렬"], ["sessions", "화면 여정"]] as const).map(([key, label]) =>
          <button key={key} aria-pressed={display === key} onClick={() => setDisplay(key)}>{label}</button>)}</div>
      </header>
      {display === "sessions" ? <AtlasSessionWatch live={live} selected={session} onSelect={setSession} paused={paused} stale={stale}/> : <>
      <div className="ao-toolbar"><label><Icon name="search" size={15}/><input placeholder="노드 · 모듈 · 호스트 검색" aria-label="신호 경로 검색" value={query} onChange={e => setQuery(e.target.value)}/></label>
        <button aria-pressed={observedOnly} onClick={() => setObservedOnly(!observedOnly)}>관측 경로만</button>
        <button aria-pressed={focus} onClick={() => setFocus(!focus)}>선택 노드 집중</button>
        <span className="ao-spacer"/><button aria-label="광로 애니메이션" aria-pressed={motion && canAnimate} disabled={!canAnimate || matrix} onClick={() => setMotion(!motion)}><Icon name={motion && canAnimate ? "pause" : "play"} size={14}/></button>
        <select aria-label="광로 재생 속도" disabled={!motion || !canAnimate || matrix} value={speed} onChange={e => setSpeed(Number(e.target.value))}><option value=".5">0.5×</option><option value="1">1×</option><option value="2">2×</option></select>
        <button onClick={fullscreen} aria-label="관제실 전체화면"><Icon name="expand" size={15}/></button>
      </div>
      {trace && <div className="ao-pin"><span>선택 표본 · {clock(trace.ts)} KST</span><code>{trace.label}</code><button onClick={() => setPinned(null)}>전체 경로 복귀 ×</button></div>}
      {fullscreenError && <p role="status">{fullscreenError}</p>}
      {matrix ? <SignalMatrix network={network} selected={selected} picked={edge?.id ?? null} edgeVisible={e => linkIds.has(e.id)} onEdge={selectEdge}/> :
        <OpticalMap network={network} selected={selected} picked={edge?.id ?? null} visible={visible} edgeVisible={e => linkIds.has(e.id)} onNode={selectNode} onEdge={selectEdge}
          moving={motion && canAnimate && !paused && !stale} speed={speed}/>}
      <div className="ao-legend"><span><i/>구조 연결</span><span><i/>최근 60초 관측</span><b>{links.length} / {network.edges.length} 경로</b></div>
      {!matrix && !links.length && <p className="ao-empty">현재 조건에 맞는 경로가 없습니다.</p>}
      <div className="ao-inspector">
        <div className="ao-detail"><small>{edge ? "PATH INSPECTOR" : "NODE INSPECTOR"}</small>
          {edge ? <><h3>{nameOf(network.byId.get(edge.source)!)} <em>→</em> {nameOf(network.byId.get(edge.target)!)}</h3>
            <p>{edge.evidence}</p><div className="ao-chips"><span>{edge.protocol}</span><span>{live ? numberOf(edge.count) + "건 관측" : "표본 대기"}</span></div></> :
            node && <><h3>{node.label}</h3><p>{node.description}</p><div className="ao-chips"><span>연결 {neighbors.length}개</span>{stats && <span>관측 {numberOf(stats.count)}건</span>}{node.endpoint_count > 0 && <span>API {numberOf(node.endpoint_count)}개</span>}</div></>}
        </div>
        <div className="ao-detail-links"><label>노드 탐색<select aria-label="관제 노드 선택" value={node?.id ?? ""} onChange={e => toNode(e.target.value)}>
          {network.nodes.map(n => <option key={n.id} value={n.id}>{n.label}</option>)}</select></label>
          <div className="ao-neighbors">{(edge ? [edge.source, edge.target].map(id => <button key={id} onClick={() => toNode(id)}>{nameOf(network.byId.get(id)!)} 상세 ↗</button>) :
            neighbors.map(e => <button key={e.id} onClick={() => { setPinned(null); setObservedOnly(false); setQuery(""); selectEdge(e.id); }}>{e.source === node?.id ? "→ " : "← "}{nameOf(network.byId.get(e.source === node?.id ? e.target : e.source)!)}{e.count > 0 && <b>{numberOf(e.count)}</b>}</button>))}</div>
        </div>
      </div>
      </>}
    </HoloPanel>
    <div className="ao-bottom"><SignalSpectrum live={live}/><TransmissionSamples live={live} openTraces={() => onView("traces")} showPath={showPath}/></div>
    <footer className="ao-footer"><p>현재 서버 프로세스의 60초 표본입니다. 빛의 이동은 관측된 호출 방향을 재생합니다.
      {(live?.api.window_truncated || live?.external.window_truncated) && <strong> 버퍼 한도로 일부 표본이 생략됐습니다.</strong>}</p>
      <button onClick={() => onView("stack")}>관측 범위 ↗</button><button onClick={() => setExplore(true)}>세션 · 시냅스 탐색 ↗</button></footer>
  </section>;
}
