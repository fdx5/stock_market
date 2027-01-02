import {useEffect,useState} from "react";
import {AdminAuthError,authedGet} from "../adminApi";
import {navigate} from "../router";
import "./investmentAdmin.css";
type Group=[string,number,number][];
type Stats={at:string;history:boolean;visits:number[];mix:number[];returning:number;actions:Group;devices:Group;sources:Group;traffic:Group;daysData:(string|number)[][];recent:(string|number)[][]};
const labels:Record<string,string>={visit:"페이지 진입",add:"신규 등록",edit:"수정",remove:"제외",import:"가져오기",export:"내보내기",snapshot:"암호화 이력",mobile:"모바일",desktop:"PC",human:"일반",automation:"자동화",suspected:"의심",declared_bot:"봇",direct:"직접",internal:"내부 이동",search:"검색",social:"소셜",referral:"외부",other:"기타"};
function Grid({title,cols,rows}:{title:string;cols:string[];rows:(string|number)[][]}){
 return <section><h3>{title}</h3><div><table><thead><tr>{cols.map(c=><th key={c}>{c}</th>)}</tr></thead>
 <tbody>{rows.map((r,i)=><tr key={i}>{r.map((v,j)=><td key={j}>{typeof v==="number"?v.toLocaleString():labels[v]??v}</td>)}</tr>)}</tbody></table>{!rows.length&&<p>기록 없음</p>}</div></section>
}
export default function InvestmentAdmin(){
 const [days,range]=useState(7),[tick,reload]=useState(0),[data,set]=useState<Stats>(),[err,fail]=useState(false);
 useEffect(()=>{
  let live=true;
  async function load(){
   try{const d=await authedGet<Stats>("/my-invest/stats?days="+days);if(live){set(d);fail(false)}}
   catch(e){if(live){if(e instanceof AdminAuthError)navigate("/admin");else fail(true)}}
  }
  set(undefined);fail(false);void load();
  const t=setInterval(()=>{if(!document.hidden)void load()},120000);
  return ()=>{live=false;clearInterval(t)}
 },[days,tick]);
 const header=["구분","건수","고유 브라우저"];
 return <section className="admin-panel iva"><div className="iva-head"><h2>내투자 이용 분석</h2>
 {[1,7,30,90].map(n=><button key={n} aria-pressed={days===n} onClick={()=>range(n)}>{n}일</button>)}<button onClick={()=>reload(tick+1)}>새로고침</button></div>
 {err?<p role="alert">통계를 불러오지 못했습니다.</p>:!data?<p>불러오는 중…</p>:<>
 <p>최근 {days}일 · {new Date(data.at).toLocaleString("ko-KR",{timeZone:"Asia/Seoul"})} KST · 이력 암호화 {data.history?"사용 가능":"키 설정 필요"}</p>
 <div className="iva-kpis">{["진입","세션","고유 브라우저","보유 상태로 방문","2일 이상 재방문","현재 보유"].map((n,i)=><div key={n}>{n}<b>{([...data.visits,data.returning,data.mix[4]][i]??0).toLocaleString()}</b></div>)}</div>
 <p>일반 방문 기준입니다. 동일인이 여러 기기나 브라우저를 쓰면 별도 집계됩니다. 현재 보유는 기간 내 브라우저별 마지막 기록 기준입니다.</p>
 <div className="iva-pair"><Grid title="기능 이용" cols={header} rows={data.actions}/><Grid title="방문 분류 · 전체" cols={header} rows={data.traffic}/>
 <Grid title="진입 경로" cols={header} rows={data.sources}/><Grid title="화면 유형" cols={header} rows={data.devices}/></div>
 <Grid title="보유 종목 수 · 브라우저 합계" cols={["국내 주식","국내 ETF","미국 주식","미국 ETF"]} rows={[data.mix.slice(0,4).map(x=>x||0)]}/>
 <Grid title="일별 추이 · KST" cols={["일자","진입","방문 기기","등록·수정·가져오기 기기","이력"]} rows={data.daysData}/>
 <Grid title="최근 활동 · 최대 60건" cols={["시각 (KST)","브라우저","기기","활동","국내","국내 ETF","미국","미국 ETF","유입"]} rows={data.recent.map(([t,...rest])=>[new Date(t).toLocaleString("ko-KR",{timeZone:"Asia/Seoul"}),...rest])}/>
 </>}</section>
}
