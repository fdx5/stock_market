const q=id=>document.getElementById(id),letters='ABC',names=['시장 확산도','거래대금 분석','장중 순위 이동'],pages=['코스피맵','관제홈','종목상세','국내증시'],dev=['PC','모바일'],palettes=[['#073d41','#278c81','#eff8ad'],['#542444','#ad5478','#ffbd8b'],['#2546b6','#b8d7ff','#e0fb68']]
const info=[['기존 대형 지도','상승이 얼마나 넓게 퍼졌나','같은 업종 안에서의 위치','코스피와 코스닥의 시장 폭'],['기존 대형 지도','어디에 거래가 몰렸나','시총에 비해 활발한 거래인가','거래대금 상위 종목 집중도'],['기존 대형 지도','장중에 달라진 순위','순위가 달라진 종목 비교','업종별 상승세 변화']]
const desc=[['16개 업종과 499개 종목을 한눈에 보고 종목을 선택해 상세 분석을 엽니다.','등락률 분포와 업종별 상승 비율, 상승·하락 상위 종목을 한 화면에서 확인합니다.','전체 시장, 동종 업종, 시총이 비슷한 종목들 사이에서 등락률 순위를 비교합니다.','두 시장의 상승·보합·하락 종목 수와 업종별 차이를 살펴봅니다.'],['지도에서 종목을 선택해 거래대금과 시가총액 비중을 확인합니다.','거래대금과 등락률의 관계를 보고 업종별 대금 비중과 시총 비중을 비교합니다.','거래대금 순위, 시장·업종 내 점유율, 시가총액 대비 거래 규모를 비교합니다.','두 시장의 상위 1개부터 50개 종목까지 누적 거래 비중을 비교합니다.'],['동일한 지도를 유지하고 두 시점에 모두 포함된 종목의 순위 분석을 연결했습니다.','등락 구간을 옮긴 종목을 찾고 13시 56분과 14시 50분의 순위 변화를 비교합니다.','같은 업종의 주요 종목과 시장 내 인접 순위 종목의 변화를 함께 살펴봅니다.','두 시점의 업종 평균 등락률과 상승 종목 수를 비교합니다.']]
let phone=+(innerWidth<=760),p=1,v=0,demo=null,prev=0
function tabs(a,i,fn){return `<div class="tabs">${a.map((x,j)=>`<button class="${i===j?'active':''}" aria-pressed="${i===j}" aria-label="${x}" onclick="${fn}(${j})">${x}</button>`).join('')}</div>`}
function gallery(){
 q('controls').innerHTML=tabs(pages,p,'jump')+tabs(dev,phone,'device')
 q('grid').classList.toggle('ph',!!phone)
 q('grid').innerHTML=names.map((name,k)=>`<article class="${letters[k]}"><div class="label"><span class="mono">${letters[k]}안　/　${pages[p]}</span><div>${palettes[k].map(c=>`<i style="--c:${c}"></i>`).join('')}</div></div><h2>${name}</h2><h3>${info[k][p]}</h3><button class="shot" onclick="start(${k})"><img alt="${name} ${pages[p]} ${dev[phone]} 열기" src="/design-vote/${letters[k]}${p+1}-${phone?390:1440}.jpg"></button><div class="desc">${desc[k][p]}</div><button class="launch" onclick="start(${k})"><span>${letters[k]}안 직접 보기</span><span>${dev[phone]}　↗</span></button></article>`).join('')
}
function toolbar(){
 q('shell').innerHTML='<button class="back" onclick="back()">← 비교</button>'+tabs(names.map((x,i)=>letters[i]+' '+x),v,'start')+tabs(pages,p,'jump')+tabs(dev,phone,'device')+'<button class="vote" onclick="poll()">투표하기</button>'
 q('caption').textContent=desc[v][p]+'　2026.12.29 고정 시세'
}
function fit(){
 if(!demo)return
 const st=q('stage');st.classList.toggle('mobile',!!phone)
 const w=phone?Math.min(390,innerWidth):1440,s=st.clientWidth/w
 demo.width=w;demo.height=Math.min(phone?844:1000,Math.max(phone?400:740,Math.floor((innerHeight-q('shell').offsetHeight)/s)))
 demo.style.transform='scale('+s+')';st.style.height=Math.ceil(demo.height*s)+'px'
}
function start(k){
 if(!demo)prev=scrollY
 v=k;q('gallery').hidden=true;q('viewer').hidden=false;toolbar()
 demo=document.createElement('iframe');demo.title=names[v]+' 체험';demo.src='/design-vote/screen.html?v='+k+'&p='+p+'&device='+(phone?'phone':'pc')
 q('stage').replaceChildren(demo);fit();scrollTo(0,0)
}
function jump(i){p=i;if(!demo)return gallery();demo.contentWindow.postMessage({jump:true,p},location.origin);toolbar();scrollTo(0,0)}
function device(i){if(i===phone)return;phone=i;demo?start(v):gallery()}
function back(){demo=null;q('stage').replaceChildren();q('viewer').hidden=true;q('gallery').hidden=false;gallery();scrollTo(0,prev)}
addEventListener('resize',fit)
addEventListener('message',e=>{let d=e.data;if(demo&&e.source===demo.contentWindow&&d?.app==='kmap'&&d.v===v&&pages[d.p]&&p!==d.p){p=d.p;toolbar();scrollTo(0,0)}})
addEventListener('keydown',e=>{if(demo&&!q('ballot').open&&e.key==='Escape')back()})
gallery()
let busy=false
async function poll(show=false,choice=null){
 if(busy)return
 busy=true
 if(!q('ballot').open)q('ballot').showModal()
 let box=q('status')
 box.innerHTML='<p>집계를 확인하고 있습니다.</p>'
 try{
  const res=await fetch('/api/design-vote',{cache:'no-store',...(choice?{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({choice})}:{})})
  if(!res.ok)throw new Error(String(res.status))
  const {selected,counts}=await res.json()
  if(choice&&!selected)throw new Error('missing')
  if(selected||show){
   let total=Object.values(counts).reduce((a,b)=>a+b,0)
   box.innerHTML=`<p>${selected?selected+'안에 투표했습니다. ':''}총 ${total}표</p>`+names.map((n,i)=>{let k=letters[i],c=Number(counts[k]),w=total?c*100/total:0;return `<div class="total"><div class="row"><b>${k}　${n}</b><span>${c}표 · ${w.toFixed(1)}%</span></div><i style="width:${w}%"></i></div>`}).join('')+(selected?'<p>투표해 주셔서 감사합니다.</p>':'<button class="submit" onclick="poll()">투표하기</button>')
  }else{
   box.innerHTML='<p>가장 사용하고 싶은 시안 하나를 선택해 주세요.</p><form id="choices"><div class="options">'+names.map((n,i)=>`<label><input type="radio" required name="choice" value="${letters[i]}"> <b>${letters[i]}안　${n}</b></label>`).join('')+'</div><p>익명 투표입니다. 브라우저 쿠키로 중복 참여를 제한하며, 제출 후 선택을 바꿀 수 없습니다.</p><button class="submit" disabled>한 표 제출하기</button></form><button style="margin-top:15px" onclick="results()">투표 현황 보기 ↗</button>'
   q('choices').onchange=()=>q('choices').querySelector('button').disabled=false
   q('choices').onsubmit=e=>{e.preventDefault();poll(false,new FormData(e.target).get('choice'))}
  }
 }catch(e){box.innerHTML='<p>'+(e.message==='403'?'쿠키를 허용한 뒤 다시 시도해 주세요.':'지금 투표를 확인할 수 없습니다. 잠시 후 다시 시도해 주세요.')+'</p><button class="submit" onclick="poll()">다시 확인</button>'}
 finally{busy=false}
}
function results(){poll(true)}
