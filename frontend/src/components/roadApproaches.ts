import type {RealEstateRoad} from '../api/client';
import type {Terrain} from './sceneTerrain';
import {nearestRoadPoint, roadHeight, roadProfileKey} from './roadLevels';

/** Match a deck to ground only at a physical endpoint confirmed by both roads.
 * Match its bank height/crossfall and outward ground slope with a Hermite blend.
 * This changes neither source XY nor the bank-to-bank interior height profile. */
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
  if (!anchors.size) return null;
  return (road: RealEstateRoad, x:number, y:number) => {
    const baseline = o.height(road, x, y);
    const list = anchors.get(profileKey(road));
    if (!list || !['bridge', 'elevated'].includes(road.structure ?? '')) return baseline;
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
}

/** The pure factory above is also serialized into the streamed-road worker. */
export function roadApproachTerrain(roads: RealEstateRoad[], terrain: Terrain): Terrain {
  const roadAt = roadApproachHeight(roads, { at: terrain.at, height: (r,x,y)=>roadHeight(r,terrain,x,y), nearest: nearestRoadPoint, key: roadProfileKey });
  return roadAt ? {...terrain,roadAt} : terrain;
}
