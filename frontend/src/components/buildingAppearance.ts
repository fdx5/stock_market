import * as THREE from 'three';
import type {Elevation} from './surveyOfficeTrim';

export type AppearanceInput={wallFinish?:string|null;wallColour?:string|null;roofColour?:string|null;id?:string;title?:string|null;name?:string|null;use?:string|null;structureCode?:string|null;structureName?:string|null;approved?:number|null;height:number;floors:number;height_source?:string;registeredFloors?:boolean;style?:string;ring?:number[][]};
export type BuildingAppearance={photoTower?:boolean;plan?:readonly [number,number,number,number];business?:{title?:string;parcel?:string};curtainFamily?:'blue-band';wallKnown?:boolean;roofKnown?:boolean;style:string;finish:number;variant:number;layout?:number;lightSeed?:number;bay:number;storey:number;floors:number;wall:[number,number,number];roof:[number,number,number];inferred:boolean};

/** Kept self-contained so the identical rule runs in the JSONP ring worker.
 * Structure/use/floors constrain materials; a stable identity varies compatible
 * paint, joints and windows. Structure codes describe the frame, not a surveyed
 * exterior finish: inferred appearances must never be labelled exact façades. */
export function buildingAppearanceProfile(b:AppearanceInput):BuildingAppearance{
  const use=String(b.use??'').trim(),name=(b.title??'')+' '+(b.name??'');
  // Keep small registered homes out of a fallback commercial lobby.
  const house=/^01(?:\d{3})?$|^(?:(?:단독|다가구|다세대|연립)\s*)?주택$|^(house|detached|semidetached_house)$/i.test(use);
  const residential=/^02|공동주택|아파트|apartments|residential/.test(use);
  // A missing use was previously turned into a curtain wall solely by
  // height. Restrict inference to unknown uses. A registered business,
  // hotel, school or shop outranks even a residential-sounding name.
  const unknown=/^(?:0+|yes|unknown|building|기타|미상)?$/i.test(use);
  const namedHome=/아파트|위브|래미안|자이|캐슬|힐스테이트|푸르지오|[0-9]{2,4}동(?:\s|$)/.test(name);
  const closeFloors=b.registeredFloors!==false&&b.height_source!=='estimated'&&b.floors>=10&&b.height>=30&&b.height/b.floors>=2.55&&b.height/b.floors<=3.22;
  const inferredHome=unknown&&(namedHome||closeFloors)&&!/호텔|업무|상가|오피스|병원|백화점|학교/.test(name);
  const office=/^14|업무|office|commercial/.test(use);
  const shop=/^0[347]|근린|판매|retail|shop/.test(use);
  const style=(residential||inferredHome)&&b.height>16?'apt':
    house||residential?'villa':b.style??(office||b.height>36?'office':shop?'shop':'villa');
  const structure=b.structureName??'',code=b.structureCode??'';
  const masonry=/벽돌|연와조|brick/i.test(structure),stone=/석조|stone/i.test(structure),metal=/철골|steel|금속/i.test(structure);
  let finish=masonry?1:stone?2:metal&&style==='office'?3:0;
  if(style==='office'&&b.height>=24&&!masonry&&!stone)finish=4;
  if(style==='apt'&&b.height>=180&&!masonry&&!stone)finish=4;
  // Broad provider structure families are useful hints, not exterior surveys.
  if(!structure&&code.startsWith('1')&&b.height<24)finish=1;
  if(!structure&&code.startsWith('3')&&style==='office'&&b.height<24)finish=3;
  const surface=String(b.wallFinish??'').trim().toLowerCase();
  if(/^(brick|bricks|brick_slip)$/.test(surface))finish=1;
  else if(/^(stone|limestone|granite|sandstone|marble)$/.test(surface))finish=2;
  else if(/^(metal|steel|aluminium|metal_plate)$/.test(surface))finish=3;
  else if(/^(stucco|plaster|render|concrete|cement_block)$/.test(surface))finish=0;
  else if(surface==='glass'&&style==='office')finish=4;
  const identity=b.id||name.trim()||JSON.stringify(b.ring??[]);
  let hash=2166136261;for(let i=0;i<identity.length;i++){hash^=identity.charCodeAt(i);hash=Math.imul(hash,16777619)>>>0;}
  const variant=hash%8;
  // Structural codes are not cladding measurements. For older offices
  // without explicit cladding, avoid an all-glass skyline. Estimate the
  // opaque spandrel from the register era and building's own identifier.
  const era=b.approved&&b.approved>=1900&&b.approved<=2026?b.approved:0;
  const olderOffice=!surface&&style==='office'&&finish===4&&!!era
    && (era<1989||(era<1997&&((hash>>>10)&3)!==0)||(era<2007&&((hash>>>10)&3)===1));
  if(olderOffice)finish=metal?3:era<1984&&variant%2===0?0:2;
  // Project the actual outline in metres onto its own axes. Compute the
  // cross product relative to one vertex to keep translated tiles stable.
  // Avoid an axis-aligned map box: turning the street must not change the
  // construction family. This function also runs inside the ring worker.
  let plan:BuildingAppearance['plan'];
  const ring=b.ring;
  if(ring&&ring.length>=3&&ring.length<=512){
    let ux=0,uy=0,best=0,twice=0,perimeter=0;
    const x0=ring[0][0],y0=ring[0][1];
    for(let i=0;i<ring.length;i++){
      const a=ring[i],c=ring[(i+1)%ring.length];
      const x=c[0]-a[0],y=c[1]-a[1],l=Math.sqrt(x*x+y*y);
      perimeter+=l;
      twice+=(a[0]-x0)*(c[1]-y0)-(a[1]-y0)*(c[0]-x0);
      if(l>best){best=l;ux=x/l;uy=y/l;}
    }
    const area=Math.abs(twice)*.5;
    if(area>=22&&best>=3.6&&area<=32000&&perimeter<1250){
      let l=Infinity,r=-Infinity,lo=Infinity,hi=-Infinity;
      for(const v of ring){
        const x=v[0]-x0,y=v[1]-y0,u=x*ux+y*uy,h=y*ux-x*uy;
        l=Math.min(l,u);r=Math.max(r,u);lo=Math.min(lo,h);hi=Math.max(hi,h);
      }
      if(hi-lo>r-l){const old=ux;ux=-uy;uy=old;}
      if(ux<0||ux===0&&uy<0){ux=-ux;uy=-uy;}
      const span=Math.max(hi-lo,r-l),depth=Math.min(hi-lo,r-l);
      const fill=area/(span*depth);
      if(depth>=3.2&&span<240&&fill>=.18&&fill<=1.001){
        const wing=fill<.78||perimeter>2.34*(span+depth);
        const framed=/철근.*콘크리트|철골|steel|concrete/i.test(structure);
        plan=[ux,uy,span/depth,wing?1:0];
        // The frame constrains compatible cladding, never superseding
        // an explicit finish. A narrow old office with many returns is
        // unlikely to share a broad glass tower's continuous wall.
        if(!surface&&!masonry&&!stone&&finish!==1&&(style==='office'||style==='shop')){
          const lowPlate=depth<11.5||wing&&area<345;
          if(finish===4&&lowPlate&&b.height<56&&era&&era<2009)finish=metal?3:2;
          if(finish===0&&framed&&b.floors>=2&&b.height/b.floors>=3.08){
            if(metal&&area>125&&best>9)finish=3;
            else if(area>105&&depth>=7&&era>=1990&&(!wing||best>=12))finish=2;
          }
        }
      }
    }
  }
  // Restrained, compatible paints. Do not bleach every apartment toward white.
  const paints=[[.91,.90,.87],[.78,.77,.73],[.86,.81,.72],[.69,.71,.72],[.84,.84,.81],[.66,.61,.54],[.74,.77,.78],[.91,.86,.78]];
  const bricks=[[.57,.31,.23],[.68,.44,.32],[.49,.30,.24],[.72,.58,.44],[.53,.43,.34],[.65,.50,.39],[.45,.38,.32],[.74,.63,.53]];
  const panels=[[.68,.72,.75],[.46,.52,.57],[.75,.76,.74],[.62,.66,.69],[.52,.59,.63],[.76,.73,.66],[.42,.47,.51],[.66,.68,.69]];
  let paint=(finish===1?bricks:finish>=3?panels:paints)[variant].slice();
  if(plan&&finish===2&&!olderOffice){
    // Granite, limestone and dark aggregate with a stable colour family.
    paint=[[.547,.562,.58],[.675,.643,.587],[.741,.695,.623],[.446,.462,.491],
      [.642,.612,.57],[.39,.36,.354],[.72,.728,.735],[.789,.771,.732]][variant].slice();
  }
  if(olderOffice){
    const mineral=[[.36,.355,.345],[.69,.68,.63],[.47,.50,.51],[.76,.732,.672],[.33,.35,.38],[.79,.78,.748],[.59,.477,.394],[.70,.71,.69]];
    paint=mineral[variant].slice();
  }
  if(style==='apt'&&finish===0&&b.approved&&b.approved<2000)paint=paints[[0,1,2,4][hash%4]].slice();
  // Known complex names retain their established muted palette; this is a
  // representation rule, not an assertion about an individual repaint date.
  if(style==='apt'&&finish===0){
    if(/래미안/.test(name))paint=[.87,.88,.82];
    else if(/힐스테이트/.test(name))paint=[.86,.79,.69];
    else if(/자이/.test(name))paint=[.83,.84,.83];
    else if(/푸르지오/.test(name))paint=[.87,.87,.78];
  }
  // Vary mineral pigment independently of the eight window patterns.
  if(style==='villa'&&finish<3){
    const warmth=((hash>>>18)&15)/15-.5;
    const value=.92+((hash>>>22)&31)*.005;
    const base=finish===2?[.73,.71,.67]:paint;
    paint=base.map((v,i)=>Math.max(.04,Math.min(.96,v*value+warmth*[.065,.008,-.055][i])));
  }
  const linear=(v:number)=>v<=.04045?v/12.92:((v+.055)/1.055)**2.4;
  const explicit=(tag?:string|null):[number,number,number]|undefined=>{
    if(!tag)return;
    const s=String(tag??'').trim().toLowerCase();
    const palette:Record<string,string>={red:'#ff0000',green:'#008000',blue:'#0000ff',yellow:'#ffff00',orange:'#ffa500',pink:'#ffc0cb',navy:'#000080',maroon:'#800000',darkred:'#8b0000',lightgray:'#d3d3d3',darkgray:'#a9a9a9',white:'#ffffff',black:'#000000',grey:'#808080',gray:'#808080',beige:'#f5f5dc',brown:'#a52a2a',silver:'#c0c0c0',lightgrey:'#d3d3d3',darkgrey:'#a9a9a9',tan:'#d2b48c',ivory:'#fffff0'};
    const hex=palette[s]??(/^#[0-9a-f]{3}$/.test(s)?s.replace(/[0-9a-f]/g,'$&$&'):s);
    if(typeof hex!=='string'||!/^#[0-9a-f]{6}$/.test(hex))return;
    return [1,3,5].map(i=>linear(parseInt(hex.slice(i,i+2),16)/255)) as [number,number,number];
  };
  const registeredWall=explicit(b.wallColour);
  const wall=registeredWall??paint.map(linear) as [number,number,number];
  // Roof slabs have their own mineral/coating palette; neither the wall's brand
  // accent nor an unknown rooftop finish is evidence for green waterproofing.
  const roofs=[[.48,.48,.47],[.56,.55,.53],[.40,.42,.44],[.61,.60,.57],[.46,.45,.43],[.52,.53,.54],[.37,.38,.39],[.58,.57,.55]];
  const registeredRoof=explicit(b.roofColour);
  const roof=registeredRoof??roofs[(hash>>>8)%roofs.length].map(linear) as [number,number,number];
  const storey=Math.max(2.4,Math.min(5,b.height/Math.max(1,b.floors||Math.round(b.height/(style==='office'?3.8:2.9)))));
  let bay=(style==='office'?1.65:style==='apt'?3.15:style==='shop'?2.6:2.3)*(1+(variant-3.5)*.035);
  const floors=Math.max(1,b.floors||Math.round(b.height/storey));
  // User rule: below FIVE STOREYS, not five metres. Half the stable identities
  // retain the current openings; the rest use punched, paired, ribbon or spaced
  // windows. This is a compatible inferred facade, not a surveyed window plan.
  let layout=olderOffice&&floors>=5?((hash>>>22)%3===0?0:3):floors<5&&((hash>>>16)&1)?1+(hash>>>21)%4:0;
  if(plan&&style!=='apt'&&finish!==4&&floors>=2){
    const slender=plan[2]>1.86,wing=!!plan[3];
    const masonryFace=finish===1||stone;
    const houseFace=style==='villa';
    // Short masonry spans need piers. A long, high commercial floor can
    // carry a transom or ribbon. Return walls get a separate treatment.
    const structural=masonryFace?2.19:houseFace?2.58:style==='shop'?2.95:1.84;
    const scale=Math.max(.89,Math.min(1.16,storey/(houseFace?2.91:3.57)));
    bay=.23*bay+.77*structural*scale*(wing?.95:slender?1.035:1);
    if(houseFace)bay=Math.max(1.96,bay);
    if(floors<5&&layout!==0){
      if(masonryFace)layout=wing?2:1;
      else if(wing)layout=houseFace?1:2;
      else if(slender&&storey>=3.15&&!houseFace)layout=3;
      else if(houseFace&&slender)layout=2;
    }else if(floors>=5&&style==='office'&&!masonryFace&&slender&&!wing&&storey>=3.25)layout=3;
  }
  // Identity belongs to this outline. Never promote a dong number,
  // parking annex or a generic usage label to a trading name.
  const title=String(b.title??'').trim().replace(/\s+/g,' ');
  const named=title.length>=2 && title.length<=26 && !/^(?:\d+|상가|업무시설|판매시설|빌딩|근생.*|제?[12종]*근린생활시설|일반건축물|무제|없음|미상|null|undefined|-+)$/i.test(title)
    && !/아파트|주택|주차장|경비실|부속동|관리동|기계실|[\u0000-\u001f]/.test(title);
  const business=(office||shop)&&!residential&&!house&&(style==='office'||style==='shop')
    ?{title:named?title:undefined}:undefined;
  // Architectural reference, never a geographic override. Require the
  // registered name, tower height, storey count and matching use. Survey
  // geometry independently checks each elevation before applying it.
  const blueBand=style==='office'&&floors===45&&b.height>190&&b.height<211
    &&/^(강남파이낸스센터|gangnamfinancecenter)$/i.test(title.replace(/\s/g,''))
    &&(!surface||surface==='glass');
  if(blueBand)return {photoTower:true,business,style,finish:4,variant:1,layout:0,lightSeed:((hash>>>8)%8192+.5)/8192,
    curtainFamily:'blue-band',bay:1.68,storey,floors,wall,roof,inferred:true};
  // Use the register across all districts and occupancies, never the
  // floor estimate derived from height by the ring worker.
  return {photoTower:(b.registeredFloors!==false&&b.floors>=30)||(/파르나스|parnas/i.test(name)&&b.height>=60),plan,business,style,finish,variant,layout,lightSeed:((hash>>>8)%8192+.5)/8192,bay,storey,floors,wall,roof,wallKnown:!!registeredWall,roofKnown:!!registeredRoof,inferred:true};
}

/** Satellite medians are sRGB, while vertex colours are linear. A registered
 * footprint can sample trees/grass beside a displaced tall roof, so a green or
 * yellow-green median is not evidence of its coating. Keep the building's own
 * neutral roof in that case. Red/brown tiled and restrained slab colours remain
 * usable; this is colour evidence, never a photograph mapped onto a building. */
export function observedRoofColour(p:BuildingAppearance,roof:readonly number[],pitched=false):[number,number,number]{
  if(p.roofKnown||roof.length!==3||roof.some(v=>!Number.isFinite(v)||v<0||v>1))return p.roof;
  const [r,g,b]=roof,max=Math.max(r,g,b),min=Math.min(r,g,b),saturation=(max-min)/Math.max(max,1e-6);
  const green=g>r+.018&&g>b+.018;
  const yellowGreen=g>=r-.015&&Math.min(r,g)>b+.07;
  const tile=pitched&&r>g&&r>b;
  if(green||yellowGreen||(!tile&&saturation>.3)||max<.12)return p.roof;
  const linear=(v:number)=>v<=.04045?v/12.92:((v+.055)/1.055)**2.4;
  return roof.map(linear) as [number,number,number];
}

/** One inferred entrance on a broad, intact ground-storey wall. Encode
 * its signed bay index in the existing flat material word. World UVs, the
 * per-building seed and window alignment on every upper floor stay intact.
 * Self-contained for both the ring worker and measured meshes. */
export function entryWord(p:BuildingAppearance,lo:number,hi:number){
  if(p.style!=='villa'||p.floors<1||p.floors>5||p.finish>=4||p.storey<2.56||!(p.bay>1.88))return 0;
  const bay=Math.floor((lo+hi)*.5);
  if(!(bay>-4096 && bay<4096 && lo<=bay && hi>=bay+1))return 0;
  return -(32*(4096+bay)+8+p.finish);
}

/** Accept only pairs of triangles forming a complete wall rectangle.
 * Shared-corner indexed walls, holes, footings and setbacks are skipped.
 * No projected decal geometry to fight with the actual measured surface. */
function markEntry(g:THREE.BufferGeometry,p:BuildingAppearance,ground:number,uv:Float32Array,facade:Float32Array){
  const pos=g.getAttribute('position'),n=g.getAttribute('normal');
  if(!n||!g.getAttribute('uv')||g.index||pos.count>768||pos.count%3||p.style!=='villa'||p.floors>5)return;
  type Half={i:number;mask:number;bx:number;by:number};
  const halves=new Map<string,Half>();
  let score=0,first=-1,second=-1,word=0;
  for(let i=0;i<pos.count;i+=3){
    if(Math.abs(n.getZ(i))>.012)continue;
    const a=i*2,lo=Math.min(uv[a],uv[a+2],uv[a+4]),hi=Math.max(uv[a],uv[a+2],uv[a+4]);
    const code=entryWord(p,lo,hi);
    if(!code||hi-lo<=score)continue;
    const bottom=Math.min(pos.getZ(i),pos.getZ(i+1),pos.getZ(i+2));
    const top=Math.max(pos.getZ(i),pos.getZ(i+1),pos.getZ(i+2));
    if(bottom>ground+.36||top<ground+2.53)continue;
    let mask=0,ax=NaN,ay=NaN,bx=NaN,by=NaN;
    for(let j=i;j<i+3;j++){
      const u=uv[j*2],z=pos.getZ(j),x=pos.getX(j),y=pos.getY(j);
      if((u!==lo&&u!==hi)||(z!==bottom&&z!==top)){mask=0;break;}
      if(u===lo){
        if(Number.isFinite(ax)&&(x!==ax||y!==ay)){mask=0;break;}
        ax=x;ay=y;
      }else{
        if(Number.isFinite(bx)&&(x!==bx||y!==by)){mask=0;break;}
        bx=x;by=y;
      }
      mask|=1<<((u===lo?0:2)+(z===bottom?0:1));
    }
    if(![7,11,13,14].includes(mask))continue;
    const span=(hi-lo)*facade[i*4+2],d=Math.hypot(bx-ax,by-ay);
    if(span<.78*d||span>d+.03)continue;
    const key=lo+'|'+hi+'|'+bottom+'|'+top+'|'+ax+'|'+ay;
    const h=halves.get(key);
    if(!h){halves.set(key,{i,mask,bx,by});continue;}
    const shared=mask&h.mask;
    if((shared!==6&&shared!==9)||h.bx!==bx||h.by!==by)continue;
    score=hi-lo;first=h.i;second=i;word=code;
  }
  if(!word)return;
  for(const i of [first,second])for(let j=i;j<i+3;j++)facade[j*4]=word;
}

/** Appearance attributes never change measured positions, indices or normals.
 * One shader reads per-building parameters: GPU sharing does not force identical
 * paint, glazing, cladding joints or window proportions. */
export function applyBuildingAppearance(geometry:THREE.BufferGeometry,p:BuildingAppearance,ground:number,plain=false,serviceRoof?:number){
  const pos=geometry.getAttribute('position'),normal=geometry.getAttribute('normal'),oldUV=geometry.getAttribute('uv');
  const uv=new Float32Array(pos.count*2),color=new Float32Array(pos.count*3),facade=new Float32Array(pos.count*4);
  const style=['apt','villa','shop','office'].indexOf(p.style),kind=Math.max(0,style)*8+p.finish+(serviceRoof!==undefined?96:plain?32:0);
  const deck=geometry.userData.surveyRoof===true;
  const params=[kind,p.variant+(p.layout??0)*8+(p.lightSeed??0)*.99,p.bay,p.storey];
  // Surveyed roofs are flat-shaded triangle lists. Anchor sloped
  // courses at the model, so a distant world origin cannot amplify
  // a small difference between consecutive triangle normals.
  if(deck&&!geometry.boundingBox)geometry.computeBoundingBox();
  const base=geometry.boundingBox?.min;
  const slopes:number[]=[];
  const axis=!deck&&!plain&&serviceRoof===undefined&&p.style!=='apt'&&p.finish<4&&p.floors>=2?p.plan:undefined;
  // Flat decks reserve 160..191. Keep z positive (renderer sentinel)
  // even for a north-facing principal axis. Do not reuse these words on
  // adjacent slopes or penthouses; their UVs are already in local metres.
  const deckParams=deck&&p.plan?[160+kind%32,params[1],1+p.plan[0],p.plan[1]]:null;
  const baseWord=params[1];
  const endWord=p.variant+(p.finish===1||p.style==='villa'||p.plan?.[3]?1:2)*8+(p.lightSeed??0)*.99;
  let tx=0,ty=0,rise=0,vertical=0;
  for(let i=0;i<pos.count;i++){
    const roof=deck||normal&&Math.abs(normal.getZ(i))>.7;
    const along=oldUV?.getX(i)??pos.getX(i);
    uv[i*2]=along/p.bay;uv[i*2+1]=(pos.getZ(i)-(serviceRoof??ground))/p.storey;
    if(deck&&base&&normal){
      if(i%3===0){
        const sign=normal.getZ(i)<0?-1:1;
        let x=normal.getX(i)*sign,y=normal.getY(i)*sign,z=normal.getZ(i)*sign;
        if(x*x+y*y>.12*.12){
          // Adjacent triangles in a surveyed pitch are rarely coplanar.
          // Reuse one orthonormal basis for parallel faces (within 5°).
          let j=0;
          for(;j<slopes.length;j+=3){
            if(x*slopes[j]+y*slopes[j+1]+z*slopes[j+2]<.9962)continue;
            x=slopes[j];y=slopes[j+1];z=slopes[j+2];break;
          }
          if(j===slopes.length&&j<96)slopes.push(x,y,z);
          rise=Math.hypot(x,y);
          tx=-y/rise;ty=x/rise;vertical=z;
          params[0]=128+kind%32;
        }else {rise=0;params[0]=kind;}
      }
      if(rise>0){
        const dx=pos.getX(i)-base.x,dy=pos.getY(i)-base.y;
        uv[i*2]=dx*tx+dy*ty;
        uv[i*2+1]=(dy*tx-dx*ty)*vertical+(pos.getZ(i)-base.z)*rise;
      }
    }
    // Use the face normal, not the triangle diagonal. Opposing returns
    // agree, and splitting a wall into many triangles adds no new seams.
    if(axis&&normal){
      const turn=Math.abs(normal.getX(i)*axis[0]+normal.getY(i)*axis[1]);
      const side=!roof&&(axis[2]>1.36||axis[3]===1)&&turn>.85;
      params[1]=side?endWord:baseWord;
    }
    color.set(roof?p.roof:p.wall,i*3);facade.set(deckParams&&normal&&rise===0?deckParams:params,i*4);
  }
  const widths=geometry.userData.observedWidths as ReadonlyMap<number,number>|undefined;
  if(widths){
    geometry.userData.observedWidths=undefined;
    for(const [start,pitch] of widths)for(let j=start;j<start+3;j++)facade[4*j+2]=pitch;
  }
  const grid=geometry.userData.curtainGrid as ReadonlyMap<number,Elevation>|undefined;
  if(grid){
    geometry.userData.curtainGrid=undefined;
    if(!deck&&!plain&&serviceRoof===undefined)for(const [start,fit] of grid){
      for(let i=start;i<start+3;i++){
        const along=fit.nx*pos.getY(i)-fit.ny*pos.getX(i);
        uv[2*i]=(along-fit.start)/fit.width;
        facade[4*i]=fit.profile;
        facade[4*i+1]=params[1]+fit.panes*8;
        facade[4*i+2]=fit.width;
      }
    }
  }
  if(!deck&&!plain&&serviceRoof===undefined)markEntry(geometry,p,ground,uv,facade);
  geometry.setAttribute('uv',new THREE.BufferAttribute(uv,2));
  geometry.setAttribute('color',new THREE.BufferAttribute(color,3));
  geometry.setAttribute('facade',new THREE.BufferAttribute(facade,4));
  geometry.userData.buildingAppearance={finish:p.finish,variant:p.variant,layout:p.layout??0,inferred:p.inferred};
  return geometry;
}

/** Keep registered storeys aligned to a measured replacement, even when the
 * registry height was wrong. Low annexes cannot change the entire floor grid. */
export function surveyedAppearance(p:BuildingAppearance,height:number){
  return {...p,storey:Math.max(2.4,Math.min(6,height/p.floors))};
}
