/// <reference lib="webworker" />
import {rasterRoof,type RoofPart,type RoofGrid} from './surveyRoofRaster';
import * as THREE from 'three';
import {seaOutsideBox} from './coastGeometry';
import {sinkSeaGeometry,waterOutsideCoast} from './seaGroundGeometry';
import type {CoastData} from './coastField';
import {fieldFrom,gridAt,type FieldData,type HeightGrid} from './waterCore';
import {lowerDepartureBed} from './departureBed';
import {syncGroundRelief} from './roadDrape';
type ReliefJob={kind:'relief';grid:{xs:Float64Array;ys:Float64Array};ground:Float32Array;normals:Float32Array;
  position:Float32Array;normal:Float32Array};
type BedJob={kind:'bed';field:FieldData;grid:HeightGrid;offset:number;position:Float32Array;index:Uint32Array};
export type CoastGeometryJob = {kind:'roofs';grid:HeightGrid;parts:RoofPart[]} | ReliefJob | BedJob | {kind:'cut';attributes:Record<string,{array:Float32Array;size:number;normalized:boolean}>;index:Uint32Array;box:[number,number,number,number];matrix:number[];inside:boolean;coast?:CoastData;skirtDepth?:number} | {kind:'sink';attributes:Record<string,{array:Float32Array;size:number;normalized:boolean}>;index:Uint32Array;coast:CoastData;heightOffset:number} | {kind:'normals';position:Float32Array;index:Uint32Array};
export type CoastGeometryResult = {id:number;roofs?:RoofGrid|null;attributes:Record<string,{array:Float32Array;size:number;normalized:boolean}>;index:Uint32Array;sphere:{x:number;y:number;z:number;radius:number};error?:boolean};
const scope=self as unknown as DedicatedWorkerGlobalScope;
scope.onmessage=async(e:MessageEvent<CoastGeometryJob&{id:number}>)=>{
  let source:THREE.BufferGeometry|null=null,result:THREE.BufferGeometry|null=null;
  try{
    const j=e.data;source=new THREE.BufferGeometry();
    if(j.kind==='roofs'){
      const scan=rasterRoof(j.parts,gridAt(j.grid));
      let step=scan.next();
      while(!step.done)step=scan.next();
      const roofs=step.value;
      const reply:CoastGeometryResult={id:j.id,roofs,attributes:{},index:new Uint32Array(0),sphere:{x:0,y:0,z:0,radius:-1}};
      scope.postMessage(reply,roofs?[roofs.h.buffer]:[]);
      return;
    }
    if(j.kind==='bed'){
      const field=fieldFrom(j.field,gridAt(j.grid));
      const changed=lowerDepartureBed(j.position,field,j.offset);
      // A dry sector needs no uploads or normal pass. Topology is immutable.
      const reply:CoastGeometryResult={id:j.id,attributes:{},index:new Uint32Array(0),sphere:{x:0,y:0,z:0,radius:-1}};
      if(!changed){scope.postMessage(reply);return;}
      source.setAttribute('position',new THREE.BufferAttribute(j.position,3));
      source.setIndex(new THREE.BufferAttribute(j.index,1));
      source.computeVertexNormals();source.computeBoundingSphere();
      const b=source.boundingSphere!,normal=source.attributes.normal.array as Float32Array;
      reply.sphere={x:b.center.x,y:b.center.y,z:b.center.z,radius:b.radius};
      reply.attributes={position:{array:j.position,size:3,normalized:false},normal:{array:normal,size:3,normalized:false}};
      scope.postMessage(reply,[j.position.buffer,normal.buffer]);
      return;
    }
    if(j.kind==='relief'){
      source.userData.grid=j.grid;
      source.setAttribute('position',new THREE.BufferAttribute(j.ground,3));
      source.setAttribute('normal',new THREE.BufferAttribute(j.normals,3));
      result=new THREE.BufferGeometry();
      const position=new THREE.BufferAttribute(j.position,3);
      result.setAttribute('position',position);
      result.setAttribute('normal',new THREE.BufferAttribute(j.normal,3));
      await syncGroundRelief(source,result,async()=>true);
      // The mesh retains its original topology, UVs and all other attributes.
      const b=result.boundingSphere;
      scope.postMessage({id:j.id,attributes:{position:{array:j.position,size:3,normalized:false},
        normal:{array:j.normal,size:3,normalized:false}},index:new Uint32Array(0),
        sphere:{x:b?.center.x??0,y:b?.center.y??0,z:b?.center.z??0,radius:b?.radius??-1}} satisfies CoastGeometryResult,[j.position.buffer,j.normal.buffer]);
      return;
    }
    source.setIndex(new THREE.BufferAttribute(j.index,1));
    if(j.kind==='cut'||j.kind==='sink'){
      for(const[k,a]of Object.entries(j.attributes))source.setAttribute(k,new THREE.BufferAttribute(a.array,a.size,a.normalized));
      result=j.kind==='sink'?sinkSeaGeometry(source,j.coast,j.heightOffset):seaOutsideBox(source,j.box,new THREE.Matrix4().fromArray(j.matrix),j.inside,false,j.skirtDepth);
      if(j.kind==='cut'&&j.coast){const cut=result;result=waterOutsideCoast(cut,j.coast,new THREE.Matrix4().fromArray(j.matrix));cut.dispose();}
    }else{
      source.setAttribute('position',new THREE.BufferAttribute(j.position,3));source.computeVertexNormals();source.computeBoundingSphere();result=source;
    }
    const attributes:CoastGeometryResult['attributes']={},transfer:ArrayBuffer[]=[];
    for(const[k,a]of Object.entries(result.attributes)){const array=a.array as Float32Array;attributes[k]={array,size:a.itemSize,normalized:a.normalized};transfer.push(array.buffer as ArrayBuffer);}
    const index=result.index!.array as Uint32Array,b=result.boundingSphere??new THREE.Sphere();transfer.push(index.buffer as ArrayBuffer);
    scope.postMessage({id:j.id,attributes,index,sphere:{x:b.center.x,y:b.center.y,z:b.center.z,radius:b.radius}} satisfies CoastGeometryResult,[...new Set(transfer)]);
  }catch{scope.postMessage({id:e.data.id,error:true});}
  finally{if(result!==source)result?.dispose();source?.dispose();}
};
