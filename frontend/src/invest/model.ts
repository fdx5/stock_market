export type Market = "KR" | "US";
export type SymbolInfo = { market: Market; code: string; name: string; etf: boolean };
export type Holding = SymbolInfo & { avg: string; qty: string };
export type Print = { price: number; previous: number | null; at: number; phase: string; source: string };
export type Feed = { quotes: Record<string,Print>; checked: number; fx: {rate:number;at:number}|null; sessions: Record<Market,string> };
export type Bar = { bucket:number; open:number; close:number; at:number };
export type Book = { format: "kospimap.portfolio"; version: 1|2; items: Holding[]; cash?:Cash };
export const KEY = "kospimap.invest.v1";
export const MAX = 100;
export const id = (x: Pick<SymbolInfo,"market"|"code">) => x.market+":"+x.code;
export type Cash={krw:string;usd:string};
export const ZERO:Cash={krw:"0",usd:"0"};
export const hasCash=(cash:Cash)=>cash.krw!=="0"||cash.usd!=="0";
export const book = (items: Holding[],cash:Cash=ZERO): Book => hasCash(cash)
  ? {format:"kospimap.portfolio",version:2,items,cash}
  : {format:"kospimap.portfolio",version:1,items};
export function parseCash(c:Cash):Cash {
  function amount(text:string, dollars:boolean){
    if(typeof text!=="string" || !/^(?:\d{1,15}|\d{1,3}(?:,\d{3}){1,4})(?:\.\d{1,2})?$/.test(text.trim()) || (!dollars && text.includes(".")))
      throw Error(dollars?"달러는 소수 둘째 자리까지 입력하세요.":"원화는 0원 이상 정수로 입력하세요.");
    const [whole,part=""]=text.replace(/,/g,"").trim().split(".");
    const tail=part.replace(/0+$/,"");
    return BigInt(whole).toString()+(tail?"."+tail:"");
  }
  return {krw:amount(c?.krw,false),usd:amount(c?.usd,true)};
}
export function cashValue(c:Cash,fx:number|null){
  const missing=c.usd!=="0" && !(fx && Number.isFinite(fx) && fx>0);
  const value=fixed(c.krw)*UNIT*UNIT+(!missing&&fx&&c.usd!=="0"?fixed(c.usd)*fixed(fx)*UNIT:0n);
  return {value,missing};
}
export function decimal(value: unknown): string {
  if (typeof value !== "string" || !/^(?:\d{1,12}|\d{1,3}(?:,\d{3}){1,3})(?:\.\d{1,8})?$/.test(value.trim())) throw new Error("숫자는 정수 12자리, 소수 8자리까지 입력하세요.");
  const [raw, part] = value.trim().replace(/,/g, "").split(".");
  const whole = String(Number(raw)), tail = part?.replace(/0+$/, "");
  if (whole === "0" && !tail) throw new Error("평균단가와 수량은 0보다 커야 합니다.");
  return tail ? whole+"."+tail : whole;
}
export const decode=(raw:string)=>readBook(raw).items;
export function readBook(raw:string) {
  if (raw.length>262144) throw new Error("파일은 256KB 이하여야 합니다.");
  const data = JSON.parse(raw.replace(/^\uFEFF/, ""));
  if (!data || data.format!=="kospimap.portfolio" || ![1,2].includes(data.version) || !Array.isArray(data.items) || data.items.length>MAX)
    throw new Error("내투자에서 저장한 백업 파일을 선택하세요. 최대 100종목입니다.");
  const seen = new Set<string>();
  const cash=data.version===2?parseCash(data.cash):ZERO;
  const items:Holding[]=data.items.map((v: Holding, i:number) => {
    if (!v || (v.market!=="KR" && v.market!=="US") || typeof v.code!=="string" ||
      !(v.market==="KR" ? /^[0-9][0-9A-Z]{5}$/ : /^[A-Z](?:[A-Z0-9.-]{0,8}[A-Z0-9])?$/).test(v.code) ||
      v.code.includes("..") || typeof v.name!=="string" || !v.name.trim() || v.name.length>180 ||
      /[\x00-\x1f\u202a-\u202e]/.test(v.name) || typeof v.etf!=="boolean" || seen.has(id(v)))
      throw new Error(String(i+1)+"번째 종목이 중복되거나 형식이 잘못되었습니다.");
    seen.add(id(v));
    return {market:v.market,code:v.code,name:v.name.trim(),etf:v.etf,avg:decimal(v.avg),qty:decimal(v.qty)};
  });
  return {items,cash};
}
export function merge(local: Holding[], incoming: Holding[], overwrite: boolean) {
  const rows=new Map(local.map(x=>[id(x),x]));
  incoming.forEach(x=>{if(overwrite || !rows.has(id(x))) rows.set(id(x),x);});
  if(rows.size>MAX) throw new Error("합친 목록이 100종목을 초과합니다.");
  return [...rows.values()];
}

// Average and quantity are decimal strings. Multiply at 8+8 decimal places
// and apply FX at 8 more before rounding once for display.
const UNIT=100000000n, SCALE=UNIT**3n;
function fixed(s:string|number) {
  const [a,b=""]=(typeof s==="number"?s.toFixed(8):s).split(".");
  return BigInt(a)*UNIT+BigInt(b.padEnd(8,"0"));
}
// For display, round the exact fraction to 1/100 of a percent (ties away from zero).
export function percentOf(delta:bigint,base:bigint){
  if(base<=0n)return "—";
  const magnitude=delta<0n?-delta:delta;
  const bp=(magnitude*20000n+base)/(2n*base);
  const digits=bp===0n&&magnitude!==0n?"<0.01":(bp/100n).toLocaleString("ko-KR")+"."+String(bp%100n).padStart(2,"0");
  return (delta<0n?"−":delta>0n?"+":"")+digits+"%";
}
export const ratio=(v:bigint,base:bigint)=>base>0n?Number(v)/Number(base)*100:null;
export function evaluate(h:Holding,p:Print|undefined) {
  const units=fixed(h.qty), avg=fixed(h.avg), cost=avg*units*UNIT;
  if (!p || !Number.isFinite(p.price) || p.price<=0 || !p.at) return {h,cost,quote:null};
  const price=fixed(p.price), value=price*units*UNIT, gain=value-cost;
  const prev=p.previous && p.previous>0 ? fixed(p.previous) : null;
  return {h,cost,quote:{...p,value,gain,pct:ratio(gain,cost)!, pctText:percentOf(gain,cost), dayText:prev?percentOf(price-prev,prev):"—", dayPct:prev?ratio(price-prev,prev):null,
    day:prev?(price-prev)*units*UNIT:null}};
}
export type Row = ReturnType<typeof evaluate>;
export function totals(rows:Row[], fx:number|null, currency:Market="KR") {
  let value=0n,cost=0n,day=0n,profits=0n,losses=0n,missing=0,noDay=0;
  const parts=rows.map(r=>{
    const rate=r.h.market===currency ? UNIT : fx && fx>0 ? fixed(fx) : null;
    if (!r.quote || !rate) { missing++; return 0n; }
    const amount=r.quote.value/UNIT*rate, paid=r.cost/UNIT*rate;
    value+=amount; cost+=paid;
    if(amount>paid) profits+=amount-paid; else losses+=amount-paid;
    if(r.quote.day===null) noDay++; else day+=r.quote.day/UNIT*rate;
    return amount;
  });
  return {value,cost,gain:value-cost,profits,losses,day:noDay?null:day,pct:ratio(value-cost,cost),pctText:percentOf(value-cost,cost),missing,parts};
}
export function sample(old:Bar[], print:Print, checked:number) {
  const bucket=Math.floor(checked/30), last=old[old.length-1];
  if(last && print.at<last.at) return old;
  const keep=old.filter(b=>b.bucket>=bucket-11 && b.bucket<bucket);
  const open=last && bucket-last.bucket<=1 ? (last.bucket===bucket?last.open:last.close) : print.price;
  return [...keep,{bucket,open,close:print.price,at:print.at}];
}
export function money(v:bigint, market:Market="KR", signed=false) {
  const abs=v<0n?-v:v, digits=market==="KR"?0:2;
  const factor=10n**BigInt(digits);
  const scaled=(abs*factor+SCALE/2n)/SCALE;
  const prefix=(v<0n?"−":signed&&v>0n?"+":"")+(market==="US"?"$":"");
  const num=scaled===0n && abs!==0n ? (market==="KR"?"<1":"<0.01"):
    (scaled/factor).toLocaleString("ko-KR")+(digits?"."+String(scaled%factor).padStart(2,"0"):"");
  return prefix+num+(market==="KR"?"원":"");
}
export function decimalText(n:string|number, digits=0) {
  const [whole,part=""]=(typeof n==="number"?n.toFixed(8):n).split(".");
  const fraction=part.replace(/0+$/,"").padEnd(digits,"0");
  return BigInt(whole).toLocaleString("ko-KR")+(fraction?"."+fraction:"");
}
export function priceText(n:number|string,m:Market) {
  return (m==="US"?"$":"")+decimalText(n,m==="US"?2:0)+(m==="KR"?"원":"");
}
