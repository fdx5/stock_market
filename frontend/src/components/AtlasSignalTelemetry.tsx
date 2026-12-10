import { useMemo, useState } from "react";
import { HoloPanel } from "../neo/NeoComponents";
import type { AtlasEvent, AtlasSnapshot } from "./systemAtlasApi";
import { clock, duration, numberOf } from "./atlasSignalModel";

export function SignalSpectrum({ live }: { live: AtlasSnapshot | null }) {
  const channels = [
    { label: "API 요청", color: "#75e9d0", data: live?.api },
    { label: "외부 HTTP", color: "#c1a5ff", data: live?.external },
  ];
  const max = Math.max(1, ...channels.flatMap(c => c.data?.breakdown?.timeline.map(t => t.count) ?? []));
  return <HoloPanel className="ao-panel ao-spectrum">
    <header><div><small>TRAFFIC SPECTRUM</small><h3>지난 60초의 파형</h3></div><span>5초 단위</span></header>
    {channels.map(channel => <div className="ao-wave" key={channel.label}>
      <div><b>{channel.label}</b><strong>{numberOf(channel.data?.count)} <small>건</small></strong></div>
      <div className="ao-bins" role="img" aria-label={channel.label + " 5초별 호출 수 " + (channel.data?.breakdown?.timeline.map(b => b.count).join(", ") || "수신 대기")}>
        {channel.data?.breakdown?.timeline.map(bin => <i key={bin.at} title={`${clock(bin.at)} · ${bin.count}건 · 실패 ${bin.errors}건`}>
          <span style={{ height: `${100 * bin.count / max}%`, background: channel.color }}/>{bin.errors > 0 && <em style={{ height: `${100 * bin.errors / max}%` }}/>}</i>)}
      </div>
    </div>)}
    <div className="ao-axis"><span>−60초</span><span>−30초</span><span>수신 시점</span></div>
  </HoloPanel>;
}

type Sample = { key: string; event: AtlasEvent; channel: string; calls: AtlasEvent[]; total?: number };
export function TransmissionSamples({ live, openTraces, showPath }: {
  live: AtlasSnapshot | null; openTraces: () => void; showPath: (request: AtlasEvent, calls: AtlasEvent[], external: boolean) => void;
}) {
  const [key, setKey] = useState("");
  const samples = useMemo(() => {
    const traces = new Map(live?.traces?.map(t => [t.request.id, t]));
    const requests = new Map((live?.api.recent ?? []).map(e => [e.id, e]));
    for (const t of traces.values()) requests.set(t.request.id, t.request);
    const rows: Sample[] = Array.from(requests.values(), event => ({
      key: `api-${event.id}-${event.ts}`, event, channel: "API", calls: traces.get(event.id)?.calls ?? [], total: traces.get(event.id)?.external_count,
    }));
    for (const event of live?.external.recent ?? []) rows.push({ key: `http-${event.id}-${event.ts}`, event, channel: "HTTP", calls: [] });
    return rows.sort((a, b) => b.event.ts - a.event.ts);
  }, [live]);
  const sample = samples.find(r => r.key === key) ?? samples.find(r => r.calls.length) ?? samples[0];
  const events = sample ? [sample.event, ...sample.calls].sort((a, b) => a.ts - a.ms / 1000 - (b.ts - b.ms / 1000)) : [];
  const start = Math.min(...events.map(e => e.ts * 1000 - e.ms)), end = Math.max(...events.map(e => e.ts * 1000));
  const span = Math.max(1, end - start);
  return <HoloPanel className="ao-panel ao-transmission">
    <header><div><small>REQUEST WATERFALL</small><h3>전달 과정</h3></div><button onClick={openTraces}>요청 추적 ↗</button></header>
    {sample ? <>
      <select aria-label="전달 표본 선택" value={sample.key} onChange={e => setKey(e.target.value)}>{samples.map(s =>
        <option key={s.key} value={s.key}>{clock(s.event.ts)}　{s.channel}　{s.event.route || s.event.host}　{s.event.status || "ERR"}</option>)}</select>
      <div className="ao-waterfall">{events.map(e => {
        const parent = e === sample.event;
        const left = Math.max(0, (e.ts * 1000 - e.ms - start) / span * 100);
        return <div className="ao-span" key={(parent ? "root" : "child") + e.id}>
          <div><small>{parent ? sample.channel : "↳ HTTP"}</small><code>{parent && sample.channel === "API" ? e.route : e.host}</code><b>{duration(e.ms)}</b></div>
          <div className="ao-span-track"><i data-fail={e.status >= 400 || !e.status} data-child={!parent} style={{ left: `${left}%`, width: `${Math.min(100 - left, e.ms / span * 100)}%` }}/></div>
        </div>;
      })}</div>
      <p>{sample.channel === "HTTP" ? `HTTP ${sample.event.status || "전송 실패"} · ${sample.event.route || "연결된 API 경로 없음"}` :
        `API ${sample.event.status || "전송 실패"} · ${sample.total == null ? "요청 연계 표본 없음" : "연결된 외부 호출 " + numberOf(sample.total) + "건"}`}
        {sample.total != null && sample.total > sample.calls.length && ` · ${sample.calls.length}건 표시`}</p>
      <button className="ao-show-path" onClick={() => showPath(sample.event, sample.calls, sample.channel === "HTTP")}>이 표본의 경로 보기 ↑</button>
    </> : <p className="ao-empty">{live ? "최근 구간에 완료된 호출이 없습니다." : "첫 요청 표본을 기다리고 있습니다."}</p>}
  </HoloPanel>;
}
