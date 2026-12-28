/// <reference lib="webworker" />
import './workerCpuRaster';
import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import {parnasFootprint,towerShell,towerGlazing} from "./surveyTower";
import { photoTextureAt, photoBuildingsNear, surveyedShape, surveyModelCacheStats, type PhotoBuilding,type SurveyFailure } from "./vworld3d";
import { fastMergeVertices } from "./fastMerge";
import { aerialColours, type AerialColours } from "./aerial";
import { matchSurveyBuildings,surveyCompleteFor,surveyAlignment,type SurveyBlock } from './surveyBuildingMatch';
import type {SurveyShapeModel} from './surveyShapeModel';
import {modelBlocksRoad} from './roadModelConflict';
import {ringIndex} from './footprintIndex';
import {alignSurveyWallFrames} from './surveyWallFrames';
import {surveyRoofEdges} from './surveyRoofEdges';
import {surveyOfficeTrim,surveyHouseEntry,surveySillFlashings,shopFrontCap} from './surveyOfficeTrim';
import {withWallSwatch} from './surveySwatch';
import {alignObservedBays} from './surveyRepetition';
import {surveyLedges} from './surveyLedges';
import {measuredFascia,type Fascia} from './droneFascia';
import {applyBuildingAppearance,surveyedAppearance,type BuildingAppearance} from './buildingAppearance';
import {mergeSurveyParts} from './surveyPartMerge';
import {unpackRings,type PackedRoadGuard} from './nearBuildingTargets';
import {paintSurveySourceColour} from './surveySourceColour';

/* Use the model's own atlas only for eligible towers after footprint and
 * road checks. Other buildings keep their constructed materials. */

export type SurveyJob = {
  id: number; key: string; lat0: number; lon0: number;
  /** RingResult.towers: x, y, height, ground, index start, count, style, outline, area (9 each) */
  towers: Float32Array;
  /** the outlines of the large complexes (empty for the rest), one per tower */
  outlines: [number, number][][];
  /** each block's colour (r, g, b) */
  tints: Float32Array;
  /** Optional exact coarse wall RGB then roof RGB per target; missing evidence is NaN. */
  surfaceTints?:Float32Array;
  /** Registered floor height relative to the shared facade's floor grid. */
  facadeScale?: Float32Array;
  appearances?: (BuildingAppearance|undefined)[];
  /** View position and fine trim range in scene metres, at survey time. */
  trimView?: [number,number,number];
  /** The preceding GPU-ready batches, cloned without detaching live geometry. */
  previous?:SurveyPart[];
  roadGuard?:PackedRoadGuard;
  towerSize?:number;
  debug?:boolean;
};
export type SurveyPart = { material: number; position: Float32Array; normal: Float32Array; uv: Float32Array | null; color: Float32Array; facade?:Float32Array|null; index: Uint32Array;
  /** Index ranges refer to one source model even when materials differ. */
  models?:{key:string;start:number;count:number;error:number}[];
  /** style, source outline, first vertex, vertex count, surface (0 wall, 1 roof, 2 end) */
  paintSpans: Uint32Array; sphere: [number, number, number, number]; box: [number, number, number, number, number, number] };
/** material: the block's style index (SURVEY_STYLES: its facade), or -1 the plain one */
export type SurveyResult = { atlases?:ImageBitmap[];glazing?:ReturnType<typeof towerGlazing>[]; fronts?:[number,Fascia][]; id: number; parts: SurveyPart[]; hide: Float32Array; models: number; matched: number; ms: number; retry: boolean;
  cache?:ReturnType<typeof surveyModelCacheStats>;
  misses?:{source:number;x:number;y:number;complete:boolean;nearest:{x:number;y:number;height:number;distance:number;roadRejected:boolean;conflict?:[number,number,number];hull:[number,number][]}[]}[];
  /** the tall models found (centre x, y and top), for checking */
  tall?: number[] };
export type FacadeJob={kind:'facades';id:number;key:string;models:SurveyShapeModel[];blocks?:SurveyBlock[];extra?:number[];want?:number[];roads?:[number,number][][];buildingRings?:[number,number][][]};
export type FacadeResult={id:number;matches?:[number,number[]][];checked?:number[];rejected?:number[]};

/** A tile's buildings' colours, read off the aerial photographs (aerial.ts: the roof's median,
 * the facade's bright paint beside the outline) — read, never drawn. */
export type ColourJob = { kind: "colours"; id: number; key: string; lat0: number; lon0: number; rings: [number, number][][] };
export type ColourResult = { id: number; colours: (AerialColours | null)[]; retry: boolean };

const scope = self as unknown as DedicatedWorkerGlobalScope;
const roadContexts=new Map<string,{roads:ReturnType<typeof ringIndex>;buildings:ReturnType<typeof ringIndex>}>();

scope.onmessage = async (e: MessageEvent<SurveyJob | ColourJob | FacadeJob>) => {
  if('kind' in e.data&&e.data.kind==='facades'){
    const j=e.data;
    const models=j.models.map(m=>{let height=-Infinity;for(let i=2;i<m.position.length;i+=3)height=Math.max(height,m.position[i]);return {cx:m.cx??0,cy:m.cy??0,hull:m.hull??[],height};});
    const matches=j.blocks?[...matchSurveyBuildings(j.blocks,models,j.models[0]?.ox??0,j.models[0]?.oy??0)]:undefined;
    const want=matches?new Set([...matches.flatMap(([,a])=>a),...j.extra??[],...j.want??[]]):null;
    const checked=j.models.map((_,i)=>i).filter(i=>!want||want.has(i)),rejected:number[]=[];
    if(j.roads&&j.buildingRings){const onRoad=ringIndex(j.roads),onBuilding=ringIndex(j.buildingRings,.75);
      for(const i of checked){const m=j.models[i];if(modelBlocksRoad(m.position,m.index,m.ox,m.oy,onRoad,onBuilding))rejected.push(i);}}
    scope.postMessage({id:j.id,matches,checked,rejected} satisfies FacadeResult);return;
  }
  if ((e.data as ColourJob).kind === "colours") {
    const j = e.data as ColourJob;
    // (level 17, ~1 m a pixel: a roof's colour reads as well, at a sixteenth of the pictures)
    try {
      const colours = await aerialColours(j.key, j.lat0, j.lon0, j.rings, undefined, 17, true);
      scope.postMessage({ id: j.id, colours, retry: false } satisfies ColourResult);
    } catch { scope.postMessage({ id: j.id, colours: [], retry: true } satisfies ColourResult); }
    return;
  }
  return survey(e as MessageEvent<SurveyJob>);
};

async function survey(e: MessageEvent<SurveyJob>) {
  const t0 = performance.now();
  const { id, key, lat0, lon0, towers, tints, surfaceTints, outlines, facadeScale,appearances } = e.data;
  const T = 9;
  const blocks = Array.from({ length: towers.length / T }, (_, i) => ({
    x: towers[i * T], y: towers[i * T + 1], h: towers[i * T + 2], g: towers[i * T + 3], s: towers[i * T + 4], n: towers[i * T + 5], style: towers[i * T + 6],
    c: new THREE.Color(tints[i * 3], tints[i * 3 + 1], tints[i * 3 + 2]), sourceTints:surfaceTints?.subarray(i*6,i*6+6), scale: facadeScale?.[i] ?? 1, source: towers[i * T + 7], outline: outlines[i] ?? [],appearance:appearances?.[i],floors:appearances?.[i]?.floors,observedWall:false,observedRoof:false,
  }));
  // (a large complex's whole outline is looked over, not just round its centre)
  const probes: { x: number; y: number }[] = [...blocks];
  let photos: PhotoBuilding[] = [];
  const failures:SurveyFailure[]=[];
  try { photos = await photoBuildingsNear(key, lat0, lon0, probes, { onFailure: f=>failures.push(f), deadlineMs: 8000,outlines,swatchView:e.data.trimView }); } catch { failures.push({kind:'unknown'}); }
  photos.forEach(ph=>ph.geometry.computeBoundingBox());
  const measured=photos.map(({cx,cy,hull,geometry})=>({cx,cy,hull,height:geometry.boundingBox!.max.z}));
  const [ox,oy]=surveyAlignment(blocks,measured);
  const diagnostics=e.data.debug?photos.map(ph=>({key:ph.key,x:ph.cx+ox,y:ph.cy+oy,height:ph.geometry.boundingBox!.max.z,hull:ph.hull.map(([x,y])=>[x+ox,y+oy] as [number,number])})):[];
  const roadRejected=new Set<string>();
  const roadConflicts=new Map<string,[number,number,number]>();
  const complete=surveyCompleteFor(blocks,failures);
  // Only models that can replace one of this batch's registered buildings need
  // the expensive annex/road check. Neighbour models are never displayed.
  const preliminary=matchSurveyBuildings(blocks,measured,ox,oy,complete);
  const wanted=new Set([...preliminary.values()].flat());
  const guard=e.data.roadGuard;
  if(guard){let context=roadContexts.get(guard.key);
    if(!context){context={roads:ringIndex(unpackRings(guard.roads)),buildings:ringIndex(unpackRings(guard.buildings),.75)};roadContexts.set(guard.key,context);if(roadContexts.size>2)roadContexts.delete(roadContexts.keys().next().value!);}
    photos=photos.filter((ph,i)=>{if(!wanted.has(i))return true;const rejected=modelBlocksRoad(ph.geometry.attributes.position.array as Float32Array,ph.geometry.index?.array??null,ox,oy,context!.roads,context!.buildings,e.data.debug?p=>roadConflicts.set(ph.key,p):undefined);if(rejected){roadRejected.add(ph.key);ph.geometry.dispose();}return !rejected;});
  }
  type Piece = { g: THREE.BufferGeometry; style: number; source: number; surface: number; key:string; error:number };
  let modelKey='',heightError=0;
  const byMat = new Map<number, Piece[]>();
  const put = (m: number, g: THREE.BufferGeometry | null, c: THREE.Color, bl: (typeof blocks)[number], surface = 0, serviceRoof?:number) => {
    if (!g) return;
    if(surface===3){
      // Folded metal has its own vertex colours. Exclude it from subsequent
      // wall/roof tint spans while sharing the already bound facade material.
      const shared=fastMergeVertices(g);
      if(shared!==g)g.dispose();
      const list=byMat.get(m)??[];
      list.push({g:shared,style:bl.style,source:bl.source,surface,key:modelKey,error:heightError});
      byMat.set(m,list);
      return;
    }
    const n = g.getAttribute("position").count;
    if(bl.appearance){
      applyBuildingAppearance(g,bl.appearance,bl.g-.25,surface!==0,serviceRoof);
      if(surface===0&&bl.appearance.style==='villa'){
        const door=surveyHouseEntry(g,bl.g-.25,bl.appearance);
        if(door)put(bl.style,door,bl.c,bl,3);
      }
      m=bl.style;
    }else{
      const col = new Float32Array(n * 3);
      for (let j = 0; j < n; j++) { col[j * 3] = c.r; col[j * 3 + 1] = c.g; col[j * 3 + 2] = c.b; }
      g.setAttribute("color", new THREE.BufferAttribute(col, 3));
    }
    const uv = g.getAttribute('uv');
    if (!bl.appearance&&m >= 0 && surface === 0 && uv && bl.scale !== 1) for (let j = 0; j < uv.count; j++) uv.setY(j,uv.getY(j)*bl.scale);
    // (one attribute set per material: merged geometries must agree)
    for (const name of Object.keys(g.attributes)) if (!["position", "normal", "uv", "color","facade"].includes(name)) g.deleteAttribute(name);
    if(!g.getAttribute('facade'))g.setAttribute('facade',new THREE.BufferAttribute(new Float32Array(n*4),4));
    if (!g.getAttribute("normal")) g.computeVertexNormals();
    const shared = fastMergeVertices(g);
    if (shared !== g) g.dispose();
    // Reliable wall and deck colours are already baked into the mesh.
    // Exclude each independently from coarse tint replay. A roof still
    // accepts late aerial paint when the measured atlas is inconclusive.
    const observed=surface===1?bl.observedRoof:bl.observedWall;
    if(!observed)paintSurveySourceColour(shared.getAttribute('color').array as Float32Array,surface,bl.sourceTints);
    let list = byMat.get(m); if (!list) byMat.set(m, list = []);
    list.push({ g: shared, style: bl.style, source: bl.source, surface:observed?3:surface, key:modelKey, error:heightError });
  };
  const fronts=new Map<number,Fascia>();
  const hide: number[] = [];
  let matched = 0;
  // Only rejected models invalidate the indices and multipart coverage.
  const groups = !roadRejected.size ? preliminary : matchSurveyBuildings(blocks, photos.map(ph => ({ ...ph, height: ph.geometry.boundingBox!.max.z })), ox, oy, complete);
  const misses=e.data.debug?blocks.flatMap((bl,i)=>groups.has(i)?[]:[{source:bl.source,x:bl.x,y:bl.y,complete:complete[i],nearest:diagnostics.map(ph=>({x:ph.x,y:ph.y,height:ph.height,hull:ph.hull,distance:Math.hypot(bl.x-ph.x,bl.y-ph.y),roadRejected:roadRejected.has(ph.key),conflict:roadConflicts.get(ph.key)})).sort((a,b)=>a.distance-b.distance).slice(0,3)}]):undefined;
  const mapped:SurveyPart[]=[],atlases:ImageBitmap[]=[],glazing:ReturnType<typeof towerGlazing>[]=[];
  const deadline=performance.now()+5200;
  for (const [bi, models] of groups) {
    const target=blocks[bi],parnas=parnasFootprint(outlines[bi]??[],lat0,lon0);
    if(e.data.towerSize&&(target.appearance?.photoTower||parnas)){
      const shells:SurveyPart[]=[],images:ImageBitmap[]=[],finishes:ReturnType<typeof towerGlazing>[]=[];
      let failed=false;
      for(const mi of models){
        const ph=photos[mi];
        const shell=towerShell(ph,ox,oy,target.g-.25,Math.abs(target.h-ph.geometry.boundingBox!.max.z),atlases.length+images.length);
        if(!shell)break;
        const remaining=Math.floor(deadline-performance.now());
        if(remaining<=0){failed=true;break;}
        const signal=AbortSignal.timeout(Math.min(2800,remaining));
        const tex=await photoTextureAt(key,ph.src,parnas?e.data.towerSize:Math.min(e.data.towerSize,1024),signal,ph.embeddedTower).catch(()=>null);
        const bitmap=tex?.image as ImageBitmap|undefined;
        tex?.dispose();
        if(!bitmap||signal.aborted){bitmap?.close();failed=true;break;}
        const preview=!!tex?.userData.embeddedThumbnail||Math.max(bitmap.width,bitmap.height)<384;
        finishes.push(towerGlazing(shell,target.floors??0,target.appearance?.style==='apt',parnas,preview,target.appearance,ph.swatch));
        shells.push(shell);images.push(bitmap);
      }
      if(shells.length&&shells.length===models.length){
        mapped.push(...shells);atlases.push(...images);glazing.push(...finishes);
        matched++;hide.push(target.style,target.s,target.n);continue;
      }
      for(const image of images)image.close();
      // A transient outage keeps the live coarse owner, with per-target backoff.
      if(failed){failures.push({kind:'unknown'});continue;}
    }
    for (const mi of models) {
      const bl = {...blocks[bi]};
      const ph = photos[mi], top = ph.geometry.boundingBox!.max.z;
      modelKey=ph.key;
      heightError=Math.abs(bl.h-top);
      const shape = surveyedShape(ph, bl.g - 0.25, undefined, 1.0, undefined, top < 150||bl.appearance?.style==='apt');
      if(bl.appearance){
        const body=shape.roofZ===null?top:shape.roofZ-shape.z0;
        const profile=surveyedAppearance(bl.appearance,body);
        bl.appearance=withWallSwatch(profile,ph.swatch,ph.deck);
        bl.observedWall=bl.appearance.wall!==profile.wall;
        bl.observedRoof=bl.appearance.roof!==profile.roof||!!profile.roofKnown;
      }
      if(bl.appearance){
        for(const g of [shape.walls,shape.ends,shape.cores,shape.bands])alignSurveyWallFrames(g);
      }
      for (const gg of [shape.walls, shape.roofs, shape.cores, shape.ends, shape.bands, shape.painted]) gg?.translate(ox, oy, 0);
      if(bl.appearance)alignObservedBays(shape.walls,bl.appearance,ph.repeats,shape.z0,ox,oy);
      if(bl.appearance?.business && shape.walls){
        const wall=measuredFascia(shape.walls,bl.g-.25,bl.appearance.storey);
        put(bl.style,shopFrontCap(wall,bl.appearance,e.data.trimView),bl.c,bl,3);
        if(wall && wall.width>(fronts.get(bl.source)?.width??0)) fronts.set(bl.source,wall);
      }
      const trim=bl.appearance?surveyLedges(shape.walls,shape.z0,bl.appearance):null;
      put(-1,trim,bl.c,bl,2);
      if(bl.appearance)put(bl.style,surveyOfficeTrim(shape.walls,shape.z0,bl.appearance,bl.g-.25),bl.c,bl,3);
      if(bl.appearance)put(bl.style,surveySillFlashings(shape.walls,bl.g-.25,bl.appearance,e.data.trimView),bl.c,bl,3);
      if(bl.appearance)put(bl.style,surveyRoofEdges(shape.roofs,shape.z0,bl.appearance,[shape.walls,shape.ends,shape.bands,shape.cores],e.data.trimView),bl.c,bl,3);
      put(bl.style, shape.walls, bl.c, bl); put(-1, shape.roofs, bl.c, bl, 1);
      put(-1, shape.cores, bl.c, bl,2,shape.roofZ??undefined); put(-1, shape.bands, bl.c, bl,2); put(-1, shape.ends, bl.c.clone().multiplyScalar(0.86), bl, 2);
      shape.painted?.dispose();
    }
    matched++;
    const bl=blocks[bi];
    hide.push(bl.style, bl.s, bl.n);
  }
  const parts: SurveyPart[] = [];
  for (const [material, list] of byMat) {
    // (with and without uv apart: a part made without one keeps the plain material's look)
    const withUv = list.filter(p => p.g.getAttribute("uv")), without = list.filter(p => !p.g.getAttribute("uv"));
    for (const group of [withUv, without]) {
      if (!group.length) continue;
      const merged = mergeGeometries(group.map(p => p.g), false);
      if (!merged) continue;
      const a = (n: string) => (merged.getAttribute(n)?.array as Float32Array | undefined) ?? null;
      const index = merged.index ? new Uint32Array(merged.index.array) : new Uint32Array(Array.from({ length: merged.getAttribute("position").count }, (_, i) => i));
      const ranges:NonNullable<SurveyPart['models']>=[];
      let start=0;
      for(const p of group){
        const count=p.g.index?.count??p.g.getAttribute('position').count;
        if(p.key && count)ranges.push({key:p.key,start,count,error:p.error});
        start+=count;
      }
      const spans: number[] = []; let first = 0;
      for (const p of group) { const n = p.g.getAttribute('position').count; if(p.surface!==3)spans.push(p.style, p.source, first, n, p.surface); first += n; p.g.dispose(); }
      merged.computeBoundingBox(); merged.computeBoundingSphere();
      const s = merged.boundingSphere!;
      const b = merged.boundingBox!;
      const part: SurveyPart = { material, models:ranges, position: a("position")!, normal: a("normal")!, uv: a("uv"), color: a("color")!,facade:a('facade'), index, paintSpans: new Uint32Array(spans), sphere: [s.center.x,s.center.y,s.center.z,s.radius], box: [b.min.x,b.min.y,b.min.z,b.max.x,b.max.y,b.max.z] };
      parts.push(part);
      merged.dispose();
    }
  }
  const hideArr = new Float32Array(hide);
  const tall: number[] = [];
  for (const ph of photos) { ph.geometry.computeBoundingBox(); const top = ph.geometry.boundingBox!.max.z; if (top > 60) tall.push(Math.round(ph.cx + ox), Math.round(ph.cy + oy), Math.round(top)); }
  photos.forEach(ph => ph.geometry.dispose());
  const merged=parts.length&&e.data.previous?.length?mergeSurveyParts([...e.data.previous,...parts]):parts;
  merged.push(...mapped);
  const buffers:Transferable[]=[hideArr.buffer,...atlases];
  for(const p of merged)for(const a of [p.position,p.normal,p.uv,p.color,p.facade,p.index,p.paintSpans])if(a)buffers.push(a.buffer as ArrayBuffer);
  const out: SurveyResult = { atlases,glazing,fronts:[...fronts], id, parts:merged, hide: hideArr, models: photos.length, matched, ms: performance.now() - t0, retry: failures.length > 0, tall,misses,cache:e.data.debug?surveyModelCacheStats():undefined };
  scope.postMessage(out, [...new Set(buffers)]);
}
