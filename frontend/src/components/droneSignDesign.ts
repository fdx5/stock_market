import {signCounts} from './droneSignCounts';

export type Trade=keyof typeof signCounts;
export type SignStyle='channel'|'rail'|'blade'|'frame'|'wood'|'stripe'|'split'|'enamel'|'capsule';
export type Design={trade:Trade;style:SignStyle;seed:number;paper:string;ink:string;accent:string;
  serif:boolean;symbol:boolean;height:number;ratio:number;light:number;weight:number};

const trades:[Trade,RegExp][]=[
  ['pet',/동물병원|반려동물|애견|펫샵/],['health',/약국|의원|병원|치과|한의원|의료/],
  ['realty',/부동산|공인중개|중개사/],['study',/학원|독서실|교습소|공부방|어학원|스터디카페/],
  ['bakery',/제과|베이커리|빵집|케이크|떡집|도넛|베이글|BAKERY/i],
  ['cafe',/카페|커피|다방|로스터|에스프레소|COFFEE|CAF[EÉ]/i],
  ['flowers',/화원|꽃집|플라워|꽃방|꽃가게/],['bar',/맥주|포차|호프|주점|이자카야|와인|비어|주막/],
  ['beauty',/헤어|네일|미용|뷰티|이발|살롱|바버|피부관리/],['sports',/헬스|태권도|필라테스|피트니스|골프|요가/],
  ['lodging',/호텔|모텔|여관|펜션/],['workshop',/공방|도예|가죽공예/],
  ['fashion',/패션|의류|옷가게|양복|한복|부티크/],['shop',/편의점|마트|슈퍼|씨유|세븐일레븐|지에스25|이마트24/],
  ['food',/식당|분식|국수|식품|해장국|칼국수|국밥|치킨|정육|돈까스|곱창|설렁탕|반점|김밥|피자|횟집|초밥|닭갈비/]
];
export function signTrade(name:string,kind:string):Trade{
  if(kind==='building')return 'other';
  for(const [trade,pattern] of trades)if(pattern.test(name))return trade;
  switch(kind){
    case 'pharmacy':case 'clinic':return 'health';
    case 'academy':return 'study';
    case 'cafe':case 'food':return kind;
    case 'store':return 'shop';
    default:return 'other';
  }
}

// Empirical categorical model, fitted separately for shape and colour.
// Shrink sparse categories towards the pooled distribution by eight observations.
function fit(key:'forms'|'colors'){
  const rows=Object.values(signCounts);
  const prior=rows[0][key].map((_,i)=>rows.reduce((n,row)=>n+row[key][i],0));
  const sum=prior.reduce((a,b)=>a+b,0);
  const cdf=new Map<Trade,number[]>();
  for(const id of Object.keys(signCounts) as Trade[]){
    const row:readonly number[]=signCounts[id][key];
    const total=row.reduce((a,b)=>a+b,8);
    let running=0;
    cdf.set(id,row.map((n,i)=>(running+=n+8*prior[i]/sum)/total));
  }
  return (id:Trade,t:number)=>cdf.get(id)!.findIndex(p=>t<p);
}
const form=fit('forms'),pigment=fit('colors');
// The three columns are a dark finish, a pale finish and a contrasting inlay.
const finishes=[
  ['#982729','#fff2df','#d83529'],['#ae441c','#fff0d2','#ed7826'],['#39281a','#ffda52','#f9af23'],
  ['#59382c','#eed6b4','#b8753e'],['#105844','#f0fae9','#169871'],['#163d78','#eef7ff','#1479c5'],
  ['#202327','#f6f4ed','#a98a56'],['#593676','#f7eeff','#9162b8'],['#8b3152','#ffdee5','#db527b']
];
const lightMap=[1,1,1,1,2,3,0,3,1];
export function designSign(name:string,kind:string):Design{
  name=name.normalize('NFC');
  const trade=signTrade(name,kind);
  const key=trade+'|'+name.replace(/\s+/g,'').toUpperCase();
  let seed=2166136261;
  for(let i=0;i<key.length;i++)seed=Math.imul(seed^key.charCodeAt(i),16777619);
  let state=seed;
  const roll=()=>{
    state=(state+0x6d2b79f5)|0;
    let v=Math.imul(state^(state>>>15),1|state);
    v^=v+Math.imul(v^(v>>>7),61|v);
    return ((v^(v>>>14))>>>0)/4294967296;
  };
  const category=form(trade,roll()),colour=pigment(trade,roll());
  const [dark,pale,accent]=finishes[colour];
  const commercial=trade==='shop'||trade==='health'||trade==='realty';
  const craft=trade==='cafe'||trade==='flowers'||trade==='bakery'||trade==='workshop';
  const options:SignStyle[]=commercial?['stripe','split','stripe','enamel','frame']:
    craft?['wood','frame','enamel','capsule','wood','split']:['enamel','frame','split','stripe','wood','capsule'];
  const style:SignStyle=kind==='building'?(roll()<.5?'frame':'channel'):
    category===2?'blade':category===1?(roll()<.68?'channel':'rail'):options[Math.floor(roll()*options.length)];
  const bright=roll()<(commercial?.72:.46);
  const cut=style==='channel'||style==='rail';
  const paper=style==='wood'?(bright?'#e2bc88':'#60402c'):bright?pale:dark;
  const ink=cut?(bright?'#fffbe7':pale):style==='wood'?(bright?'#372217':'#ffeed1'):bright?dark:pale;
  const symbol=style==='blade'||(kind!=='building'&&roll()<(commercial?.76:.46));
  const serif=!commercial&&roll()<(craft||style==='wood'?.78:.30);
  const length=Array.from(name).reduce((n,c)=>n+(/[ -~]/.test(c)?.55:1),0);
  const ratio=Math.min(10.8,Math.max(4.15,length*(.72+.17*roll())+(symbol?1.92:1.25)));
  return {trade,style,seed:seed>>>0,paper,ink,accent,serif,symbol,ratio,
    height:cut?.95:style==='frame'?.74+.21*roll():.83+.17*roll(),
    light:kind==='building'?0:lightMap[colour]||3,weight:serif?700:roll()<.47?900:700};
}
