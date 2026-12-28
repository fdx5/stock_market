import * as THREE from 'three';
import type {TunnelRoute} from './tunnelRoute';
import type {Instances,Placement} from './boreEntrance';

// Crossed cutouts with seeded branching, leaf groups and a sunlit crown.
// Reuse each atlas entry along both approaches, with varied spacing and yaw.
function canopy(random:()=>number,tone:number){
 const el=document.createElement('canvas');el.width=el.height=512;
 const c=el.getContext('2d')!;
 c.lineCap='round';
 c.translate(256,512);c.scale(.78,.90);c.translate(-256,-512);
 const groups:number[][]=[];
 function branch(x:number,y:number,a:number,len:number,level:number){
  const u=256+Math.tanh((x-256+Math.sin(a)*len)/330)*285,v=Math.max(48,y-Math.cos(a)*len);
  c.strokeStyle=level>3?'#524c41':'#342f24';c.lineWidth=.8+level**2*.47;
  c.beginPath();c.moveTo(x,y);c.lineTo(u,v);c.stroke();
  if(level<=1)groups.push([u,v]);
  if(level===0)return;
  for(const d of [-1,1])branch(u,v,a*.65+d*(.29+random()*.68),len*(.63+.18*random()),level-1);
 }
 for(let i=0;i<4;i++)branch(256,512,(i-1.5)*.083,116+random()*16,6);
 groups.sort((a,b)=>b[1]-a[1]);
 for(const [x,y] of groups){
  const l=11+random()*9+Math.max(0,300-y)*.055;
  for(let j=0;j<58;j++){
   const a=random()*Math.PI*2,d=random()*36;
   const u=x+Math.cos(a)*d,v=y+Math.sin(a)*d*.82;
   c.fillStyle='hsl('+(tone+random()*19)+',32%,'+(l+random()*14-(v-y)*.31)+'%)';
   c.beginPath();c.ellipse(u,v,2+random()*6,1.4+random()*4,a,0,Math.PI*2);c.fill();
  }
 }
 const map=new THREE.CanvasTexture(el);map.colorSpace=THREE.SRGBColorSpace;
 return new THREE.MeshBasicMaterial({map,side:THREE.DoubleSide,alphaTest:.44,alphaToCoverage:true});
}

function apartment(random:()=>number,tint:string){
 const el=document.createElement('canvas');el.width=512;el.height=1024;
 const c=el.getContext('2d')!;
 c.fillStyle=tint;c.fillRect(0,0,512,1024);
 for(let y=0;y<15;y++){
  const v=28+66*y;
  c.fillStyle='#20252a42';c.fillRect(0,v-10,512,4);
  for(let i=0;i<5;i++){
   const u=14+i*99;
   c.fillStyle='#343f45';c.fillRect(u,v,85,47);
   const glass=c.createLinearGradient(0,v,0,v+48);
   glass.addColorStop(0,'#334553');glass.addColorStop(.28,'#7896a9');glass.addColorStop(1,'#40566a');
   c.fillStyle=glass;c.fillRect(u+2,v+3,81,42);
   for(let j=0;j<3;j++){
    const x=u+2+j*27;
    c.fillStyle=random()>.46?'#e6e5d977':'#20303955';c.fillRect(x,v+3,26,40*random());
    c.fillStyle='#cfd2cd';c.fillRect(x,v+2,2,43);
   }
   c.fillStyle='#ebe7df';c.fillRect(u-2,v+46,89,3);c.fillRect(u+2,v+31,81,2);
   c.fillStyle='#191d2455';c.fillRect(u-2,v+49,89,6);
  }
 }
 c.fillStyle='#605d5944';
 for(const x of [3,200,399,505])c.fillRect(x,0,6,1024);
 const map=new THREE.CanvasTexture(el);map.colorSpace=THREE.SRGBColorSpace;map.anisotropy=4;
 return new THREE.MeshStandardMaterial({map,roughness:.57,emissive:0x18212b});
}

export function boreApproach(q:TunnelRoute,place:Placement,repeat:Instances){
 const {length,half,ramp,depth}=q;
 let seed=2811;
 const rnd=()=>((seed=Math.imul(seed,1664525)+1013904223>>>0)/4294967296);
 const batch=()=>[] as THREE.Matrix4[];
 const leaves=[batch(),batch(),batch()],blocks=[batch(),batch()],attics=batch(),poles=batch(),feet=batch(),arms=batch(),hoods=batch(),glass=batch();
 for(const out of [-1,1])for(const d of [-1,1]){
  const station=(t:number)=>(out<0?0:length)+out*t;
  for(let t=14+rnd()*15;t<ramp+225;t+=24+rnd()*18){
   const s=station(t),x=d*(half+19+rnd()*21),h=24+rnd()*33,y=depth(s)*4;
   const w=13+rnd()*9;
   blocks[Number(rnd()>.49)].push(place(x,h/2+y,s,0,w,h,13+rnd()*8));
   attics.push(place(x+d*2,h+y+1.33,s,0,w*.4,2.72,7));
   attics.push(place(x,h+y-.24,s,0,w+.26,.52,14));
  }
  for(let t=3+rnd()*4;t<ramp+177;t+=4+rnd()*4){
   const s=station(t),x=d*(half+4.9+rnd()*3.2),h=5.4+rnd()*5.6,y=depth(s)*4;
   const row=leaves[Math.floor(rnd()*3)],a=rnd()*1.57,w=Math.min(h*1.14,2*(Math.abs(x)-half-.7));
   for(const angle of [a,a+Math.PI*.5])row.push(place(x,h*.5+y-.15,s,angle,w,h,1));
  }
  for(let t=11+(d>0?16:0);t<ramp+185;t+=33){
   const s=station(t),x=d*(half+.38),y=depth(s)*4;
   poles.push(place(x,y+4.04,s,0,1,8.08,1));
   feet.push(place(x,y+.72,s,0,.32,1.44,.32));
   arms.push(place(x,y+8,s,d>0?Math.PI:0));
   hoods.push(place(x-d*2.39,y+8.98,s,0,1.18,.157,.45));
   glass.push(place(x-d*2.39,y+8.884,s,0,1,.046,.366));
  }
 }
 leaves.forEach((row,i)=>repeat(new THREE.PlaneGeometry(),canopy(rnd,69+i*11),row));
 blocks.forEach((row,i)=>{if(row.length)repeat(new THREE.BoxGeometry(),apartment(rnd,i?'#c3c8c9':'#d7cdbf'),row)});
 repeat(new THREE.BoxGeometry(),new THREE.MeshStandardMaterial({color:0xadaea9}),attics);
 const steel=new THREE.MeshStandardMaterial({color:0x8998a1,roughness:.42,metalness:.33});
 repeat(new THREE.CylinderGeometry(.061,.117,1,12),steel,poles);
 const path=new THREE.CatmullRomCurve3([[0,0],[.07,.45],[.55,.79],[1.3,.93],[2,.98]].map(([x,y])=>new THREE.Vector3(x,y,0)));
 repeat(new THREE.TubeGeometry(path,12,.053,8),steel,arms);
 repeat(new THREE.BoxGeometry(),steel,feet.concat(hoods));
 repeat(new THREE.BoxGeometry(),new THREE.MeshBasicMaterial({color:0xf2f2de}),glass);
}

export function approachSky(){
 const material=new THREE.ShaderMaterial({
  side:THREE.BackSide,depthWrite:false,
  vertexShader:`
   varying vec3 ray;
   void main(){
    ray=position;
    gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);
   }`,
  fragmentShader:`
   varying vec3 ray;
   float hash(vec2 p){vec3 v=fract(p.xyx*vec3(.1031,.11369,.13787));v+=dot(v,v.yzx+19.19);return fract((v.x+v.y)*v.z);}
   float n(vec2 p){
    vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);
    return mix(mix(hash(i),hash(i+vec2(1,0)),f.x),mix(hash(i+vec2(0,1)),hash(i+1.),f.x),f.y);
   }
   void main(){
    vec3 dir=normalize(ray);
    float h=max(.0,dir.y);
    vec3 base=mix(vec3(.79,.845,.876),vec3(.10,.32,.60),1.-exp(-h*3.6));
    vec2 p=dir.xz/(h+.045)*vec2(1.7,3.);
    float vapor=n(p)*.54+n(p*2.31)*.25+n(p*4.73)*.14+n(p*11.)*.07;
    float sun=max(0.,dot(dir,normalize(vec3(-12.,21.,9.))));
    vec3 sky=mix(base,vec3(.974,.965,.935),.77*smoothstep(.48,.79,vapor)*smoothstep(0.,.23,h));
    gl_FragColor=vec4(sky+vec3(1.,.91,.73)*(.43*pow(sun,12.)+.62*pow(sun,480.)),1.);
    #include <colorspace_fragment>
   }`
 });
 const dome=new THREE.Mesh(new THREE.SphereGeometry(430,32,20),material);
 dome.renderOrder=100;
 return dome;
}