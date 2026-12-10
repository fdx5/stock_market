import { useEffect, useMemo, useRef, useState } from "react";
import type { KeyboardEvent } from "react";
import type { AtlasNode } from "./systemAtlasApi";
import { nameOf, numberOf, unassigned } from "./atlasSignalModel";
import type { Network, SignalEdge } from "./atlasSignalModel";
import Icon from "./SystemAtlasIcon";

type Point = { x: number; y: number; radius: number };
type Props = {
  network: Network; selected: string; picked: string | null; visible: Set<string>;
  edgeVisible: (edge: SignalEdge) => boolean; onNode: (id: string) => void; onEdge: (id: string) => void;
  moving: boolean; speed: number;
};

function positions(nodes: AtlasNode[], small: boolean) {
  const points = new Map<string, Point>();
  const width = small ? 390 : 1080, height = small ? 570 : 530;
  const clients = nodes.filter(n => n.kind === "client" && n.id !== unassigned);
  const services = nodes.filter(n => n.kind === "service");
  const sinks = nodes.filter(n => n.kind === "storage" || n.kind === "external");
  function spread(items: AtlasNode[], x: number, start: number, end: number, radius: number) {
    items.forEach((n, i) => points.set(n.id, { x, y: items.length === 1 ? (start + end) / 2 : start + (end - start) * i / (items.length - 1), radius }));
  }
  spread(clients, small ? 39 : 91, small ? 168 : 198, small ? 61 : 335, small ? 10 : 17);
  spread(services, small ? 165 : 542, 89, height - 75, small ? 10 : 16);
  spread(sinks, small ? 284 : 892, 59, height - 40, small ? 6 : 9);
  points.set("gateway", { x: small ? 47 : 309, y: height * .51, radius: small ? 24 : 49 });
  points.set(unassigned, { x: small ? 44 : 119, y: height - 57, radius: small ? 10 : 14 });
  return { points, width, height };
}

function line(edge: SignalEdge, a: Point, b: Point, height: number) {
  if (edge.source === "graphics" && edge.target === "client") {
    const sign = Math.sign(b.y - a.y);
    return `M ${a.x - a.radius} ${a.y} Q ${a.x - a.radius - 14} ${a.y} ${a.x - a.radius - 14} ${a.y + sign * 14} V ${b.y - sign * 14} Q ${a.x - a.radius - 14} ${b.y} ${b.x - b.radius} ${b.y}`;
  }
  if (edge.source === "client" && edge.target === "gateway" && Math.abs(a.x - b.x) < 40)
    return `M ${a.x - a.radius} ${a.y} C 9 ${a.y + 35} ${b.x} ${b.y - 75} ${b.x} ${b.y - b.radius}`;
  const x = a.x + a.radius, end = b.x - b.radius;
  const mid = (end + x) / 2;
  if (edge.source === "client" && edge.target !== "gateway" || edge.source === unassigned) {
    const rail = edge.source === unassigned ? height - 11 : 27;
    return `M ${x} ${a.y} C ${x + 22} ${a.y} ${x + 20} ${rail} ${x + 60} ${rail} H ${end - 65} C ${end - 25} ${rail} ${end - 35} ${b.y} ${end} ${b.y}`;
  }
  return `M ${x} ${a.y} C ${mid} ${a.y} ${mid} ${b.y} ${end} ${b.y}`;
}

function activate(event: KeyboardEvent<SVGGElement>, action: () => void) {
  if (event.key === "Enter" || event.key === " ") { event.preventDefault(); action(); }
}

function Prism({ radius }: { radius: number }) {
  return <g transform={`scale(${radius / 49})`} aria-hidden="true">
    <circle r="85" fill="url(#ao-halo)"/>
    <g fill="none" stroke="currentColor">
      <g opacity=".42">{Array.from({ length: 48 }, (_, i) => <path key={i} transform={`rotate(${i * 7.5})`} d={i % 4 ? "M0 -61v2" : "M0 -65v6"} strokeWidth={i % 4 ? ".8" : "1.3"}/>)}</g>
      <circle r="62" opacity=".12"/><circle r="53" strokeDasharray="1 4" opacity=".52"/>
      <ellipse rx="71" ry="23" transform="rotate(-32)" opacity=".4"/>
      <ellipse rx="64" ry="17" transform="rotate(42)" opacity=".24"/>
      <circle r="47" strokeDasharray="40 9 2 20" opacity=".55"/>
    </g>
    <g stroke="#bfffee" strokeWidth=".8" strokeLinejoin="round">
      <path d="M0 -43 35 -7 0 40 -31 5Z" fill="url(#ao-glass)"/>
      <path d="M0 -43 5 0 -31 5Z" fill="#aaffee" fillOpacity=".66"/>
      <path d="M0 -43 35 -7 5 0Z" fill="#91ffdf" fillOpacity=".32"/>
      <path d="M-31 5 5 0 0 40Z" fill="#1b686e"/>
      <path d="M5 0 35 -7 0 40Z" fill="#63b8aa" fillOpacity=".5"/>
    </g>
    <circle r="3" cx="5" fill="white"/>
  </g>;
}

export function OpticalMap({ network, selected, picked, visible, edgeVisible, onNode, onEdge, moving, speed }: Props) {
  const stage = useRef<HTMLDivElement>(null);
  const [small, setSmall] = useState(false);
  useEffect(() => {
    const element = stage.current;
    if (!element) return;
    const measure = () => setSmall(element.clientWidth < 650);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  const layout = useMemo(() => positions(network.nodes, small), [network.nodes, small]);
  const { points, width, height } = layout;
  const active = network.edges.find(e => e.id === picked);
  const incoming = useMemo(() => {
    const totals = new Map<string, number>();
    for (const e of network.edges) totals.set(e.target, (totals.get(e.target) ?? 0) + e.count);
    return totals;
  }, [network]);
  return <div className="ao-stage" ref={stage}>
    <svg className="ao-map" viewBox={`0 0 ${width} ${height}`} role="group" aria-label="시스템 신호 방향 지도">
      <defs>
        <pattern id="ao-grid" width="22" height="22" patternUnits="userSpaceOnUse"><path d="M22 0H0V22" fill="none" stroke="#80c8d7" opacity=".065"/><circle cx="0" cy="0" r="1.1" fill="#b4eeff" opacity=".2"/></pattern>
        <radialGradient id="ao-halo"><stop stopColor="#72f2cf" stopOpacity=".34"/><stop offset="1" stopColor="#50e2c4" stopOpacity="0"/></radialGradient>
        <linearGradient id="ao-glass" x2=".7" y2="1"><stop stopColor="#e1fff5"/><stop offset=".48" stopColor="#48dcbd"/><stop offset="1" stopColor="#244f78"/></linearGradient>
        <marker id="ao-direction" viewBox="0 0 8 8" refX="8" refY="4" markerWidth="5.5" markerHeight="5.5" markerUnits="userSpaceOnUse" orient="auto"><path d="M0 0 8 4 0 8 2 4Z" fill="context-stroke"/></marker>
        <filter id="ao-bloom" x="-100%" y="-100%" width="300%" height="300%"><feGaussianBlur stdDeviation="2.4"/></filter>
      </defs>
      <rect width={width} height={height} fill="url(#ao-grid)"/>
      {(small ? [[18, "입력"], [147, "서비스"], [271, "저장소 / 외부"]] : [[44, "CLIENT"], [258, "API GATEWAY"], [510, "SERVICES"], [860, "STORAGE / EXTERNAL"]]).map(([x, label]) =>
        <text key={label} x={x} y="16" className="ao-lane">{label}</text>)}
      {network.edges.map((edge, i) => {
        const a = points.get(edge.source), b = points.get(edge.target);
        if (!a || !b || !edgeVisible(edge)) return null;
        const highlight = edge.id === picked, observed = edge.count > 0;
        const color = network.byId.get(edge.source === "gateway" ? edge.target : edge.source)!.color;
        const path = line(edge, a, b, height);
        return <g key={edge.id} className="ao-link" data-observed={observed} opacity={picked && !highlight ? .17 : 1}>
          {(observed || highlight) && <path d={path} fill="none" stroke={color} strokeWidth="6" opacity=".14"/>}
          <path d={path} fill="none" stroke={highlight ? "#e1fff3" : color} strokeWidth={observed || highlight ? 1.8 : 1} opacity={observed || highlight ? .92 : .42} strokeDasharray={observed ? undefined : "2 4"} markerEnd="url(#ao-direction)"/>
          {observed && moving && <g pointerEvents="none"><animateMotion dur={`${(3.4 + i % 4 * .27) / speed}s`} begin={`${-i * .61}s`} path={path} repeatCount="indefinite" rotate="auto"/>
            <path d="M-13 0H1" stroke={color} strokeWidth="3" strokeLinecap="round" opacity=".7"/><circle r="3.8" fill={color} filter="url(#ao-bloom)"/><circle r="1.7" fill="white"/></g>}
          <path className="ao-link-hit" d={path} fill="none" stroke="transparent" strokeWidth="9" onClick={() => onEdge(edge.id)}><title>{nameOf(network.byId.get(edge.source)!)} → {nameOf(network.byId.get(edge.target)!)} · {edge.count}건</title></path>
        </g>;
      })}
      {network.nodes.map(node => {
        const point = points.get(node.id);
        if (!point) return null;
        const { x, y, radius } = point;
        const terminal = node.kind === "storage" || node.kind === "external";
        const prism = node.kind === "gateway";
        const chosen = active ? active.source === node.id || active.target === node.id : selected === node.id;
        const select = () => onNode(node.id);
        return <g key={node.id} transform={`translate(${x},${y})`} className="ao-node" style={{ color: node.color }} opacity={visible.has(node.id) ? 1 : .18}
          role="button" tabIndex={visible.has(node.id) ? 0 : -1} aria-label={node.label} aria-pressed={chosen} onClick={select} onKeyDown={e => activate(e, select)}>
          <title>{node.label} · {node.subtitle}</title>
          {!small && (incoming.get(node.id) ?? 0) > 0 && <g aria-hidden="true">
            <circle r={radius + 4} fill="none" stroke="currentColor" opacity=".42" strokeDasharray="2 2"/>
            <text x={radius + 9} y={terminal ? 19 : -7} className="ao-node-traffic">{numberOf(incoming.get(node.id))}건</text>
          </g>}
          <rect x={-radius - 6} y={-radius - 6} width={terminal ? (small ? 108 : 173) : 2 * radius + 12} height={2 * radius + 17} fill="transparent"/>
          {prism ? <Prism radius={radius}/> : <g>
            {chosen && <circle r={radius + 5} fill="none" stroke="currentColor" strokeDasharray="3 3"/>}
            <path d={`M0 ${-radius} l${radius} ${radius * .5} v${radius} l${-radius} ${radius * .5} l${-radius} ${-radius * .5} v${-radius}Z`} fill="#0c1926" stroke="currentColor"/>
            {terminal ? <circle r={radius * .35} fill="currentColor"/> : <g transform={`translate(${-radius * .6},${-radius * .6})`}><Icon name={node.id} size={radius * 1.2}/></g>}
          </g>}
          <text className="ao-name" x={terminal ? radius + 8 : 0} y={terminal ? 4 : radius + (prism ? 22 : 17)} textAnchor={terminal ? "start" : "middle"}>{nameOf(node)}</text>
          {!small && !terminal && <text className="ao-id" y={radius + (prism ? 39 : 31)} textAnchor="middle">{node.id.toUpperCase()}</text>}
        </g>;
      })}
    </svg>
  </div>;
}

export function SignalMatrix({ network, selected, picked, edgeVisible, onEdge }: Pick<Props, "network" | "selected" | "picked" | "edgeVisible" | "onEdge">) {
  const links = network.edges.filter(edgeVisible);
  const cells = new Map(links.map(e => [e.id, e]));
  const sources = new Set(links.map(e => e.source)), targets = new Set(links.map(e => e.target));
  const columns = network.nodes.filter(n => targets.has(n.id));
  return <div className="ao-matrix-scroll" tabIndex={0} aria-label="출발지와 도착지별 연결 행렬">
    {links.length ? <table className="ao-matrix"><caption>발신 ↓　수신 →</caption><thead><tr><th scope="col">발신 영역</th>{columns.map(n => <th scope="col" key={n.id}>{nameOf(n)}</th>)}</tr></thead>
      <tbody>{network.nodes.filter(n => sources.has(n.id)).map(node => <tr key={node.id}><th scope="row" style={{ color: node.color }}>{nameOf(node)}</th>{columns.map(target => {
        const edge = cells.get(node.id + ":" + target.id);
        return <td key={target.id}>{edge && <button className={edge.count ? "ao-observed" : ""} aria-pressed={picked === edge.id} data-near={node.id === selected} onClick={() => onEdge(edge.id)}
          aria-label={`${nameOf(node)} → ${nameOf(target)} · ${edge.count ? numberOf(edge.count) + "건 관측" : "구조 연결"}`}>{edge.count ? numberOf(edge.count) : "◇"}</button>}</td>;
      })}</tr>)}</tbody></table> : <p className="ao-empty">조건에 맞는 연결이 없습니다.</p>}
  </div>;
}
