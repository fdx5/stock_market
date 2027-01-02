import StockLogo from "../components/StockLogo";
import {useEffect,useRef,useState, type ReactNode} from "react";
import {api} from "../api/client";
import {decimal,decode,readBook,parseCash,cashValue,hasCash,ZERO,type Cash,evaluate,id,merge,money,priceText, type Holding,type SymbolInfo} from "./model";

export function Mark({item}:{item:SymbolInfo}){
  return <StockLogo code={item.code} name={item.name} assetType={item.etf?"etf":"stock"} className="iv-mark"/>;
}
export function Sheet({title,close,children}:{title:string;close:()=>void;children:ReactNode}){
  const ref=useRef<HTMLDialogElement>(null);
  useEffect(()=>{
    const d=ref.current!;
    d.showModal();
    return ()=>d.close();
  },[]);
  return <dialog ref={ref} className="iv-sheet" aria-labelledby="iv-sheet-title" onCancel={close}
    onClick={e=>{if(e.target===ref.current)close()}}>
    <div><header><h2 id="iv-sheet-title">{title}</h2><button aria-label="닫기" className="iv-ico" onClick={close}>×</button></header>{children}</div>
  </dialog>;
}
const starters=["삼성전자","KODEX 200","AAPL","VOO"];
type Props={
  items:Holding[]; selected?:Holding; save:(h:Holding)=>void; remove:(h:Holding)=>void;
};
export function Editor({items,selected,save,remove}:Props){
  const [input,query]=useState(""),[options,setOptions]=useState<SymbolInfo[]>([]);
  const [stock,choose]=useState<SymbolInfo|undefined>(selected);
  const [avg,setAvg]=useState(selected?.avg??""), [qty,setQty]=useState(selected?.qty??"");
  const [status,notify]=useState(""),[error,warn]=useState(""),[confirm,ask]=useState(false);
  const search=useRef<HTMLInputElement>(null),price=useRef<HTMLInputElement>(null);
  const current=stock?items.find(h=>id(h)===id(stock)):undefined;
  useEffect(()=>{
    if(!input.trim()||stock){setOptions([]);notify("");return}
    const abort=new AbortController();
    setOptions([]);notify("종목 찾는 중…");
    const t=window.setTimeout(()=>{
      api.search(input.trim(),abort.signal,true).then(list=>{
        if(abort.signal.aborted)return;
        const found=new Map<string,SymbolInfo>();
        for(const r of list){
          const market=/^[0-9]/.test(r.code)?"KR":"US";
          const item:SymbolInfo={market,code:r.code.toUpperCase().replace(/-/g,"."),name:r.name,etf:r.asset_type==="ETF"};
          if(!found.has(id(item)))found.set(id(item),item);
        }
        setOptions([...found.values()]);
        notify(found.size?"":"검색 결과가 없습니다. 종목코드나 티커를 입력해 보세요.");
      }).catch(()=>{if(!abort.signal.aborted)notify("검색에 실패했습니다. 네트워크를 확인하고 다시 시도하세요.")});
    },210);
    return ()=>{abort.abort();clearTimeout(t)};
  },[input,stock]);
  function pick(option:SymbolInfo){
    const old=items.find(h=>id(h)===id(option));
    setAvg(old?.avg??"");setQty(old?.qty??"");warn("");ask(false);
    choose(option);requestAnimationFrame(()=>price.current?.focus());
  }
  function reset(){
    choose(undefined);query("");warn("");ask(false);requestAnimationFrame(()=>search.current?.focus());
  }
  function validate(){
    if(!stock)return;
    return decode(JSON.stringify({format:"kospimap.portfolio",version:1,items:[{...stock,avg:decimal(avg),qty:decimal(qty)}]}))[0];
  }
  let preview:Holding|undefined;
  try{preview=validate()}catch{/* Validate incomplete input on submit. */}
  return <div className="iv-editor">
    {!stock?<><label className="iv-find"><span>종목 검색</span>
      <input ref={search} type="search" autoComplete="off" placeholder="종목명, 코드 또는 미국 티커" maxLength={80} value={input}
       onChange={e=>query(e.target.value)} onKeyDown={e=>{if(e.key==="Enter"&&!e.nativeEvent.isComposing&&options.length===1)pick(options[0])}}/></label>
      {!input.trim()&&<div className="iv-examples"><span>검색 예시</span>{starters.map(word=><button key={word} onClick={()=>{query(word);search.current?.focus()}}>{word}</button>)}</div>}
      {status&&<p role="status">{status}</p>}
      {options.length>0&&<div className="iv-results">{options.map(r=><button key={id(r)} onClick={()=>pick(r)}>
        <Mark item={r}/><span><b>{r.name}</b><small>{r.code} · {r.market==="KR"?"국내":"미국"} {r.etf?"ETF":"주식"}</small></span>
        <em>{items.some(h=>id(h)===id(r))?"수정":"선택"}</em></button>)}</div>}
    </>:<form onSubmit={e=>{
      e.preventDefault();
      try{const h=validate();if(h)save(h)}catch(err){warn((err as Error).message)}
    }}>
      <div className="iv-selected"><Mark item={stock}/><span><b>{stock.name}</b><small>{stock.code} · {stock.market==="KR"?"국내":"미국"} {stock.etf?"ETF":"주식"}</small></span>
        {!selected&&<button type="button" onClick={reset}>다시 선택</button>}</div>
      <p>{current?"이미 등록된 종목입니다. 추가 매수분이 아닌 전체 보유 수량으로 수정하세요.":"증권 앱의 잔고에서 평균 매입단가와 현재 보유 수량을 확인해 입력하세요."}</p>
      <details className="iv-example-help"><summary>평균단가와 수익률은 어떻게 계산하나요?</summary>
        <p>{stock.market==="KR"?"1주를 10,000원에, 1주를 12,000원에 샀다면 평균단가 11,000원과 2주를 입력하세요. 현재가가 12,100원이면 평가이익은 2,200원, 수익률은 10%입니다.":"1주를 100달러에, 1주를 120달러에 샀다면 평균단가 110과 2주를 입력하세요. 현재가가 121달러이면 평가이익은 22달러, 수익률은 10%입니다."}</p>
        <p>현재 보유분만 계산합니다. 매도한 주식의 손익과 배당, 세금, 수수료, 환차손익은 제외합니다.</p>
      </details>
      <div className="iv-fields">
        <label>평균단가 ({stock.market==="KR"?"원":"USD"})<input ref={price} required autoComplete="off" inputMode="decimal" maxLength={24} placeholder={stock.market==="KR"?"예) 70,000":"예) 175.50"}
          value={avg} onChange={e=>{setAvg(e.target.value);warn("")}}/></label>
        <label>보유 수량 (주)<input required autoComplete="off" inputMode="decimal" maxLength={24} placeholder="예) 10.5" value={qty} onChange={e=>{setQty(e.target.value);warn("")}}/></label>
      </div>
      <div className="iv-calc"><span>매입금액</span><b>{preview?money(evaluate(preview,undefined).cost,stock.market):"—"}</b></div>
      {error&&<p className="iv-error" role="alert">{error}</p>}
      <button className="iv-main iv-wide" type="submit">{current?"변경사항 저장":"보유 종목에 추가"}</button>
      {current&&(confirm?<div className="iv-confirm"><p>{current.name}을 이 브라우저의 목록에서 제외할까요?</p>
        <button type="button" onClick={()=>ask(false)}>취소</button><button className="iv-danger" type="button" onClick={()=>remove(current)}>제외하기</button></div>:
        <button type="button" className="iv-plain iv-wide" onClick={()=>ask(true)}>보유 목록에서 제외</button>)}
    </form>}
  </div>
}
export function CashEditor({cash,fx,save}:{cash:Cash;fx:number|null;save:(next:Cash)=>void}){
  const [krw,setKRW]=useState(cash.krw==="0"?"":cash.krw);
  const [usd,setUSD]=useState(cash.usd==="0"?"":cash.usd);
  const [error,warn]=useState("");
  const balance=()=>parseCash({krw:krw||"0",usd:usd||"0"});
  let preview;
  try{preview=cashValue(balance(),fx)}catch{/* show a message on submit */}
  return <form className="iv-cash-form" onSubmit={e=>{
    e.preventDefault();
    try{save(balance())}catch(err){warn((err as Error).message)}
  }}>
    <p>증권 계좌에 남아 있는 현금을 입력하세요. 여러 계좌가 있다면 통화별로 합산한 잔액을 입력하세요.</p>
    <div className="iv-fields">
      <label>원화 예수금 (원)<input inputMode="numeric" autoComplete="off" maxLength={19} placeholder="0" value={krw} onChange={e=>{setKRW(e.target.value);warn("")}}/></label>
      <label>달러 예수금 (USD)<input inputMode="decimal" autoComplete="off" maxLength={22} placeholder="0.00" value={usd} onChange={e=>{setUSD(e.target.value);warn("")}}/></label>
    </div>
    <div className="iv-calc"><span>예수금 합계</span><b>{!preview?"—":preview.missing?"환율 확인 후 환산":money(preview.value)}</b></div>
    <p>예수금은 총자산에만 더하고 투자 수익률 계산에서 제외합니다. 빈칸은 0으로 저장됩니다.</p>
    {error&&<p role="alert" className="iv-error">{error}</p>}
    <button type="submit" className="iv-wide iv-main">예수금 저장</button>
  </form>
}
export function Importer({items,cash,save}:{items:Holding[];cash:Cash;save:(h:Holding[],cash:Cash)=>void}){
  const [balance,receive]=useState(ZERO),[useBalance,accept]=useState(false);
  const [incoming,set]=useState<Holding[]>([]),[error,warn]=useState(""),[replace,toggle]=useState(false);
  const generation=useRef(0);
  async function read(file?:File){
    const token=++generation.current;
    set([]);receive(ZERO);accept(false);warn("");toggle(false);if(!file)return;
    try{
      if(file.size>262144)throw Error("파일 크기는 256KB 이하여야 합니다.");
      const {items:rows,cash:other}=readBook(await file.text());
      if(!rows.length&&!hasCash(other))throw Error("파일에 종목이나 예수금이 없습니다.");
      if(token===generation.current){set(rows);receive(other);accept(hasCash(other)&&!hasCash(cash))}
    }catch(ex){if(token===generation.current)warn(ex instanceof SyntaxError?"백업 파일을 읽을 수 없습니다. 내투자에서 저장한 파일을 선택하세요.":(ex as Error).message)}
  }
  const existing=new Map(items.map(r=>[id(r),r]));
  const duplicates=incoming.filter(h=>existing.has(id(h))).length;
  return <div className="iv-import">
    <p>다른 기기에서 ‘백업 저장’으로 받은 파일을 선택하세요. 기존 목록을 유지하고 새 종목을 추가합니다.</p>
    <input type="file" aria-label="내투자 백업 파일" accept=".json,application/json" onChange={e=>void read(e.target.files?.[0])}/>
    {(incoming.length>0||hasCash(balance))&&<>
      {hasCash(balance)&&<label className="iv-check"><input type="checkbox" checked={useBalance} onChange={e=>accept(e.target.checked)}/>
        <span>예수금 {priceText(balance.krw,"KR")} · {priceText(balance.usd,"US")} 복원
        <small>{hasCash(cash)?"선택하면 기존 예수금을 파일의 잔액으로 교체합니다.":"이 기기에 예수금도 함께 저장합니다."}</small></span></label>}
      <h3>신규 {incoming.length-duplicates}개 · 중복 {duplicates}개</h3>
      <div className="iv-preview">{incoming.map(h=><div key={id(h)}><Mark item={h}/><span>{existing.has(id(h))?"중복 · ":""}{h.name}<small>{h.market} · {h.code}</small></span><b>{priceText(h.avg,h.market)} × {h.qty}주</b></div>)}</div>
      {duplicates>0&&<label className="iv-check"><input type="checkbox" checked={replace} onChange={e=>toggle(e.target.checked)}/>중복된 종목은 파일의 단가와 수량으로 변경</label>}
      <button className="iv-wide iv-main" disabled={!useBalance&&!replace&&duplicates===incoming.length} onClick={()=>{
        try{save(merge(items,incoming,replace),useBalance?balance:cash)}catch(e){warn((e as Error).message)}
      }}>{useBalance?"선택한 자산 복원하기":(incoming.length-(replace?0:duplicates))+"개 적용하기"}</button>
    </>}
    {error&&<p className="iv-error" role="alert">{error}</p>}
  </div>
}
