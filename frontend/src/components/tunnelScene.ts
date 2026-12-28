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
    v(a,edge,.26,.26,1);v(a,edge,top(a),top(a),1);v(b,edge,top(b),top(b),1);v(b,edge,.26,.26,1);
    indices.push(k,k+1,k+2,k,k+2,k+3);
    if(!covered){
     strip(a,b,edge,-.04,edge+dir*65,-.04,5);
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
   signals.push(matrix(x,y,s,0,.61,.395,.132));
   for(const d of [-1,1]){
    const t=matrix(x+d*.065,y-.02,s-.08,0,.202,.042,.02);
    const u=new THREE.Quaternion(),p=new THREE.Vector3(),scale=new THREE.Vector3();t.decompose(p,u,scale);
    u.multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0,0,1),d*.78));paint.push(new THREE.Matrix4().compose(p,u,scale));
   }
   paint.push(matrix(x,y+.039,s-.08,0,.044,.241,.02));
  }
 }
 for(const s of [0,length]){
  const top=q.height+1.12;
  for(let j=0;j<48;j++){
   const x=half*2*((j+.5)/48-.5),y=crown(x);
   brackets.push(matrix(x,(y+top)/2,s,0,half*2/48+.002,top-y,.86));
  }
  for(const d of [-1,1])brackets.push(matrix(d*(half+.46),top/2,s,0,.92,top,.94));
 }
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
 // A simple peripheral skyline outside the measured bore.
 const skyline:THREE.Matrix4[]=[],trees:THREE.Matrix4[]=[];
 for(const d of [-1,1])for(let i=0;i<65;i++){
  const s=(d<0?0:length)+d*(7+i*4.45);
  for(const side of [-1,1]){
   if(i%4===0){const h=11+23*Math.sin(i*2)**2;skyline.push(matrix(side*(half+22+i%17),h/2,s,0,10,h,11));}
   trees.push(matrix(side*(half+5.4+Math.sin(i)),1.61,s,0,2.7,3.15+Math.sin(i),2.8));
  }
 }
 const texture=document.createElement('canvas');texture.width=256;texture.height=512;
 const c=texture.getContext('2d')!;
 c.fillStyle='#bab7ae';c.fillRect(0,0,256,512);
 for(let y=0;y<16;y++)for(let x=0;x<8;x++){
  c.fillStyle='#63676a';c.fillRect(x*32+3,y*32+5,26,21);
  c.fillStyle=['#637b8c','#5a7486','#94a8ae','#8495a3'][(x*13+y*3+x*y)%4];
  c.fillRect(x*32+4,y*32+7,24,18);
  c.fillStyle='#a5a8a3';c.fillRect(x*32+15,y*32+7,2,18);
  c.fillStyle='#8d8b84';c.fillRect(x*32,y*32+30,32,2);
 }
 const map=new THREE.CanvasTexture(texture);map.colorSpace=THREE.SRGBColorSpace;
 repeat(new THREE.BoxGeometry(),new THREE.MeshStandardMaterial({map}),skyline);
 repeat(new THREE.IcosahedronGeometry(1,1),new THREE.MeshStandardMaterial({color:0x405b31}),trees);
 const sky=new THREE.Color(0xc9dded),interior=new THREE.Color(0x53616b);
 const pose=(s:number,x:number,h:number,yaw:number,pitch:number)=>{
  const p=at(s,x,h),a=at(s-1),b=at(s+1);
  const k=clampTunnel(Math.min(s,length-s)/125,0,1);
  (scene.background as THREE.Color).copy(sky).lerp(interior,k);
  scene.fog!.color.copy(scene.background as THREE.Color);
  camera.position.set(p.x,p.y,p.z);
  camera.rotation.set(Math.atan2(b.y-a.y,2)+pitch,Math.atan2(-p.rz,p.rx)+yaw,0,'YXZ');
 };
 const dispose=()=>{
  const resources=new Set<{dispose():void}>();
  scene.traverse(o=>{if(o instanceof THREE.Mesh){resources.add(o.geometry);resources.add(o.material);if(o instanceof THREE.InstancedMesh)resources.add(o)}});
  resources.forEach(v=>v.dispose());map.dispose();
 };
 return {pose,scene,camera,q,dispose};
}
