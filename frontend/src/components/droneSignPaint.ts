import type {Design,Trade} from './droneSignDesign';

type Ctx=CanvasRenderingContext2D;
// Local pictograms in a 48 x 48 square. No external logos or extra shop data.
const marks:Record<Trade,string>={
  food:'M4 23H44Q41 38 24 38Q7 38 4 23ZM16 42H32M15 16C7 10 21 11 14 4M25 16C17 10 31 11 24 4M35 16C27 10 41 11 34 4',
  cafe:'M6 16H34V25Q34 38 20 38Q6 38 6 25ZM34 19H39Q48 26 34 30M4 42H40M15 11Q11 7 16 3M24 11Q20 7 25 3',
  bakery:'M9 41V24C-1 16 9 8 14 10C17 1 31 1 34 10C42 8 48 18 39 24V41ZM20 15L15 22M30 15L25 22',
  shop:'M5 20L10 7H38L43 20Q39 27 33 20Q29 27 24 20Q19 27 15 20Q9 27 5 20M9 26V41H39V26M20 41V30H28V41',
  health:'M17 5H31V17H43V31H31V43H17V31H5V17H17Z',
  bar:'M8 15H33V42H8ZM33 18H41V32H33M16 21V35M24 21V35M8 15C2 10 8 5 13 7C16 0 26 2 27 7C35 2 41 13 33 15',
  fashion:'M19 10C19 1 34 5 28 13L24 17V22L43 34H5L24 22',
  beauty:'M5 4L31 30M43 4L17 30M18 35A7 7 0 1 1 4 35A7 7 0 1 1 18 35M44 35A7 7 0 1 1 30 35A7 7 0 1 1 44 35',
  realty:'M3 22L24 5L45 22M9 20V41H19V28H29V41H39V20',
  study:'M4 8Q15 6 24 13Q33 6 44 8V36Q33 34 24 41Q15 34 4 36ZM24 13V41',
  flowers:'M24 18C8-2 0 26 19 24C-1 40 30 48 24 29C41 48 51 16 30 24C50 6 19-3 24 18ZM27 23A3 3 0 1 1 21 23A3 3 0 1 1 27 23',
  workshop:'M5 18L14 6H34L43 18L24 42ZM5 18H43M14 6L24 42L34 6',
  lodging:'M5 9V40M43 24V40M6 33H42M6 25H42Q42 17 22 19V25M17 19A4 4 0 1 1 9 19A4 4 0 1 1 17 19',
  pet:'M5 24L7 6L19 13H29L41 6L43 24Q43 42 24 42Q5 42 5 24M16 24V25M32 24V25M21 30H27L24 33Z',
  sports:'M3 18V30M9 12V36M15 17V31M15 24H33M33 17V31M39 12V36M45 18V30',
  other:'M24 4L43 24L24 44L5 24ZM15 24H33M24 15V33'
};
const paths=new Map<Trade,Path2D>();
function monogram(ctx:Ctx,d:Design,x:number,y:number,r:number,fg:string,bg:string){
  ctx.save();ctx.translate(x,y);ctx.scale(r/30,r/30);
  ctx.fillStyle=bg;
  if(d.seed&16){ctx.beginPath();ctx.arc(0,0,30,0,Math.PI*2);ctx.fill();}
  else ctx.fillRect(-29,-29,58,58);
  let path=paths.get(d.trade);
  if(!path){path=new Path2D(marks[d.trade]);paths.set(d.trade,path);}
  ctx.translate(-24,-24);ctx.strokeStyle=fg;ctx.lineWidth=3.2;ctx.lineJoin='round';ctx.lineCap='round';
  if(d.trade==='health'){ctx.fillStyle=fg;ctx.fill(path);}else ctx.stroke(path);
  ctx.restore();
}

// The same atlas slot is reused for every elevation. A blade samples the
// emblem at its left end, so no new canvas, texture or draw call is needed.
export function paintSign(ctx:Ctx,name:string,d:Design){
  const {style,ink,paper,accent,seed}=d;
  const cut=style==='channel'||style==='rail';
  ctx.beginPath();ctx.rect(0,0,512,80);ctx.clip();
  if(cut)ctx.clearRect(0,0,512,80);
  else{
    ctx.fillStyle=paper;ctx.fillRect(0,0,512,80);
    if(style==='wood'){
      ctx.strokeStyle=paper==='#60402c'?'#ecba803d':'#88371945';ctx.lineWidth=1;
      ctx.beginPath();
      for(let i=0;i<13;i++){
        const y=i*6+1;
        ctx.moveTo(0,y);ctx.bezierCurveTo(115,y+Math.sin(i)*7,285,y-6,512,y+Math.cos(i)*4);
      }
      ctx.stroke();ctx.fillStyle='#17090566';ctx.fillRect(0,0,512,4);ctx.fillRect(0,76,512,4);
    }else if(style==='stripe'){
      ctx.fillStyle=accent;ctx.fillRect(0,0,512,8);ctx.fillRect(0,71,512,6);
      ctx.fillStyle=ink;ctx.fillRect(0,11,512,2);ctx.fillRect(0,78,512,2);
    }else if(style==='frame'){
      ctx.strokeStyle=ink;ctx.lineWidth=2;ctx.strokeRect(5,5,502,70);
      ctx.strokeStyle=accent;ctx.lineWidth=1;ctx.strokeRect(9,9,494,62);
    }else if(style==='split'){
      ctx.fillStyle=ink;ctx.fillRect(0,0,81,80);
      ctx.fillStyle=accent;ctx.fillRect(81,0,5,80);
    }else if(style==='enamel'){
      ctx.fillStyle=accent;ctx.fillRect(0,0,9,80);ctx.fillRect(503,0,9,80);
    }
    const gloss=ctx.createLinearGradient(0,0,0,80);
    gloss.addColorStop(0,'#ffffff40');gloss.addColorStop(.24,'#ffffff06');
    gloss.addColorStop(.87,'#00000006');gloss.addColorStop(1,'#00000055');
    ctx.fillStyle=gloss;ctx.fillRect(0,0,512,80);
  }
  const badge=d.symbol||style==='split';
  const branch=name.match(/^(.{2,})\s+([^\s]{2,9}점)$/u);
  const title=branch?branch[1]:name;
  const tab=!!branch&&(style==='stripe'||style==='split'||style==='frame'||style==='enamel');
  const rightBadge=badge&&!tab&&style!=='split'&&style!=='blade'&&!!(seed&256);
  const scaleX=(style==='blade'?428:512)/(80*d.ratio);
  const radius=style==='frame'?22:style==='stripe'?23:27;
  const extent=radius*scaleX;
  const pad=style==='capsule'?45:style==='frame'?22:16;
  const inset=pad+extent;
  if(badge){
    if(style==='blade')monogram(ctx,d,40,40,32,paper,ink);
    else{
      ctx.save();ctx.translate(style==='split'?40:rightBadge?512-inset:inset,40);
      ctx.scale(style==='split'?Math.min(scaleX,1.2):scaleX,1);
      const reverse=style==='split';
      const stamp=(style==='wood'||d.trade==='food')&&(seed&512)&&!reverse;
      if(stamp){
        ctx.fillStyle='#b8281b';ctx.fillRect(-radius,-radius,radius*2,radius*2);
        ctx.font='700 34px "Noto Serif KR",Batang,serif';
        ctx.textAlign='center';ctx.textBaseline='middle';ctx.fillStyle='#fff7d7';
        ctx.fillText(Array.from(title)[0],0,0,radius*1.65);
      }else{
        monogram(ctx,d,0,0,radius,reverse?ink:cut?'#20252b':paper,reverse?paper:ink);
      }
      ctx.restore();
    }
  }
  const reserve=badge?2*extent+12:0;
  const left=style==='split'||style==='blade'?95:pad+(rightBadge?0:reserve);
  const tabWidth=tab?Math.min(135,52+branch![2].length*12):0;
  const right=512-pad-(rightBadge?reserve:0)-tabWidth;
  const family=d.serif?'"Noto Serif KR","Batang","AppleMyungjo",serif':'"Noto Sans KR","Malgun Gothic","Apple SD Gothic Neo",sans-serif';
  ctx.textAlign='center';ctx.textBaseline='middle';
  const center=(left+right)/2;
  const stacked=branch&&!tab;
  const size=stacked?40:style==='frame'?46:style==='stripe'?49:cut?57:54;
  ctx.font=d.weight+' '+size+'px '+family;
  const tracked=(seed&128)&&title.length<=8&&style!=='stripe';
  if(tracked)ctx.letterSpacing=(d.serif?'6':'4')+'px';
  const measured=ctx.measureText(title);
  const width=Math.max(1,measured.width);
  const stretch=Math.min(scaleX*(tracked?1.02:1.1),(right-left)/width);
  const x=style==='split'&&seed%3===0?left+stretch*width/2+3:center;
  const centerY=(measured.actualBoundingBoxAscent-measured.actualBoundingBoxDescent)/2;
  ctx.save();ctx.translate(x,(stacked?27:40)+centerY);ctx.scale(stretch,1);
  ctx.lineJoin='round';
  if(cut){
    ctx.strokeStyle='#231f1d';ctx.lineWidth=5;ctx.strokeText(title,0,2);
    ctx.strokeStyle=accent;ctx.lineWidth=1.8;ctx.strokeText(title,0,0);
  }else if(style==='wood'||style==='enamel'){
    ctx.fillStyle='#0c080762';ctx.fillText(title,1.4,2.5);
  }
  ctx.fillStyle=ink;ctx.fillText(title,0,0);ctx.restore();
  if(branch){
    ctx.letterSpacing='0px';
    if(tab){
      ctx.fillStyle=ink;ctx.fillRect(right+6,18,tabWidth-8,44);
      ctx.font='700 24px '+family;ctx.fillStyle=paper;
      ctx.fillText(branch[2],right+tabWidth/2+2,40,tabWidth-15);
    }else{
      ctx.font='700 20px '+family;
      if(cut){ctx.strokeStyle='#181a21';ctx.lineWidth=3;ctx.strokeText(branch[2],center,61,right-left);}
      ctx.fillStyle=ink;ctx.fillText(branch[2],center,61,right-left);
    }
  }
}
