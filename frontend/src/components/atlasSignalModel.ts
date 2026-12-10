import type { AtlasArchitecture, AtlasEdge, AtlasNode, AtlasSnapshot } from "./systemAtlasApi";

export type SignalEdge = AtlasEdge & { count: number };
export const unassigned = "unassigned-http";
const shortNames: Record<string, string> = {
  client: "웹 · 모바일", graphics: "차트 · 3D", gateway: "API 게이트웨이",
  market: "증시 · 시세", community: "뉴스 · 커뮤니티", realestate: "부동산", prediction: "AI 예측",
  operations: "운영 · 분석", support: "후원 · 결제", cache: "TTL 캐시", database: "공유 DB",
  "estate-db": "부동산 DB", "ext-market": "금융 데이터", "ext-content": "뉴스 · 번역",
  "ext-spatial": "지도 · 공공", "ext-ai": "Claude", "ext-delivery": "메일 · 알림",
  "ext-pay": "외부 결제", "ext-resources": "외부 리소스", [unassigned]: "출발지 미확인",
};
export const nameOf = (node: AtlasNode) => shortNames[node.id] ?? node.label;
export const numberOf = (n?: number | null) => n == null ? "—" : n.toLocaleString("ko-KR");
export const duration = (ms?: number | null) => ms == null ? "—" : ms >= 1000 ? `${(ms / 1000).toFixed(2)} s` : `${Math.round(ms)} ms`;
export const clock = (s: number) => new Date(s * 1000).toLocaleTimeString("en-GB", { timeZone: "Asia/Seoul" });

export function signalNetwork(graph: AtlasArchitecture, live: AtlasSnapshot | null) {
  const nodes = [...graph.nodes];
  const byId = new Map(nodes.map(n => [n.id, n]));
  const edges = new Map<string, SignalEdge>();
  for (const edge of graph.edges) {
    edges.set(edge.id, { ...edge, count: edge.source === "gateway" ? live?.api.groups[edge.target]?.count ?? 0 : 0 });
  }
  function observe(source: string, target: string, count: number) {
    if (!count || !byId.has(source) || !byId.has(target)) return;
    const id = source + ":" + target;
    const declared = edges.get(id);
    edges.set(id, declared ? { ...declared, count } : {
      id, source, target, count, kind: "observed", protocol: "HTTP",
      evidence: source === unassigned ? "목적지별 HTTP 합계 중 서비스 출발 경로가 확인되지 않은 호출" : "요청 경로와 외부 HTTP 호스트의 런타임 집계",
    });
  }
  const assigned = new Map<string, number>();
  for (const [id, count] of Object.entries(live?.observed_edges ?? {})) {
    const [source, target] = id.split(":");
    observe(source, target, count);
    if (byId.has(source)) assigned.set(target, (assigned.get(target) ?? 0) + count);
  }
  for (const [target, stats] of Object.entries(live?.external.groups ?? {})) {
    const count = stats.count - (assigned.get(target) ?? 0);
    if (count <= 0 || !byId.has(target)) continue;
    if (!byId.has(unassigned)) {
      const node: AtlasNode = { id: unassigned, label: "출발지 미확인 HTTP", kind: "client", subtitle: "HTTP", color: "#8da5bb",
        description: "목적지는 관측됐지만 어느 서비스 요청에서 출발했는지 확인되지 않은 외부 호출입니다.", modules: [], endpoint_count: 0 };
      nodes.push(node);
      byId.set(node.id, node);
    }
    observe(unassigned, target, count);
  }
  return { nodes, byId, edges: [...edges.values()] };
}
export type Network = ReturnType<typeof signalNetwork>;
