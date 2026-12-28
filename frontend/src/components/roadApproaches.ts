import type {RealEstateRoad} from '../api/client';
import type {Terrain} from './sceneTerrain';
import {nearestRoadPoint, roadHeight, roadProfileKey} from './roadLevels';

/** Match a deck to ground only at a physical endpoint confirmed by both roads.
 * Match its bank height/crossfall and outward ground slope with a Hermite blend.
 * Retain source XY and the interiors of all supplied survey profiles. */
export function roadApproachHeight(roads: RealEstateRoad[], o: {
  at: (x:number,y:number)=>number;
  height: (road:RealEstateRoad,x:number,y:number)=>number;
  nearest: typeof nearestRoadPoint;
  key: typeof roadProfileKey;
}) {
  type Anchor = {along: number; direction: number; span: number; point: [number,number];
    normal: [number,number]; cross: number; outside: [number,number]; probe: number; baseline: number; grade: number; bankRoad: RealEstateRoad;inner?:{band:number;height:number}};
  const anchors = new Map<string, Anchor[]>();
  // Survey link IDs can be shared by multiple independent motorway spans.
  // Stations restart at zero on each. A neighbouring bank's slope and height
  // must never clamp another ramp that happens to have the same link ID.
  const express = (r: RealEstateRoad) => r.motorway || r.link_id?.startsWith('motorway:');
  const profileKey = (r: RealEstateRoad) => {
    const line=r.profile_line??r.line, id=o.key(r);
    return express(r) ? id+'|'+line[0]+'|'+line[line.length-1] : id;
  };
  const ground = roads.filter(r => r.structure === 'ground' && r.line.length > 1);
  for (const road of roads) {
    if (!['bridge', 'elevated'].includes(road.structure ?? '') || !road.structure_source || road.line.length < 2) continue;
    const profile = road.profile_line ?? road.line;
    for (const start of [true, false]) {
      const endpoint = start ? road.line[0] : road.line[road.line.length-1];
      // A planar source can split two independent through roads at the
      // same XY. A continuous upper profile is not an abutment there.
      if (express(road) && road.profile_z && roads.some(other=>{
        if(other===road || !express(other) || !other.profile_z || other.line.length<2 ||
           other.profile_line===road.profile_line)return false;
        const near=(q:readonly number[])=>Math.hypot(q[0]-endpoint[0],q[1]-endpoint[1])<.1;
        const end=near(other.line[0])?0:near(other.line[other.line.length-1])?-1:null;
        if(end===null)return false;
        return Math.abs(road.profile_z![start?0:road.profile_z!.length-1]-
          other.profile_z[end===0?0:other.profile_z.length-1])<.05;
      }))continue;
      const inside = start ? road.line[1] : road.line[road.line.length-2];
      const dx = inside[0] - endpoint[0], dy = inside[1] - endpoint[1], len = Math.hypot(dx, dy);
      if (!len) continue;
      let outside: [number,number] | undefined, probe = 0, bankRoad: RealEstateRoad | undefined;
      const connected = ground.some(r => [true, false].some(atStart => {
        const p = atStart ? r.line[0] : r.line[r.line.length-1];
        const q = atStart ? r.line[1] : r.line[r.line.length-2];
        const gx = q[0] - p[0], gy = q[1] - p[1], gl = Math.hypot(gx, gy);
        // The ground continues outward. An interior crossing or a same-direction
        // neighbouring carriageway is not an approach.
        if (!(gl > 0 && Math.hypot(p[0] - endpoint[0], p[1] - endpoint[1]) <= 1.5
          && (gx * dx + gy * dy) / (gl * len) < -.5)) return false;
        probe = Math.min(5, gl);
        bankRoad = r;
        outside = [p[0] + gx * probe / gl, p[1] + gy * probe / gl];
        return true;
      }));
      if (!connected || !outside || !bankRoad || probe < .01) continue;
      const p = o.nearest(profile, endpoint[0], endpoint[1]);
      // (a whole bridge's deck going on past this end — to its bank, over its approach — is not
      // brought down here: the road at grade there is laid along it instead)
      if (road.profile_z && p.along > 6 && p.along < p.total - 6) continue;
      const direction = dx * p.dir[0] + dy * p.dir[1] >= 0 ? 1 : -1;
      const key = profileKey(road), list = anchors.get(key) ?? [];
      if (!list.some(a => Math.abs(a.along - p.along) < .01 && a.direction === direction))
        list.push({along: p.along, direction, span: p.total, point: endpoint, normal: [-p.dir[1],p.dir[0]],
          cross: (endpoint[0]-p.point[0])*(-p.dir[1])+(endpoint[1]-p.point[1])*p.dir[0], outside, probe, bankRoad,
          baseline: o.height(road, p.point[0], p.point[1]),
          grade: (o.height(road,...profile[profile.length-1])-o.height(road,...profile[0]))/(p.total || 1)});
      anchors.set(key, list);
    }
  }
  // Fit only generated profiles to the final terrain, which may have a
  // different sampling interval and water level from the source DEM.
  // Surveyed profiles continue to use the bank-only correction below.
  const fitted=new Map<string,{s:number[];z:number[]}>();
  const estimated=roads.filter(r=>r.structure==='bridge'&&r.profile_s&&r.profile_z&&r.profile_line&&
    (r.structure_source?.startsWith('OSM motorway bridge')||r.link_id?.startsWith('motorway:')));
  if(estimated.length){
    const streets=roads.filter(r=>!r.layer&&r.line.length>=2&&
      (r.structure==='ground'||r.structure==='unknown'||!r.structure)).map(r=>{
      let x0=Infinity,x1=-Infinity,y0=Infinity,y1=-Infinity;
      for(const [x,y] of r.line){x0=Math.min(x0,x);x1=Math.max(x1,x);y0=Math.min(y0,y);y1=Math.max(y1,y);}
      return {r,x0,x1,y0,y1};
    });
    for(const r of estimated){
      const key=profileKey(r),s=r.profile_s!,z=r.profile_z!.slice(),p=r.profile_line!,last=s.length-1,total=s[last];
      if(fitted.has(key)||last<1||p.length!==s.length||z.length!==s.length||!(total>.01))continue;
      for(const a of anchors.get(key)??[]){
        const k=a.direction===1?0:last;
        if(Math.abs(s[k]-a.along)<.1)z[k]=o.height(a.bankRoad,...a.point);
      }
      // Re-check lower surface streets against the terrain actually used by
      // the scene. A projection onto a nearby parallel road is not a crossing.
      for(let i=1;i<=last;i++){
        const [x,y]=p[i-1],[x2,y2]=p[i],dx=x2-x,dy=y2-y,len=s[i]-s[i-1];
        for(const {r:other,x0,y0,x1,y1} of streets){
          if(x0>Math.max(x,x2)||x1<Math.min(x,x2)||y0>Math.max(y,y2)||y1<Math.min(y,y2))continue;
          for(let j=1;j<other.line.length;j++){
            const [a,b]=other.line[j-1],[c,d]=other.line[j],u=c-a,v=d-b,den=dx*v-dy*u;
            if(!den||Math.abs(den)<.3*Math.hypot(u,v)*len)continue;
            const t=((a-x)*v-(b-y)*u)/den,f=((a-x)*dy-(b-y)*dx)/den;
            if(t<0||t>1||f<0||f>1)continue;
            const at=s[i-1]+t*len;
            if(Math.min(at,total-at)<18)continue;
            const h=o.height(other,x+dx*t,y+dy*t)+6.95;
            const margin=other.width*.5+4;
            for(let k=i-1;k>0&&at-s[k]<margin;k--)z[k]=Math.max(z[k],h);
            for(let k=i;k<last&&s[k]-at<margin;k++)z[k]=Math.max(z[k],h);
          }
        }
      }
      // Propagate clearance in both directions, limiting the grade from
      // each fixed endpoint. Never move a physical bank to satisfy a target.
      const grade=Math.max(.112,Math.abs(z[last]-z[0])/total);
      for(let i=1;i<last;i++)z[i]=Math.min(z[i],z[0]+grade*s[i],z[last]+grade*(total-s[i]));
      for(let i=1;i<last;i++)z[i]=Math.max(z[i],z[i-1]-grade*(s[i]-s[i-1]));
      for(let i=last-1;i>0;i--)z[i]=Math.max(z[i],z[i+1]-grade*(s[i+1]-s[i]));
      fitted.set(key,{s,z});
    }
  }
  // A short connector between two estimated deck ends can lie entirely
  // inside the adjoining roads' widths. Its centreline grade alone leaves
  // a vertical step where the wider road's edge crosses it. Share a local
  // plane on the overlapping surfaces, anchored to the two ground nodes.
  type Joint={ax:number;ay:number;dx:number;dy:number;span:number;z:number;rise:number;half:number};
  const joints=new Map<string,Joint[]>();
  if(estimated.length>=2){
    const node=(p:readonly number[])=>Math.round(p[0]*100)+','+Math.round(p[1]*100);
    const ends=new Map<string,RealEstateRoad[]>();
    for(const r of roads){
      if(r.line.length<2||r.rddv!=='RDD001')continue;
      for(const p of [r.line[0],r.line[r.line.length-1]]){
        const key=node(p),list=ends.get(key);
        if(list)list.push(r);else ends.set(key,[r]);
      }
    }
    const decks=new Set(estimated);
    for(const link of ground){
      if(!express(link)||link.rddv!=='RDD001'||link.profile_z||link.layer||!link.oneway)continue;
      const a=link.line[0],b=link.line[link.line.length-1];
      const dx=b[0]-a[0],dy=b[1]-a[1],span=Math.hypot(dx,dy);
      if(span<6||span>32)continue;
      const left=ends.get(node(a))??[],right=ends.get(node(b))??[];
      const first=left.filter(r=>decks.has(r)),last=right.filter(r=>decks.has(r));
      if(first.length!==1||last.length!==1||first[0]===last[0])continue;
      // Only a flared, short junction. A measured profile or a through
      // bridge split in two at a crossing must retain its own grade.
      const widest=Math.max(first[0].width,last[0].width);
      if(widest<1.5*link.width||span>1.45*widest)continue;
      const z=o.height(link,...a),rise=o.height(link,...b)-z;
      if(!Number.isFinite(z+rise)||Math.abs(rise)>.12*span)continue;
      const half=link.width*.5+3;
      const joint={ax:a[0],ay:a[1],dx:dx/span,dy:dy/span,span,z,rise,half};
      for(const r of new Set([...left,...right])){
        if(!decks.has(r)&&(r.layer||r.profile_z||!['ground','unknown'].includes(r.structure??'')))continue;
        const key=profileKey(r),list=joints.get(key);
        if(decks.has(r)){
          const fit=fitted.get(key),path=r.profile_line??r.line;
          if(!fit)continue;
          const {s,z:levels}=fit,last=s.length-1;
          const bank=first[0]===r?a:b;
          const start=node(path[0])===node(bank);
          if(!start&&node(path[path.length-1])!==node(bank))continue;
          const target=first[0]===r?z:z+rise;
          if(Math.abs(target-levels[start?0:last])>1.5)continue;
          levels[start?0:last]=target;
          // Keep the approach grade bounded right to the bank. Flattening
          // the last few metres makes the next spans much too steep.
          const grade=Math.max(.112,Math.abs(levels[last]-levels[0])/s[last]);
          for(let i=1;i<last;i++){
            const k=start?i:last-i,prev=start?k-1:k+1;
            const delta=grade*Math.abs(s[k]-s[prev]);
            levels[k]=Math.max(levels[prev]-delta,Math.min(levels[prev]+delta,levels[k]));
          }
        }
        if(list)list.push(joint);else joints.set(key,[joint]);
      }
    }
  }
  if (!anchors.size&&!fitted.size&&!joints.size) return null;
  const heightAt=(road: RealEstateRoad, x:number, y:number) => {
    if (road.structure!=='bridge'&&road.structure!=='elevated')return o.height(road,x,y);
    const key=profileKey(road),fit=fitted.get(key);
    if(fit){
      const {s,z}=fit,at=o.nearest(road.profile_line??road.line,x,y).along;
      let l=0,h=s.length-1;
      while(h-l>1){const m=(l+h)>>1;if(s[m]<=at)l=m;else h=m;}
      const u=Math.max(0,Math.min(1,(at-s[l])/(s[h]-s[l]||1)));
      return z[l]+u*(z[h]-z[l]);
    }
    const baseline = o.height(road, x, y);
    const list = anchors.get(key);
    if (!list) return baseline;
    const p = o.nearest(road.profile_line ?? road.line, x, y);
    let correction = 0, closest = Infinity,lower=-Infinity,upper=Infinity;
    for (const anchor of list) {
      const inward = (p.along - anchor.along) * anchor.direction;
      if (inward < -1.5) continue;
      const other = list.filter(a => a !== anchor && (a.along - anchor.along) * anchor.direction > .01);
      const available = Math.min(anchor.span, ...other.map(a => Math.abs(a.along - anchor.along)));
      // Estimated motorway profiles already follow the terrain and clearance
      // envelope. Only blend their last ground smoothing window, so an
      // interior crest stays above the lower road.
      const band = Math.min(express(road) ? 16 : 90, available / 3);
      if (!(band > .01)) continue;
      const u = Math.max(0, Math.min(1, inward / band));
      if (u >= 1 || inward >= closest) continue;
      const cross = (x-p.point[0])*(-p.dir[1])+(y-p.point[1])*p.dir[0]-anchor.cross;
      const ox = anchor.normal[0]*cross, oy = anchor.normal[1]*cross;
      // Match the surface actually drawn for the connected road, including its
      // smoothing and crossfall, rather than the bare terrain under that surface.
      const bank = o.height(anchor.bankRoad, anchor.point[0] + ox, anchor.point[1] + oy);
      const outside = o.height(anchor.bankRoad, anchor.outside[0] + ox, anchor.outside[1] + oy);
      if(!anchor.inner||anchor.inner.band!==band){
        const line=road.profile_line??road.line,target=anchor.along+band*anchor.direction;let walked=0,point=line[0];
        for(let k=1;k<line.length;k++){const a=line[k-1],b=line[k],len=Math.hypot(b[0]-a[0],b[1]-a[1]);
          if(walked+len>=target){const f=Math.max(0,Math.min(1,(target-walked)/(len||1)));point=[a[0]+(b[0]-a[0])*f,a[1]+(b[1]-a[1])*f];break;}walked+=len;point=b;}
        anchor.inner={band,height:o.height(road,point[0],point[1])};
      }
      const inner=anchor.inner.height,rise=(inner-bank)/band;
      // A coarse DEM can put a bank probe on another level. Its unbounded
      // tangent used to pull a 90 m approach metres below the river. A monotone
      // bank-to-deck blend stays between its measured supports.
      const measured=(bank-outside)/anchor.probe;
      const slope=rise>0?Math.max(0,Math.min(measured,.12,3*rise)):rise<0?Math.min(0,Math.max(measured,-.12,3*rise)):0;
      correction = (bank - anchor.baseline) * (2*u*u*u - 3*u*u + 1)
        + (slope - anchor.grade * anchor.direction) * band * (u*u*u - 2*u*u + u);
      closest = inward;
      lower=Math.min(bank,inner);upper=Math.max(bank,inner);
    }
    // Interior river-bed DEM must never pull a deck downward. Only the bank and
    // the connected ground road supply the tangent; the original profile and
    // slope are restored at the inner edge. No clearance or Z is fabricated.
    return Math.max(lower,Math.min(upper,baseline + correction));
  };
  if(!joints.size)return heightAt;
  return (road:RealEstateRoad,x:number,y:number)=>{
    const base=heightAt(road,x,y);
    if(road.rddv!=='RDD001')return base;
    const local=joints.get(profileKey(road));
    if(!local)return base;
    let best=Infinity,h=base;
    for(const j of local){
      const t=Math.max(0,Math.min(j.span,(x-j.ax)*j.dx+(y-j.ay)*j.dy));
      const d=Math.hypot(x-j.ax-t*j.dx,y-j.ay-t*j.dy);
      if(d>=best||d>=j.half+14)continue;
      const u=Math.max(0,(d-j.half)/14);
      const plane=j.z+j.rise*t/j.span;
      if(road.structure==='bridge'){
        // Only match the transverse fall of the shared end section.
        // Keep the fitted centreline rather than projecting it onto the
        // plane of a connector that may turn sharply away from the deck.
        const p=o.nearest(road.profile_line??road.line,x,y);
        const edge=Math.min(p.along,p.total-p.along);
        const q=Math.min(1,edge/12);
        const ref=Math.max(0,Math.min(j.span,(p.point[0]-j.ax)*j.dx+(p.point[1]-j.ay)*j.dy));
        h=base+j.rise*(t-ref)/j.span*(1-q*q*(3-2*q));
      }else h=plane+(base-plane)*u*u*(3-2*u);
      best=d;
    }
    return h;
  };
}

/** The pure factory above is also serialized into the streamed-road worker. */
export function roadApproachTerrain(roads: RealEstateRoad[], terrain: Terrain): Terrain {
  const roadAt = roadApproachHeight(roads, { at: terrain.at, height: (r,x,y)=>roadHeight(r,terrain,x,y), nearest: nearestRoadPoint, key: roadProfileKey });
  return roadAt ? {...terrain,roadAt} : terrain;
}
