import {boreApproach,approachSky} from './boreApproach';
import {portalFinish} from './boreEntrance';
import * as THREE from 'three';
import {clampTunnel,tunnelRoute,type UndergroundRoad} from './tunnelRoute';
import {tunnelSurface} from './tunnelMaterial';
export type FixtureKit={palette:Record<string,number>;parts:Record<string,Record<string,{p:number[];i:number[]}>>};
/** Real road centreline, projected into an east/up/south frame. Both
 * carriageway and lining use exactly the same sections at every joint. */
export function tunnelScene(r:UndergroundRoad,kit:FixtureKit){
 const q=tunnelRoute(r),{length,half,at,depth,lanes,spring,crown}=q;
 const scene=new THREE.Scene(),camera=new THREE.PerspectiveCamera(70,1,.055,480);
 scene.background=new THREE.Color(0xd2e6f5);
 scene.fog=new THREE.Fog(0x516070,95,310);
 scene.add(new THREE.HemisphereLight(0xe2f1ff,0xb5a28a,1.44));
 const key=new THREE.DirectionalLight(0xfff6dd,1.62);key.position.set(-12,21,9);scene.add(key);
 const period=7.5,lamp=half*.623;
 const surf=tunnelSurface(q,r.one,period,lamp);
 const pts:number[]=[],profiles:number[]=[],indices:number[]=[];
 const v=(s:number,x:number,y:number,u:number,kind:number)=>{
  const p=at(s,x,y);pts.push(p.x,p.y,p.z);profiles.push(u,s,kind);
 };
 const strip=(a:number,b:number,x:number,y:number,w:number,h:number,kind:number,u=x,f=w)=>{
  const k=pts.length/3;
  v(a,x,y,u,kind);v(a,w,h,f,kind);v(b,w,h,f,kind);v(b,x,y,u,kind);
  indices.push(k,k+1,k+2,k,k+2,k+3);
 };
 const curb=Math.min(.52,half-q.roadWidth/2-.08),ext=q.ramp+250;
 const span=(start:number,end:number,covered:boolean)=>{
  const count=Math.ceil((end-start)/2.7);
  for(let j=0;j<count;j++){
   const a=start+(end-start)*j/count,b=start+(end-start)*(j+1)/count;
   strip(a,b,-half,0,half,0,0);
   for(const dir of [-1,1]){
    const edge=dir*half,lip=dir*(half-curb);
    strip(a,b,lip,0,lip,.26,3,0,.26);
    strip(a,b,lip,.26,edge,.26,3,0,curb);
    if(curb>.21)strip(a,b,lip-dir*.138,.007,lip-dir*.008,.007,4);
    const k=pts.length/3,top=(s:number)=>covered?spring:1.03+depth(s)*Math.min(spring,4.);
    const wall=1+dir*.1;
    v(a,edge,.26,.26,wall);v(a,edge,top(a),top(a),wall);v(b,edge,top(b),top(b),wall);v(b,edge,.26,.26,wall);
    indices.push(k,k+1,k+2,k,k+2,k+3);
    if(!covered){
     const coping=pts.length/3;
     for(const [s,x] of [[a,edge],[a,edge+dir*.49],[b,edge+dir*.49],[b,edge]]){
      v(s,x,top(s),x,3);
     }
     indices.push(coping,coping+1,coping+2,coping,coping+2,coping+3);
     const start=pts.length/3;
     for(const [s,x] of [[a,edge],[a,edge+dir*80],[b,edge+dir*80],[b,edge]])
      v(s,x,depth(s)*4-.05,x,5);
     indices.push(start,start+1,start+2,start,start+2,start+3);
     continue;
    }
    // Two cable trays sitting proud of the wall.
    for(const y of [2.86,3.03]){
     strip(a,b,edge-dir*.102,y,edge-dir*.102,y+.078,5);
     strip(a,b,edge,y,edge-dir*.102,y,4);
    }
   }
   if(covered){
    const n=r.box?1:24;
    for(let i=0;i<n;i++){
     const x=-half*Math.cos(Math.PI*i/n),w=-half*Math.cos(Math.PI*(i+1)/n);
     strip(a,b,x,crown(x),w,crown(w),2);
    }
   }
  }
 };
 span(-ext,0,false);span(0,length,true);span(length,length+ext,false);
 const shell=new THREE.BufferGeometry();
 shell.setAttribute('position',new THREE.Float32BufferAttribute(pts,3));shell.setAttribute('profile',new THREE.Float32BufferAttribute(profiles,3));shell.setIndex(indices);
 scene.add(new THREE.Mesh(shell,surf));
 const tmp=new THREE.Object3D();
 const matrix=(x:number,h:number,s:number,yaw=0,sx=1,sy=1,sz=1)=>{
  const p=at(s,x,h);tmp.position.set(p.x,p.y,p.z);tmp.rotation.set(0,Math.atan2(-p.rz,p.rx)+yaw,0);tmp.scale.set(sx,sy,sz);tmp.updateMatrix();return tmp.matrix.clone();
 };
 const repeat=(g:THREE.BufferGeometry,m:THREE.Material,list:THREE.Matrix4[])=>{
  if(!list.length){g.dispose();m.dispose();return}
  const mesh=new THREE.InstancedMesh(g,m,list.length);
  list.forEach((t,i)=>mesh.setMatrixAt(i,t));scene.add(mesh);
 };
 const boxes=(color:number,list:THREE.Matrix4[],lit=false)=>repeat(new THREE.BoxGeometry(),lit?new THREE.MeshBasicMaterial({color}):new THREE.MeshStandardMaterial({color,roughness:.82}),list);
 const mount:Record<string,THREE.Matrix4[]>={luminaire:[],fan:[],cabinet:[],spray:[]};
 const markers:THREE.Matrix4[]=[],brackets:THREE.Matrix4[]=[],signals:THREE.Matrix4[]=[],paint:THREE.Matrix4[]=[],lines:THREE.Matrix4[]=[];
 for(let s=2;s<length-1;s+=period){
  for(const d of [-1,1]){
   mount.luminaire.push(matrix(d*lamp,crown(lamp)-.075,s));
   markers.push(matrix(d*(half-curb-.013),.16,s,0,.028,.082,.27));
  }
 }
 for(let s=9;s<length-2;s+=48){
  for(const d of [-1,1])mount.cabinet.push(matrix(d*(half-.012),.17,s,d>0?Math.PI:0));
 }
 for(let s=1.5;s<length-1.49;s+=3)for(const d of [-1,1]){
  const x=d*(half-.235);mount.spray.push(matrix(x,Math.min(3.83,crown(x)-.22),s));
 }
 for(let s=25;s<length-4;s+=172){
  const side=lanes>1?[-1,1]:[0];
  if(!r.box)for(const d of side){
   const x=d*half*.24;mount.fan.push(matrix(x,crown(x)-.044,s));
  }
 }
 for(let s=4;s<length-1;s+=201){
  const y=q.clear+.134;
  brackets.push(matrix(0,y+.22,s,0,half*2,.055,.11));
  for(let i=0;i<lanes;i++){
   const x=q.laneWidth*(i-(lanes-1)*.5);
   const front=!r.one&&i<Math.floor(lanes/2)?-1:1;
   signals.push(matrix(x,y,s,0,.61,.395,.132));
   for(const d of [-1,1]){
    const t=matrix(x+d*.065,y-.02,s-front*.08,0,.202,.042,.02);
    const u=new THREE.Quaternion(),p=new THREE.Vector3(),scale=new THREE.Vector3();t.decompose(p,u,scale);
    u.multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0,0,1),d*.78));paint.push(new THREE.Matrix4().compose(p,u,scale));
   }
   paint.push(matrix(x,y+.039,s-front*.08,0,.044,.241,.02));
  }
 }
 portalFinish(q,r,matrix,repeat);
 for(const [name,pieces] of Object.entries(kit.parts))for(const [m,part] of Object.entries(pieces)){
  const g=new THREE.BufferGeometry();g.setAttribute('position',new THREE.Float32BufferAttribute(part.p,3));g.setIndex(part.i);g.computeVertexNormals();
  const metal=m==='steel'||m==='rim',glow=['led','green','alarm'].includes(m);
  const material=glow?new THREE.MeshBasicMaterial({color:kit.palette[m]}):new THREE.MeshStandardMaterial({color:kit.palette[m],metalness:metal?.51:.13,roughness:metal?.33:.64});
  const list=mount[name];
  if(!list?.length){g.dispose();material.dispose();continue}
  // Bound fixture geometry on long real routes. Draw only nearby bays.
  for(let i=0;i<list.length;i+=32)repeat(g,material,list.slice(i,i+32));
 }
 boxes(0xffce79,markers,true);boxes(0x969ea2,brackets);boxes(0x101920,signals);boxes(0x36ffaf,paint,true);
 for(let s=3;s<length;s+=4.5)for(const d of [-1,1])lines.push(matrix(d*(half-.052),.658,s,0,.028,.038,2.8));
 boxes(0xdef7ff,lines,true);
 boreApproach(q,matrix,repeat);
 const dome=approachSky();
 scene.add(dome);
 // On straight bores the far clipping plane would otherwise expose sky
 // through the lining. End the view inside the fully fogged section.
 const veilShape=new THREE.Shape();
 veilShape.moveTo(-half,-.03);
 for(let i=0;i<=24;i++){
  const x=-half*Math.cos(Math.PI*i/24);
  veilShape.lineTo(x,crown(x));
 }
 veilShape.lineTo(half,-.03);
 const fogSection=new THREE.ShapeGeometry(veilShape);
 const veils=[-1,1].map(dir=>{
  const mat=new THREE.MeshBasicMaterial({color:new THREE.Color(.086,.108,.119),fog:false,side:THREE.DoubleSide,transparent:true,depthWrite:false});
  const mesh=new THREE.Mesh(fogSection,mat);
  mesh.matrixAutoUpdate=false;scene.add(mesh);
  return {dir,mat,mesh};
 });
 const sky=new THREE.Color(0xc9dded),interior=new THREE.Color(0x53616b);
 const pose=(s:number,x:number,h:number,yaw:number,pitch:number)=>{
  const p=at(s,x,h),a=at(s-1),b=at(s+1);
  const k=clampTunnel(Math.min(s,length-s)/125,0,1);
  (scene.background as THREE.Color).copy(sky).lerp(interior,k);
  scene.fog!.color.copy(scene.background as THREE.Color);
  surf.uniforms.eye.value.set(x,s,h);
  camera.position.set(p.x,p.y,p.z);
  dome.position.copy(camera.position);
  for(const {dir,mat,mesh} of veils){
   const t=s+dir*314;
   mat.opacity=clampTunnel(Math.min(t,length-t)/38,0,1);
   mesh.visible=mat.opacity>0;
   if(mesh.visible){
    mesh.matrix.copy(matrix(0,0,t));mesh.matrixWorldNeedsUpdate=true;
   }
  }
  camera.rotation.set(Math.atan2(b.y-a.y,2)+pitch,Math.atan2(-p.rz,p.rx)+yaw,0,'YXZ');
 };
 const dispose=()=>{
  const resources=new Set<{dispose():void}>();
  scene.traverse(o=>{if(o instanceof THREE.Mesh){resources.add(o.geometry);resources.add(o.material);if(o.material.map)resources.add(o.material.map);if(o instanceof THREE.InstancedMesh)resources.add(o)}});
  resources.forEach(v=>v.dispose());
 };
 return {pose,scene,camera,q,dispose};
}
