import { useEffect, useRef, useState } from "react";
import {book,hasCash,cashValue,type Cash, evaluate, id, KEY, MAX, money, decimalText, priceText, ratio, totals, type Holding, type Row, type Bar} from "./model";
import {consentKey, loadBook, persist, report, storage, usePrices} from "./data";
import {Editor,CashEditor, Importer, Sheet, Mark} from "./Editor";
import "./investment.css";

const palette=["#75e4c2","#ffcb72","#91aaff","#dd9eed","#6cd4ff","#91a6ac"];
const phase:Record<string,string>={pre:"프리",regular:"정규",post:"애프터",overnight:"야간",pause:"휴식",closed:"장 마감"};
const kst=(seconds:number,date=false)=> new Date((seconds+32400)*1000).toISOString().slice(date?5:11,19).replace("T"," ");
function tone(x:number|bigint|null){return x===null||x===0||x===0n?"":x>0?"iv-up":"iv-down"}
function Animated({value,hide=false}:{value:string;hide?:boolean}){
  const old=useRef(value);
  const down = (x:string) => Number(x.replace("−","-").replace(/[^0-9.-]/g,""));
  useEffect(()=>{old.current=value},[value]);
  return <span className="iv-roll">{hide?"••••":<span key={value} className={old.current===value?"":down(value)<down(old.current)?"iv-move iv-fall":"iv-move"}>{value}</span>}</span>
}
function Change({pct,label,day=false}:{pct:number|null;label:string;day?:boolean}){
  const direction=pct===null?"":pct>0?"▲":pct<0?"▼":"";
  const strength=pct===null||pct===0?"flat":Math.abs(pct)>=5?"high":Math.abs(pct)>=2?"mid":"low";
  return <span className={"iv-change iv-"+strength+" "+tone(pct)}>
    {day&&<span className="iv-day-label">전일</span>}
    {direction&&<span className="iv-arrow" aria-hidden="true">{direction}</span>}
    <Animated value={label}/>
  </span>
}
function Trend({bars,quiet}:{bars:Bar[];quiet:string}){
  const last=bars[bars.length-1];
  if(!last || quiet)return <div className="iv-trend iv-dormant">{quiet||"수집 대기"}</div>;
  const max=Math.max(...bars.map(b=>Math.abs(b.close-b.open)),1e-9);
  return <div className="iv-trend" role="img" aria-label={"30초 가격 변동 "+bars.map(b=>(b.close-b.open).toFixed(4)).join(", ")}>
    {Array.from({length:12},(_,i)=>{
      const b=bars.find(x=>x.bucket===last.bucket+i-11);
      const delta=b?b.close-b.open:0;
      return <i key={i} title={b?kst(b.bucket*30)+" · "+b.open+" → "+b.close:undefined}>
        {b&&<b className={tone(delta)} style={{height:Math.max(2,Math.abs(delta)/max*19),...(delta>0?{bottom:"50%"}:{top:"50%"})}}/>}
      </i>
    })}
  </div>
}
function Ring({segments,center}:{segments:{name:string;share:number}[];center:string}){
  let cursor=0;
  const slices=segments.map((s,i)=>{
    const start=cursor;cursor+=s.share;
    return palette[i]+" "+start+"% "+cursor+"%";
  });
  return <div className="iv-allocation">
    <div className="iv-ring" aria-hidden="true" style={{background:slices.length?"conic-gradient("+slices.join(",")+")":undefined}}>
      <div><b>{center}</b><small>자산 비중</small></div>
    </div>
    <div className="iv-legend">{segments.map((v,i)=><div key={i}><i style={{background:palette[i]}}/><span title={v.name}>{v.name}</span><b>{v.share.toFixed(1)}%</b></div>)}
    {!segments.length&&<small>평가액 확인 중</small>}</div>
  </div>
}
const jsonWarning="파일에는 종목명과 평균단가, 보유 수량, 예수금이 그대로 들어 있습니다. 개인 기기에만 보관하세요.";
type Mode="cash"|"add"|"import"|"edit"|"export"|"privacy"|null;
const titles={cash:"예수금 관리",add:"종목 추가",import:"백업 복원",edit:"보유 종목 수정",export:"백업 저장",privacy:"저장 및 분석 설정"};
export default function InvestmentPage(){
  const [state,set]=useState(loadBook);
  const {items,cash,raw,problem}=state;
  const cashSet=hasCash(cash), started=items.length>0||cashSet, usd=cash.usd!=="0";
  const {feed,bars,offline,pending,refresh}=usePrices(items,usd);
  const [mode,dialog]=useState<Mode>(null),[selected,select]=useState<Holding>();
  const [allocation,breakdown]=useState<"stocks"|"types">("stocks");
  const [hide,mask]=useState(()=>storage(KEY+".mask")==="1");
  const [filter,scope]=useState("전체"),[order,sort]=useState("value");
  const [notice,tell]=useState(""),[failure,fail]=useState("");
  const [consent,allow]=useState(()=>storage(consentKey)==="1");
  const [historyError,historyFail]=useState(false);
  const seen=useRef(false), sent=useRef("");
  const rows=items.map(h=>evaluate(h,feed?.quotes[id(h)]));
  const fx=feed?.fx?.rate||null;
  const total=totals(rows,fx);
  const known=items.length-total.missing;
  const funds=cashValue(cash,fx);
  const assets=total.value+funds.value;
  const partial=known!==items.length||funds.missing;
  const portion={name:"예수금",share:ratio(funds.value,assets)??0};
  const parts=rows.map((r,i)=>({name:r.h.name,share:ratio(total.parts[i],assets)??0})).filter(r=>r.share>0).sort((a,b)=>b.share-a.share);
  const limit=portion.share?4:5;
  const segments=parts.length>limit+1?[...parts.slice(0,limit),{name:"기타 "+(parts.length-limit)+"종목",share:parts.slice(limit).reduce((n,x)=>x.share+n,0)}]:parts;
  if(portion.share)segments.push(portion);
  const byType=["국내 주식","국내 ETF","미국 주식","미국 ETF"].map((name,i)=>{
    const amount=rows.reduce((sum,r,j)=>sum+((r.h.market==="US"?2:0)+Number(r.h.etf)===i?total.parts[j]:0n),0n);
    return {name,share:ratio(amount,assets)??0};
  }).filter(x=>x.share>0);
  if(portion.share)byType.push(portion);
  const shown=rows.filter(({h})=>filter==="전체"|| (filter==="ETF"?h.etf:filter===h.market));
  const comparable=(r:Row)=>{
    if(!r.quote)return -Infinity;
    if(order==="pct")return r.quote.pct;
    if(order==="day")return r.quote.dayPct??-Infinity;
    return Number(order==="gain"?r.quote.gain:r.quote.value)*(r.h.market==="KR"?1:fx??0);
  };
  if(order!=="original")shown.sort((a,b)=>comparable(b)-comparable(a));
  function open(m:Mode,h?:Holding){select(h);fail("");dialog(m)}
  useEffect(()=>{
    if(!seen.current){seen.current=true;void report("visit",items)}
    const sync=(e:StorageEvent)=>{
      if(e.key===KEY || e.key===null){set(loadBook());open(null);tell("다른 탭의 변경사항을 반영했습니다.")}
      if(e.key===consentKey || e.key===null)allow(storage(consentKey)==="1");
    };
    window.addEventListener("storage",sync);
    return ()=>window.removeEventListener("storage",sync);
  },[]);
  useEffect(()=>{
    if(!notice)return;
    const t=setTimeout(()=>tell(""),4000);
    return ()=>clearTimeout(t);
  },[notice]);
  useEffect(()=>{
    // Snapshot on entry or change, never on every price tick.
    if(!consent||offline||pending||!feed||!items.length||!rows.some(r=>r.quote))return;
    const key=JSON.stringify(items)+"|"+Math.floor((feed.checked+32400)/86400)+"|"+known;
    if(sent.current===key)return;
    const timer=setTimeout(()=>{
      sent.current=key;
      void report("snapshot",items,rows).then(ok=>historyFail(!ok));
    },650);
    return ()=>clearTimeout(timer);
  },[raw,feed,offline,pending,consent]);
  function commit(next:Holding[],action:"add"|"edit"|"remove"|"import"|"cash",balance:Cash=cash){
    if(problem)throw Error(problem);
    if(next.length>MAX)throw Error("최대 100종목까지 등록할 수 있습니다.");
    let saved;
    try{saved=persist(next,raw,balance)}catch(err){throw Error(err instanceof DOMException?"기기 저장 공간과 권한을 확인해 주세요.":(err as Error).message)}
    if(action!=="cash"){
      sent.current="";
      void report(action,next);
    }
    set({items:next,cash:balance,raw:saved,problem:""});
    scope("전체");open(null);
    tell(action==="cash"?"예수금을 저장했습니다.":action==="import"?"이 브라우저에 목록을 불러왔습니다.":action==="remove"?"보유 목록에서 제외했습니다.":"이 브라우저에 저장했습니다.");
  }
  function download(){
    const url=URL.createObjectURL(new Blob([JSON.stringify(book(items,cash),null,2)],{type:"application/json"}));
    const a=document.createElement("a");
    a.download="kospimap-"+new Date().toISOString().slice(0,10)+".json";a.href=url;
    document.body.appendChild(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),30000);
    void report("export",items);open(null);tell("다른 기기에서 ‘백업 복원’을 선택하세요.");
  }
  const editor=<Editor items={items} selected={mode==="edit"?selected:undefined} save={h=>{
    const old=items.some(x=>id(x)===id(h));
    commit(old?items.map(x=>id(x)===id(h)?h:x):[...items,h],old?"edit":"add");
  }} remove={h=>{try{commit(items.filter(x=>id(x)!==id(h)),"remove")}catch(e){fail((e as Error).message)}}}/>;
  const active=["KR","US"].some(m=>items.some(h=>h.market===m)&&feed&&!["closed","pause"].includes(feed.sessions[m as "KR"|"US"]));
  const stats=(v:bigint|null,signed=true)=>known&&v!==null?money(v,"KR",signed):"—";
  const backed=items.some(h=>h.market==="US");
  const hasKR=items.some(h=>h.market==="KR");
  return <section className="iv" data-track="self" aria-label="내투자">
    <div className="iv-top">
      <div className="iv-name"><svg className="iv-sign" width="34" height="34" viewBox="0 0 36 36" fill="none" aria-hidden="true"><rect width="36" height="36" rx="11" fill="currentColor" opacity=".12"/><path d="M9 25v-6m8 6V14m8 11V9" stroke="currentColor" strokeWidth="4" strokeLinecap="round"/></svg><h1>내투자</h1><span> {items.length}종목</span></div>
      <div className="iv-actions">
        {started&&<button onClick={()=>{mask(!hide);try{localStorage.setItem(KEY+".mask",hide?"0":"1")}catch{}}} aria-pressed={hide}>{hide?"금액 보기":"금액 숨김"}</button>}
        {started&&<button onClick={()=>open("export")}>백업 저장</button>}
        <button onClick={()=>open("import")}>백업 복원</button>
        {!started&&<button onClick={()=>open("cash")}>＋ 예수금</button>}
        {started&&<button className="iv-main" onClick={()=>open("add")}>＋ 종목 추가</button>}
      </div>
    </div>
    {problem&&<p className="iv-error" role="alert">{problem}</p>}
    {notice&&<div role="status" className="iv-toast">{notice}</div>}
    {!started?<div className="iv-empty iv-box">
      <div className="iv-start"><span className="iv-tag">주식 · ETF　/　한국 · 미국</span>
        <h2>내 투자, 지금 얼마일까요?</h2>
        <p>종목을 찾고 평균단가와 보유 수량을 입력하세요.</p>
        {editor}
        <button className="iv-plain" onClick={()=>open("import")}>이전에 저장한 보유 목록 복원하기 ↗</button>
      </div>
      <div className="iv-demo">
        <div className="iv-between"><b>총평가액과 자산 비중</b><span className="iv-badge">화면 예시</span></div>
        <div className="iv-example-money">12,480,000원</div><b className="iv-up">+480,000원　+4.00%</b>
        <Ring center="4종목" segments={[{name:"국내 주식",share:42},{name:"미국 주식",share:28},{name:"국내 ETF",share:18},{name:"미국 ETF",share:12}]}/>
        <small>등록하면 내 종목의 실제 평가 비중으로 바뀝니다.</small>
      </div>
    </div>:<>
      {(!!items.length||usd)&&<div className="iv-status">
        <div><i className={active&&!offline?"iv-on":""}/>{offline?"시세 연결 지연":!feed?"시세 확인 중":!items.length?"환율 조회":active?"10초 갱신":"장 마감"}
        {feed&&<small>{kst(feed.checked)} KST 조회</small>}</div>
        <button onClick={refresh} disabled={pending}>↻ {pending?"조회 중":"새로고침"}</button>
      </div>}
      {funds.missing&&<p className="iv-warning">환율 확인 전까지 달러 예수금은 총자산과 비중에서 제외됩니다.</p>}
      {offline&&<p className="iv-error" role="alert">갱신에 실패했습니다. 마지막 조회값이며 현재 시세와 다를 수 있습니다.</p>}
      {feed&&total.missing>0&&<p className="iv-warning">시세{backed&&!fx?" 또는 환율":""} 미확인 {total.missing}종목은 합계와 비중에서 제외했습니다.</p>}
      <div className="iv-overview">
        <section className="iv-summary iv-box">
          <div className="iv-between"><h2>{partial?"확인된 자산":"총자산"}</h2><small>원화 기준{items.length?" · "+known+"/"+items.length+"종목":""}</small></div>
          <div className="iv-total"><Animated hide={hide} value={known||funds.value?money(assets):"—"}/></div>
          <div className="iv-balances">
            <div><small>주식 · ETF 평가액</small><b><Animated hide={hide} value={items.length?stats(total.value,false):"0원"}/></b></div>
            <button className="iv-funds" onClick={()=>open("cash")} aria-label="예수금 관리">
              <span><small>예수금</small><em>{cashSet?"수정":"＋ 입력"}</em></span>
              <b>{!cashSet?"0원":hide?"••••":funds.missing?(cash.krw==="0"?"환율 대기":money(funds.value)+"만 반영"):money(funds.value)}</b>
              {usd&&!hide&&<small>{priceText(cash.krw,"KR")} + {priceText(cash.usd,"US")}</small>}
            </button>
          </div>
          {!!items.length&&<><div className="iv-return"><span>투자손익</span><b className={tone(total.gain)}><Animated hide={hide} value={stats(total.gain)}/></b><Change pct={total.pct} label={total.pctText}/></div>
          <div className="iv-metrics">{([["매입금액",total.cost],["전일 대비",total.day],["수익 합계",total.profits],["손실 합계",total.losses]] as const).map(([name,v],i)=>
            <div key={name}><small>{name}</small><b className={i?tone(v):""}><Animated value={stats(v,!!i)} hide={hide}/></b></div>)}</div></>}
        </section>
        <section className="iv-box iv-mix"><div className="iv-between"><h2>자산 비중</h2><div className="iv-tabs iv-segment"><button aria-pressed={allocation==="stocks"} onClick={()=>breakdown("stocks")}>종목별</button><button aria-pressed={allocation==="types"} onClick={()=>breakdown("types")}>유형별</button></div></div>
          <Ring center={known?known+"종목":funds.value?"예수금":"대기"} segments={allocation==="stocks"?segments:byType}/>
        </section>
      </div>
      <div className="iv-sessions">
        {hasKR&&<span>한국　{feed?phase[feed.sessions.KR]:"—"}</span>}
        {backed&&<span>미국　{feed?phase[feed.sessions.US]:"—"}</span>}
        {(backed||usd)&&<span>USD/KRW　{fx?priceText(fx,"KR"):"미확인"}</span>}
      </div>
      {!items.length?<div className="iv-blank iv-box">보유한 주식이나 ETF도 추가해 보세요. <button onClick={()=>open("add")}>종목 추가</button></div>:<>
      <div className="iv-list iv-box">
        <div className="iv-controls"><h2>보유 종목</h2>
          <div className="iv-tabs">{[["전체","전체"],["KR","국내"],["US","미국"],["ETF","ETF"]].map(([k,v])=>
            <button key={k} aria-pressed={filter===k} onClick={()=>scope(k)}>{v}</button>)}</div>
          <select aria-label="종목 정렬" value={order} onChange={e=>sort(e.target.value)}>
            <option value="value">평가액순</option><option value="pct">수익률순</option><option value="gain">손익순</option><option value="day">등락률순</option><option value="original">등록순</option>
          </select>
        </div>
        <div className="iv-grid iv-head"><span>종목 · 보유 수량</span><span>현재가 · 전일 대비</span><span>30초 변동</span><span>평균단가 · 매입액</span><span>평가액</span><span>평가손익 · 수익률</span><span>관리</span></div>
        {!shown.length&&<p className="iv-blank">이 조건의 종목이 없습니다. <button onClick={()=>scope("전체")}>전체 보기</button></p>}
        {shown.map(({h,quote:q,cost})=>{
          const m=h.market, key=id(h);
          const trading=feed&&!["closed","pause"].includes(feed.sessions[m]);
          const delayed=feed&&q&&trading&&feed.checked-q.at>180;
          const value=(amount:bigint)=>hide?"••••":money(amount,m);
          return <article className="iv-grid iv-row" key={key}>
            <div className="iv-stock"><Mark item={h}/><b title={h.name}>{h.name}</b><small>{h.code} · {m}{h.etf?" ETF":""} · {hide?"••":decimalText(h.qty)}주</small></div>
            <div className="iv-quote"><b><span className="iv-mobile">현재 </span><Animated value={q?priceText(q.price,m):pending?"조회 중":"미확인"}/></b>
             <small><Change day pct={q?.dayPct??null} label={q?.dayText??"—"}/></small></div>
            <div className="iv-chart"><Trend bars={bars[key]||[]} quiet={!q?"시세 대기":offline?"연결 지연":!trading?"장 마감":delayed?"체결 대기":""}/></div>
            <div className="iv-cost"><b><span className="iv-mobile">평단 </span>{hide?"••••":priceText(h.avg,m)}</b><small>매입 {value(cost)}</small></div>
            <div className="iv-val"><b><span className="iv-mobile">평가 </span>{q?value(q.value):"—"}</b><small>{q&&m==="US"&&fx&&!hide?"≈ "+money(totals([evaluate(h,q)],fx).value):""}</small></div>
            <div className={"iv-profit "+tone(q?.gain??null)}><b><Animated hide={hide} value={q?money(q.gain,m,true):"—"}/></b><strong><Change pct={q?.pct??null} label={q?.pctText??"—"}/></strong></div>
            <button className="iv-edit" aria-label={h.name+" 수정"} onClick={()=>open("edit",h)}>수정</button>
            <small className="iv-stamp">{q?(delayed?"최근 체결 · ":"")+(q.source==="naver_nxt"?"NXT ":q.source==="krx_single"?"KRX 시간외 ":m==="KR"?"KRX ":"미국 ")+(q.source==="krx_single"?"":phase[q.phase]??"")+" · "+kst(q.at,true)+" KST":"시세가 확인되면 자동 반영됩니다."}</small>
          </article>
        })}
      </div>
      <p className="iv-note">30초마다 새 막대가 시작되고 10초마다 갱신됩니다. 각 막대는 직전 구간의 마지막 관측가 대비 변동이며 최대 6분간 표시됩니다. 체결이 없거나 장이 닫히면 막대를 만들지 않습니다.</p></>}
    </>}
    <div className="iv-foot">
      <p>보유 목록과 예수금은 이 브라우저에 저장됩니다. 기기 간 자동 동기화는 지원하지 않습니다. 브라우저 데이터를 지우기 전에 ‘백업 저장’으로 파일을 받아 두세요.</p>
      <button onClick={()=>open("privacy")}>저장 및 분석 설정 {consent?"· 동의 중":""}</button>
    </div>
    {historyError&&consent&&<p className="iv-warning">분석 이력을 전송하지 못했습니다. 기기의 보유 목록은 그대로 유지됩니다.</p>}
    <details className="iv-notes"><summary>시세 출처와 수익률 계산 기준</summary>
      <p>총자산은 주식·ETF 평가액에 원화와 달러 예수금을 더한 금액입니다. 예수금은 손익과 수익률에서 제외합니다.</p>
      <p>평가손익은 (현재가 − 평균단가) × 보유 수량입니다. 수익률은 평가손익을 매입금액으로 나눈 값입니다. 배당·수수료·세금·실현손익은 포함하지 않습니다.</p>
      <p>한국은 네이버 금융의 정규장과 NXT 등 시간외 시세, 미국은 Yahoo Finance의 정규장과 더 최근의 시간외 체결을 사용합니다. 빨간색 ▲는 상승, 파란색 ▼는 하락, 회색은 보합이나 값 없음입니다. 등락 폭이 2%, 5%에 도달하면 색이 진해집니다. 전일 대비는 공급사 기준 전일 종가와 비교하며 미국 프리·야간은 최근 정규장 종가와 비교합니다.</p>
      <p>미국 종목의 평가액과 매입금액을 모두 조회 시점의 하나은행 고시환율로 환산합니다. 매수 당시 환율을 적용한 실제 환차손익은 포함하지 않습니다. 총수익률은 합산 매입금액 기준입니다.</p>
      <p>체결 시각은 한국 시간입니다. 화면이 열린 동안 시세를 요청하며 휴장·거래 정지·공급사 지연에 따라 마지막 체결 가격이 표시될 수 있습니다.</p>
    </details>
    {mode&&<Sheet title={titles[mode]} close={()=>open(null)}>
      {mode==="cash"?<CashEditor cash={cash} fx={fx} save={balance=>commit(items,"cash",balance)}/>:mode==="import"?<Importer items={items} cash={cash} save={(next,balance)=>commit(next,"import",balance)}/>:mode==="export"?<>
        <p>{cashSet?(items.length?items.length+"종목과 예수금을":"예수금을"):items.length+"종목을"} 파일로 저장합니다. 휴대폰이나 PC로 파일을 옮긴 다음, 내투자에서 ‘백업 복원’을 누르고 파일을 선택하세요.</p><p className="iv-warning">{jsonWarning}</p>
        <button className="iv-wide iv-main" onClick={download}>백업 파일 저장하기</button></>:mode==="privacy"?<>
        <p>예수금과 보유 수량은 서버에 보내지 않습니다. 시세 조회 시 시장과 종목코드를 전송합니다. 방문·등록·수정·파일 이동과 자산 유형별 종목 수는 무작위 브라우저 식별자로 집계합니다.</p>
        <label className="iv-check"><input type="checkbox" checked={consent} onChange={e=>{
          const v=e.target.checked;
          try{localStorage.setItem(consentKey,v?"1":"0");allow(v);sent.current="";historyFail(false)}catch{fail("브라우저 저장 권한을 확인하세요.")}
        }}/>종목별 투자 이력 분석에 동의합니다 (선택)</label>
        <p>동의하면 재방문 및 목록 변경 시 종목코드, 평균단가, 평가수익률과 시세 시각을 서비스 이용 분석을 위해 서버에 암호화해 보관합니다. 해제하면 이후 전송을 중단합니다. 기존 이력은 유지됩니다. 동의하지 않아도 모든 기능을 사용할 수 있습니다.</p>
        <button className="iv-main iv-wide" onClick={()=>open(null)}>확인</button></>:editor}
      {failure&&<p className="iv-error" role="alert">{failure}</p>}
    </Sheet>}
  </section>
}
