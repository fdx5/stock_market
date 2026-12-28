import * as THREE from "three";
import type { DroneLabel, DroneLabelInfo } from "./ringBuildings";

/* The drone's signs (드론 mode): the apartment complexes, public offices, schools, hospitals and
 * tall named buildings of the tiles round it (ringBuildings: from the building register's names
 * and uses), drawn on one canvas over the view — as the view draws its 단지 팻말 — each frame
 * for the drone's camera. Public offices first, then tall buildings, complexes and hospitals,
 * then schools, nearer before farther; a sign that would cover one already placed is left out.
 * They thin out with the haze toward the edge of the loaded world.
 * A sign with a card to show (its register parcel, or a name to look up) glows softly in its own
 * colour, breathing, and a tap on it opens the card (DroneBuildingCard): `hit` finds it. */

const STYLE: Record<DroneLabel["kind"], { bg: string; fg: string; edge: string; icon: string; rank: number; reach: number }> = {
  gov: { bg: "rgba(18,74,140,0.92)", fg: "#ffffff", edge: "#7fb6ff", icon: "🏛", rank: 5, reach: 2600 },
  major: { bg: "rgba(24,28,36,0.88)", fg: "#ffffff", edge: "#c9d3df", icon: "🏢", rank: 4, reach: 2600 },
  commercial: { bg: 'rgba(78,43,12,0.93)', fg: '#fff5de', edge: '#ffc66e', icon: '🛍', rank: 5, reach: 2400 },
  market: { bg: 'rgba(120,44,20,0.93)', fg: '#fff5de', edge: '#ffad76', icon: '🏮', rank: 5, reach: 2200 },
  district: { bg: 'rgba(74,32,88,0.93)', fg: '#ffffff', edge: '#dfadff', icon: '📍', rank: 5, reach: 2400 },
  apt: { bg: "rgba(10,34,58,0.86)", fg: "#ffe7a8", edge: "#ffcf5c", icon: "", rank: 3, reach: 1900 },
  hospital: { bg: "rgba(150,24,36,0.9)", fg: "#ffffff", edge: "#ff9aa5", icon: "✚", rank: 3, reach: 1700 },
  school: { bg: "rgba(20,96,58,0.88)", fg: "#ffffff", edge: "#8fe0b0", icon: "🎓", rank: 2, reach: 1400 },
  station: { bg: "rgba(8,68,92,0.92)", fg: "#ffffff", edge: "#86e5f2", icon: "🚉", rank: 4, reach: 1900 },
  bridge: { bg: "rgba(8,54,78,0.94)", fg: "#ffffff", edge: "#75e0f5", icon: "🌉", rank: 6, reach: 2800 },
  cctv: { bg: 'rgba(17,65,63,0.94)', fg:'#ffffff',edge:'#79f3ce',icon:'📹 CCTV',rank:3,reach:1300 },
  // the live public layers (droneLive.ts): each sign's edge in its own state's colour (tint)
  er: { bg: 'rgba(120,10,24,0.94)', fg: '#ffffff', edge: '#ff8a96', icon: '🚑', rank: 7, reach: 4000 },
  subway: { bg: 'rgba(10,30,60,0.94)', fg: '#ffffff', edge: '#86e5f2', icon: '🚇', rank: 5, reach: 2600 },
  train: { bg: 'rgba(8,20,36,0.92)', fg: '#ffffff', edge: '#9cd', icon: '🚆', rank: 4, reach: 2200 },
  parking: { bg: 'rgba(14,40,92,0.92)', fg: '#ffffff', edge: '#7fb6ff', icon: '🅿️', rank: 2, reach: 1400 },
  bike: { bg: 'rgba(14,62,40,0.92)', fg: '#ffffff', edge: '#8fe0b0', icon: '🚲', rank: 1, reach: 700 },
  // public facilities (소방서, 경찰, 보건소, 우체국, AED, 대피소): the icon is in the name
  exit: { bg: 'rgba(40,34,6,0.92)', fg: '#ffe680', edge: '#f2c200', icon: '🚇', rank: 2, reach: 900 },
  service: { bg: 'rgba(30,30,44,0.92)', fg: '#ffffff', edge: '#c9d3df', icon: '', rank: 3, reach: 1500 },
};

export type Sign = { key: string; name: string; kind: DroneLabel["kind"]; x: number; y: number; top: number; n: number; w: number; info?: DroneLabelInfo; camera?:import('./trafficCctv').TrafficCamera; live?: DroneLabel["live"]; tint?: string;focused?:boolean };

type Projection = {
  s: Sign; rank: number; d: number; sx: number; sy: number;
  label: string; card: boolean; font: number; width: number; widthKey: string;
};
function orderSigns(a: Projection, b: Projection) {
  return Number(!!b.s.focused)-Number(!!a.s.focused)||b.rank-a.rank||a.d-b.d;
}

export class DroneSigns {
  private projections: Projection[] = [];
  private seen: Projection[] = [];
  private byTile = new Map<string, DroneLabel[]>();
  private merged: Sign[] = [];
  private dirty = false;
  private mergedAt = 0;
  private widths = new Map<string, number>();
  // Keep a bounded cache of full-DPR labels. 2M RGBA pixels are ~8 MiB.
  // The moving anchor, hit box, fog and glow still follow each camera frame.
  private stamps = new Map<string,OffscreenCanvas>();
  private stampPixels = 0;
  private stamp(key:string,dpr:number,bw:number,bh:number,font:number,label:string,
      bg:string,fg:string,edge:string,lw:number):OffscreenCanvas|null {
    if(typeof OffscreenCanvas==='undefined')return null;
    const cached=this.stamps.get(key);
    if(cached){
      this.stamps.delete(key);this.stamps.set(key,cached);
      return cached;
    }
    const w=Math.ceil((bw+4)*dpr),h=Math.ceil((bh+4)*dpr);
    if(w>1024||w*h>65536)return null;
    while(this.stamps.size>=96||this.stampPixels+w*h>2097152){
      const first=this.stamps.keys().next().value;
      if(first===undefined)break;
      const old=this.stamps.get(first)!;
      this.stampPixels-=old.width*old.height;
      this.stamps.delete(first);
      old.width=old.height=0;
    }
    const bitmap=new OffscreenCanvas(w,h);
    const pen=bitmap.getContext('2d');
    if(!pen)return null;
    pen.setTransform(dpr,0,0,dpr,2*dpr,2*dpr);
    pen.fillStyle=bg;pen.strokeStyle=edge;pen.lineWidth=lw;
    pen.beginPath();pen.roundRect(0,0,bw,bh,bh/2);pen.fill();pen.stroke();
    pen.font=`700 ${font}px system-ui, sans-serif`;pen.fillStyle=fg;
    pen.textBaseline='middle';pen.textAlign='center';pen.fillText(label,bw/2,bh/2+.5);
    this.stamps.set(key,bitmap);this.stampPixels+=w*h;
    return bitmap;
  }
  private v = new THREE.Vector3();
  private clip = new THREE.Matrix4();
  canvas: HTMLCanvasElement | null = null;
  private ctx: CanvasRenderingContext2D | null = null;
  private size = [0, 0, 0];
  private dirtyTop=Infinity;
  private dirtyBottom=-Infinity;
  /** where each sign was drawn this frame (CSS px), for taps */
  private boxes: { x: number; y: number; w: number; h: number; sx: number; sy: number; s: Sign }[] = [];
  /** the sign whose card is open (drawn lit) */
  selected: string | null = null;
  /** no glow (?signfx=0) */
  private fx = typeof location === "undefined" || !location.search.includes("signfx=0");

  /** The sign under (x, y) (CSS px over the view), the pill or its stem, with a little slack for a
   * finger; the nearest of several. */
  hit(x: number, y: number, slack = 10): Sign | null {
    let best: Sign | null = null, bd = Infinity;
    for (const b of this.boxes) {
      const inPill = x > b.x - slack && x < b.x + b.w + slack && y > b.y - slack && y < b.y + b.h + slack;
      const inStem = Math.abs(x - b.sx) < slack + 4 && y > b.y + b.h && y < b.sy + slack;
      if (!inPill && !inStem) continue;
      const d = Math.hypot(x - (b.x + b.w / 2), y - (b.y + b.h / 2));
      if (d < bd) { bd = d; best = b.s; }
    }
    return best;
  }
  /** Whether a sign has a card to open. */
  static hasCard(s: Sign) { return !!s.live || (s.kind !== 'station' && s.kind !== 'bridge' && s.name.length >= 2); }

  /** every label of a kind now held (the complexes' names, for their bicycles) */
  /** every label within r of (x, y) (a building's names, for what it is) */
  labelsNear(x: number, y: number, r: number): DroneLabel[] { const out: DroneLabel[] = []; for (const l of this.byTile.values()) for (const q of l) if (Math.abs(q.x - x) < r && Math.abs(q.y - y) < r) out.push(q); return out; }
  labelsOfKind(kind: DroneLabel["kind"]): DroneLabel[] { const out: DroneLabel[] = []; for (const l of this.byTile.values()) for (const x of l) if (x.kind === kind) out.push(x); return out; }
  set(tile: string, labels: DroneLabel[] | null) {
    if (labels?.length) this.byTile.set(tile, labels); else if (!this.byTile.delete(tile)) return;
    this.dirty = true;
  }

  /** One sign per complex or building: the same name and kind from neighbouring tiles (a complex
   * across a tile edge) within 600 m are one, at their buildings' weighted centre. */
  private merge() {
    const groups = new Map<string, Sign[]>();
    for (const list of this.byTile.values()) for (const l of list) {
      const k = l.key ?? (l.kind + ":" + (l.camera?.id??l.name)), near = l.key ? undefined : groups.get(k)?.find(s => Math.hypot(s.x - l.x, s.y - l.y) < 600);
      if (near) { near.x = (near.x * near.n + l.x * l.n) / (near.n + l.n); near.y = (near.y * near.n + l.y * l.n) / (near.n + l.n); near.top = Math.max(near.top, l.top); near.info = { ...near.info, ...l.info, complexId: near.info?.complexId ?? l.info?.complexId, pnu: near.info?.pnu ?? l.info?.pnu }; near.n += l.n;near.focused ||= l.focused; }
      else { const sign = { key: k, name: l.name, kind: l.kind, x: l.x, y: l.y, top: l.top, n: l.n, w: 0, info: l.info, camera:l.camera, live: l.live, tint: l.tint,focused:l.focused }, list = groups.get(k); if (list) list.push(sign); else groups.set(k, [sign]); }
    }
    this.merged = [...groups.values()].flat();
    // A provider building name and a mapped facility describe the same sign.
    // Keep the mapped place's stable identity and business info, the register's
    // PNU/height, and never merge two separate mapped branches together.
    const hidden=new Set<Sign>(),normal=(s:string)=>s.replace(/[\s()（）]/g,'').toLowerCase();
    // (the candidates by kind in 160 m cells, each place against its own and the eight round it: every
    // place against every sign was millions of pairs, a 30 ms frame twice a second while tiles came in)
    const cells=new Map<string,Sign[]>(),cellOf=(k:string,x:number,y:number)=>k+'|'+Math.floor(x/160)+'|'+Math.floor(y/160);
    for(const b of this.merged){if(b.info?.place)continue;const c=cellOf(b.kind,b.x,b.y),l=cells.get(c);if(l)l.push(b);else cells.set(c,[b]);}
    const normalized=new Map<string,string>();
    const normalizedName=(name:string)=>{
      let value=normalized.get(name);
      if(value===undefined){value=normal(name);normalized.set(name,value);}
      return value;
    };
    for(const p of this.merged)if(p.info?.place)for(let gx=-1;gx<=1;gx++)for(let gy=-1;gy<=1;gy++)for(const b of cells.get(p.kind+'|'+(Math.floor(p.x/160)+gx)+'|'+(Math.floor(p.y/160)+gy))??[]){
      const dx=p.x-b.x,dy=p.y-b.y;
      if(hidden.has(b)||dx*dx+dy*dy>25600)continue;
      const a=normalizedName(p.name),n=normalizedName(b.name);
      const brand=(s:string)=>s.match(/스타필드|신세계|홈플러스|코스트코|롯데마트|이마트|트레이더스/)?.[0];
      if(a!==n&&!(Math.min(a.length,n.length)>=4&&(a.includes(n)||n.includes(a)))&&!(brand(a)&&brand(a)===brand(n)))continue;
      p.top=Math.max(p.top,b.top);p.info={...b.info,...p.info,pnu:b.info?.pnu??p.info?.pnu};hidden.add(b);
    }
    this.merged=this.merged.filter(s=>!hidden.has(s));
    // Keep the text and its last measured size with the current merge.
    // No projected row or text from an evicted tile survives the next merge.
    this.seen.length = 0;
    this.projections = this.merged.map(s => {
      const {icon,rank} = STYLE[s.kind], card = DroneSigns.hasCard(s);
      const label = (icon ? icon + " " + s.name : s.name) + (card ? " ⓘ" : "");
      return {s,rank,card,label,d:0,sx:0,sy:0,font:0,width:0,widthKey:""};
    });
    this.dirty = false;
  }

  /** Draw for this frame's camera (w × h CSS pixels); `fade`: where the haze starts and ends (m). */
  /** A phone's drone: the labels drawn every other frame, at 1.5x. Their canvas covers the screen —
   * redrawn, rasterised and sent to the compositor each frame at the phone's 2x it was a third of
   * the page's work there; the 3D under them is drawn at its full resolution all the same. */
  lite = false;
  /** on the street (the game): the labels redrawn every other frame — they hardly move between two */
  half = false;
  private frameNo = 0;
  draw(camera: THREE.PerspectiveCamera, w: number, h: number, fade: [number, number]) {
    const cv = this.canvas;
    if (!cv) return;
    if ((this.lite || this.half) && (++this.frameNo & 1) && this.size[0] === w && this.size[1] === h) return;
    if(!this.ctx||this.ctx.canvas&&this.ctx.canvas!==cv){
      this.ctx=cv.getContext("2d");
      this.size=[0,0,0];
    }
    const ctx = this.ctx;
    if (!ctx) return;
    const dpr = Math.min(this.lite ? 1.5 : 2, window.devicePixelRatio || 1);
    if (this.size[0] !== w || this.size[1] !== h || this.size[2] !== dpr) {
      cv.width = Math.round(w * dpr); cv.height = Math.round(h * dpr);
      this.size = [w, h, dpr];
      this.dirtyTop=Infinity;this.dirtyBottom=-Infinity;
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    // Clear only the previous frame's label strip. Include the outer
    // glow, anti-aliasing, the rounded stamp and the stem's anchor dot.
    // A clear skyline does not need a full-size transparent canvas upload.
    if(this.dirtyTop<this.dirtyBottom){
      ctx.clearRect(0,this.dirtyTop,w,this.dirtyBottom-this.dirtyTop);
    }
    this.dirtyTop=Infinity;this.dirtyBottom=-Infinity;
    // (gathered again at most twice a second: tiles arrive in bursts)
    this.visibleSigns(performance.now());
    const cam = camera.position;
    this.clip.multiplyMatrices(camera.projectionMatrix,camera.matrixWorldInverse);
    const seen = this.seen;
    seen.length = 0;
    for (const row of this.projections) {
      const s = row.s;
      const st = STYLE[s.kind];
      const dx=s.x-cam.x,dz=-s.y-cam.z,range=Math.min(st.reach,fade[1]*.92);
      const distance2=dx*dx+dz*dz;
      if (distance2>range*range) continue;
      this.v.set(s.x, s.top + 4, -s.y).applyMatrix4(this.clip);
      if (this.v.z > 1 || this.v.z < -1 || Math.abs(this.v.x) > 1.1 || Math.abs(this.v.y) > 1.1) continue;
      row.d = Math.sqrt(distance2);
      row.sx = (this.v.x * 0.5 + 0.5) * w;
      row.sy = (0.5 - this.v.y * 0.5) * h;
      seen.push(row);
    }
    // the most important and nearest first
    seen.sort(orderSigns);
    this.boxes.length = 0;
    const t = performance.now() / 1000;
    let drawn = 0;
    labels: for (const row of seen) {
      const {d,s,sx,sy,card,label} = row;
      if (drawn >= 60) break;
      const st = STYLE[s.kind];
      const k = 1 - THREE.MathUtils.smoothstep(d, 250, 2200);
      const font = Math.round(10 + 3 * k);
      const lit = this.selected === s.key;
      if (row.font !== font) {
        const key = font + "|" + label;
        let width = this.widths.get(key);
        if (width === undefined) {
          ctx.font = "700 " + font + "px system-ui, sans-serif";
          width = ctx.measureText(label).width;
          this.widths.set(key,width);
        }
        row.font = font;
        row.width = width;
        row.widthKey = key;
      }
      const tw = row.width, wkey = row.widthKey;
      const bw = tw + 14, bh = font + 9, stem = 10 + 8 * k;
      const x0 = sx - bw / 2, y0 = sy - stem - bh;
      if (x0 < -bw || x0 > w || y0 < -bh || sy > h + 4) continue;
      // Reuse the hit boxes. Avoid a second list, tuple iteration and a
      // fresh predicate closure for every candidate in a dense skyline.
      for(const b of this.boxes){
        if(x0 < b.x+b.w+3 && x0+bw+3 > b.x && y0 < b.y+b.h+3 && y0+bh+3 > b.y)continue labels;
      }
      this.boxes.push({ x: x0, y: y0, w: bw, h: bh, sx, sy, s });
      this.dirtyTop=Math.min(this.dirtyTop,Math.floor(y0)-6);
      this.dirtyBottom=Math.max(this.dirtyBottom,Math.ceil(sy)+5);
      drawn++;
      // (fading into the haze with the ground under it)
      ctx.globalAlpha = 1 - 0.85 * THREE.MathUtils.smoothstep(d, fade[0], fade[1] * 0.92);
      const edge = s.tint ?? st.edge;
      ctx.strokeStyle = edge; ctx.lineWidth = 1.5;
      ctx.beginPath(); ctx.moveTo(sx, sy); ctx.lineTo(sx, y0 + bh); ctx.stroke();
      ctx.fillStyle = edge; ctx.beginPath(); ctx.arc(sx, sy, 2.2, 0, Math.PI * 2); ctx.fill();
      const glow = card && this.fx && s.kind!=='cctv' && s.kind!=='bike' && s.kind!=='parking' && s.kind!=='train' && s.kind!=='service' && s.kind!=='exit';
      const lw = glow ? (lit ? 1.8 : 1.2) : 1;
      if (glow) {
        // (a soft glow in the sign's own colour, breathing slowly — a sign to tap; steady and
        // brighter while its card is open)
        const pulse = lit ? 1 : 0.5 + 0.5 * Math.sin(t * 2.4 + sx * 0.02);
        const alpha=ctx.globalAlpha, intensity=alpha*(0.45+0.75*pulse);
        ctx.beginPath(); ctx.roundRect(x0, y0, bw, bh, bh / 2);
        ctx.globalAlpha=intensity*0.07;ctx.lineWidth=7;ctx.stroke();
        ctx.globalAlpha=intensity*0.14;ctx.lineWidth=4;ctx.stroke();
        ctx.globalAlpha=alpha;
      }
      const stamp=this.stamp(dpr+'|'+s.kind+'|'+edge+'|'+lw+'|'+wkey,dpr,bw,bh,font,label,st.bg,st.fg,edge,lw);
      if(stamp){
        ctx.drawImage(stamp,Math.round((x0-2)*dpr)/dpr,Math.round((y0-2)*dpr)/dpr,stamp.width/dpr,stamp.height/dpr);
        continue;
      }
      ctx.fillStyle=st.bg;ctx.lineWidth=lw;
      ctx.beginPath();ctx.roundRect(x0,y0,bw,bh,bh/2);ctx.fill();ctx.stroke();
      ctx.font = `700 ${font}px system-ui, sans-serif`; ctx.fillStyle = st.fg; ctx.textBaseline = "middle"; ctx.textAlign = "center";
      ctx.fillText(label, sx, y0 + bh / 2 + 0.5);
    }
    ctx.globalAlpha = 1;
    if (this.widths.size > 4000) this.widths.clear();
  }

  /** Every sign now known (for the radar). */
  // The radar and the label canvas share a snapshot. Reading a radar
  // tick must not force a complete spatial merge each time a tile arrives.
  visibleSigns(now:number):readonly Sign[]{
    if(this.dirty&&(!this.merged.length||now-this.mergedAt>500)){
      this.merge();this.mergedAt=now;
    }
    return this.merged;
  }
  all(): readonly Sign[] { if (this.dirty) this.merge(); return this.merged; }
}
