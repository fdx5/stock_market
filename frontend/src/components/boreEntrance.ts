import * as THREE from 'three';
import type {TunnelRoute,UndergroundRoad} from './tunnelRoute';

export type Placement=(x:number,h:number,s:number,yaw?:number,sx?:number,sy?:number,sz?:number)=>THREE.Matrix4;
export type Instances=(g:THREE.BufferGeometry,m:THREE.Material,list:THREE.Matrix4[])=>void;

function decal(w:number,h:number,draw:(ctx:CanvasRenderingContext2D)=>void){
 const el=document.createElement('canvas');el.width=w;el.height=h;
 draw(el.getContext('2d')!);
 const t=new THREE.CanvasTexture(el);t.colorSpace=THREE.SRGBColorSpace;t.anisotropy=4;
 return t;
}

export function portalFinish(q:TunnelRoute,r:UndergroundRoad,place:Placement,repeat:Instances){
 const {half,height,length,crown}=q,top=height+1.16;
 const batch=()=>[] as THREE.Matrix4[];
 const heads=batch(),caps=batch(),posts=batch(),fascia=batch(),signs=batch(),warnings=batch(),rails=batch();
 const labels=[batch(),batch()];
 const shape=new THREE.Shape();
 const n=r.box?1:24;
 shape.moveTo(-half,top);
 for(let j=0;j<=n;j++){
  const x=-half*Math.cos(Math.PI*j/n);
  shape.lineTo(x,crown(x));
 }
 shape.lineTo(half,top);
 shape.closePath();
 const boardWidth=Math.min(half*1.78,Math.max(2.55,r.name.length*.54+.68));
 for(const s of [0,length]){
  const out=s===0?-1:1,yaw=s===0?0:Math.PI;
  // The local +Z face extends out of the bore. Its inner edge meets the
  // lining exactly at station zero, including at curved approaches.
  const local=(x:number,h:number,z:number,w=1,y=1,d=1)=>
   place(x,h,s,yaw,w,y,d).multiply(new THREE.Matrix4().makeTranslation(0,0,z/d));
  heads.push(local(0,0,0));
  caps.push(local(0,top+.083,.32,half*2+2.05,.17,1.06));
  fascia.push(local(0,top-.105,.835,half*2+1.85,.085,.09));
  fascia.push(local(0,top-.62,.86,boardWidth+.085,.79,.13));
  signs.push(local(0,top-.62,.935,boardWidth,.725));
  for(const side of [-1,1]){
   posts.push(local(side*(half+.413),top*.5,.45,.95,top,.93));
   const x=side*(half-.064);
   warnings.push(place(x,2.37,s+out*.48,-side*Math.PI/2,.79,3.98));
   rails.push(local(side*(half-.063),2.36,.92,.065,4.16,.052));
  }
  for(let k=0;k<=2;k++)rails.push(local(0,top+.44+k*.31,.21,2*half+1.64,.055,.06));
  const count=Math.ceil((2*half+1.64)/1.86);
  for(let j=0;j<=count;j++)rails.push(local((half+.82)*(2*j/count-1),top+.625,.21,.074,.955,.08));
 }
 const header=new THREE.ExtrudeGeometry(shape,{depth:.798,bevelEnabled:false});
 const stone=decal(512,256,c=>{
  c.fillStyle='#b7b5ae';c.fillRect(0,0,512,256);
  let seed=1789;
  const random=()=>((seed=Math.imul(seed,1664525)+1013904223>>>0)/4294967296);
  for(let i=0;i<24500;i++){
   c.fillStyle=random()>.5?'#fff2':'#291f1621';c.fillRect(random()*512,random()*256,1.65,1.65);
  }
  for(let i=0;i<240;i++){
   const a=random()*512,b=random()*164;
   const g=c.createLinearGradient(0,0,0,b);g.addColorStop(0,'#20180c13');g.addColorStop(1,'#49371d00');
   c.fillStyle=g;c.fillRect(a,0,1+random()*11,b);
  }
  c.strokeStyle='#4b463c';c.strokeRect(.5,.5,511,255);
  for(const x of [46,256,466])for(const y of [42,214]){
   c.beginPath();c.arc(x,y,3.2,0,2*Math.PI);c.fillStyle='#605a50';c.fill();
  }
 });
 stone.wrapS=stone.wrapT=THREE.RepeatWrapping;stone.repeat.set(.41,.82);
 const uv=header.getAttribute('uv');
 for(let i=0;i<uv.count;i++)uv.setY(i,uv.getY(i)-top);
 repeat(header,new THREE.MeshStandardMaterial({map:stone,roughness:.94}),heads);
 const blocks=(color:number,items:THREE.Matrix4[])=>repeat(new THREE.BoxGeometry(),new THREE.MeshStandardMaterial({color}),items);
 blocks(0xa9a69f,posts);blocks(0xd5d3cb,caps);blocks(0x263539,fascia);blocks(0x77868a,rails);
 const panel=(map:THREE.Texture,list:THREE.Matrix4[])=>{if(list.length)repeat(new THREE.PlaneGeometry(),new THREE.MeshBasicMaterial({map}),list);else map.dispose()};
 panel(decal(1024,192,c=>{
  const g=c.createLinearGradient(0,0,0,192);g.addColorStop(0,'#395563');g.addColorStop(.27,'#223b48');g.addColorStop(1,'#13242e');
  c.fillStyle=g;c.fillRect(0,0,1024,192);
  c.lineWidth=4;c.strokeStyle='#aab8bf';c.strokeRect(5,5,1014,182);
  c.textAlign='center';c.textBaseline='middle';c.font='bold 126px "Malgun Gothic",sans-serif';
  c.shadowColor='#010407';c.shadowBlur=4;c.shadowOffsetY=6;c.fillStyle='#f4f6f0';c.fillText(r.name,512,97,925);
 }),signs);
 panel(decal(128,640,c=>{
  c.fillStyle='#202427';c.fillRect(0,0,128,640);c.fillStyle='#f6b329';
  for(let y=-128;y<724;y+=112){c.beginPath();c.moveTo(0,y);c.lineTo(128,y+72);c.lineTo(128,y+127);c.lineTo(0,y+55);c.fill()}
  c.lineWidth=5;c.strokeStyle='#4b5356';c.strokeRect(0,0,128,640);
 }),warnings);
 for(let s=9;s<length-2;s+=48)for(const d of [-1,1])for(let i=0;i<2;i++)
  labels[i].push(place(d*(half-.214),1.71,s+(i-.5)*.70,-d*Math.PI/2,.438,.123));
 labels.forEach((list,i)=>panel(decal(256,72,c=>{
  c.fillStyle='#eee9dd';c.fillRect(0,0,256,72);c.fillStyle='#921713';c.font='bold 56px "Malgun Gothic",sans-serif';
  c.textAlign='center';c.textBaseline='middle';c.fillText(i?'소화기':'소화전',128,37);
 }),list));

}