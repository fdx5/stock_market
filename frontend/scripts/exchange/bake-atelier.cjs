// Run offline from frontend with sharp installed. All images are authored here.
const sharp = require('sharp');
const dir = 'public/3d/exchange-floor/atelier/';
function random(x,y) {
  let n=(Math.imul(x,124257221)+Math.imul(y,97543217))|0;
  n=Math.imul(n^(n>>>11),113654921);
  return ((n^(n>>>17))>>>0)/4294967296;
}
function noise(x,y,p) {
  x*=p; y*=p;
  const i=Math.floor(x),j=Math.floor(y),f=x-i,g=y-j;
  const a=f*f*(3-2*f),b=g*g*(3-2*g);
  const u=(i%p+p)%p,v=(j%p+p)%p,s=(u+1)%p,t=(v+1)%p;
  return (random(u,v)*(1-a)+random(s,v)*a)*(1-b)+(random(u,t)*(1-a)+random(s,t)*a)*b-.5;
}
const tau=Math.PI*2;
const ridge=(x,w)=>w*w/(w*w+(x-Math.round(x))**2);
function save(img,file,q=90) {
  return img.webp({quality:q,effort:5,smartSubsample:true}).toFile(dir+file+'.webp').then(x=>console.log(file,x.size));
}
function raster(w,h,svg) {
  return sharp(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="'+w+'" height="'+h+'">'+svg+'</svg>'));
}
function mineral() {
  const n=2048, ivory=new Uint8ClampedArray(n*n*3), jade=new Uint8ClampedArray(n*n*3);
  for(let y=0;y<n;y++)for(let x=0;x<n;x++){
    const a=x/n,b=y/n;
    let f=0,g=0;
    for(let i=0;i<10;i++){
      const t=noise(a,b,3<<i);
      f+=t*.54**i;
      if(i>3)g+=t;
    }
    const dust=(random(x,y)-.5)*14;
    const chisel=noise(a+.1,b+.3,7);
    const line=a-b+.27*f+.055*chisel+.048*Math.sin(tau*(a+b));
    const s=a+2*b-.29*f+.1*chisel;
    const marble=224+f*12+dust*.42+g*4-ridge(line,.105)*(23+chisel*27)
      -ridge(line,.011)*(60+g*20)-ridge(line*2+chisel*.23,.004)*50-ridge(s,.004)*34;
    const e=ridge(s,.018)*(105+35*chisel)+ridge(line,.006)*76+ridge(3*s+f*.46,.009)*40;
    const m=33+g*8+f*33+dust+ridge(s,.077)*19+chisel*20;
    let j=(y*n+x)*3;
    ivory[j]=marble+7;ivory[j+1]=marble+3;ivory[j+2]=marble-6;
    jade[j]=.43*m+e*1.19; jade[j+1]=m+24+e; jade[j+2]=m+20+e*.69;
  }
  const raw={width:n,height:n,channels:3};
  return Promise.all([save(sharp(Buffer.from(ivory.buffer),{raw}),'arabescato'),save(sharp(Buffer.from(jade.buffer),{raw}),'verde')]);
}
async function dial() {
  let s='<circle cx="512" cy="512" r="512" fill="#113337"/>';
  for(let k=0;k<144;k++){
    const major=k%12===0;
    s+='<g transform="rotate('+k*2.5+' 512 512)"><path fill="#e5bf82" d="M509 39h6v'+(major?53:k%3?15:28)+'h-6z"/></g>';
  }
  for(let i=0;i<24;i++){
    const top=i%3?157:77;
    s+='<g transform="rotate('+i*15+' 512 512)"><path fill="#327070" stroke="#dcb77b" stroke-width="3" d="M512 '+top+'L566 361 512 502 458 361Z"/><path fill="#e0bb83" d="M512 '+top+'L548 361 512 473Z"/><path fill="#f5e5bc" d="M512 '+top+'L476 361 512 473Z"/></g>';
  }
  for(const r of [507,488,475,407,391,171,142,124])s+='<circle cx="512" cy="512" fill="none" stroke="#e8cd98" stroke-width="'+(r%2?4:9)+'" r="'+r+'"/>';
  s+='<circle cx="512" cy="512" r="119" fill="#10242a"/><path stroke="#f1d4a4" stroke-width="19" fill="none" d="M466 439v146M557 449l-66 63 69 65"/>';
  await save(raster(1024,1024,s),'meridian',95);
}
async function textile(){
  let s='<rect width="1024" height="1024" fill="#16444b"/>';
  for(let i=0;i<10;i++)for(let j=-1;j<5;j++){
    const x=j*256+i%2*128,y=i*128;
    for(let r=128;r>=8;r-=12) s+='<path fill="'+(i%2?'#18525b':'#103c47')+'" stroke="'+(r===128||r===104?'#edc185':'#487371')+'" stroke-width="'+(r===128?6:3)+'" d="M'+(x-r)+' '+y+'a'+r+' '+r+' 0 0 1 '+(r*2)+' 0"/>';
  }
  await save(raster(1024,1024,s),'brocade');
}
async function bridge(){
  // Alpha plate on its own finite cylinder. The warm red channel also masks
  // the pier beacons, suspended lanterns and sodium deck lights at night.
  let s='<defs><linearGradient id="steel"><stop stop-color="#475a73"/><stop offset=".5" stop-color="#d6e1e9"/><stop offset="1" stop-color="#71859d"/></linearGradient></defs>';
  const line=(x,y,a,b,w,c)=>'<path stroke="'+c+'" stroke-width="'+w+'" d="M'+x+' '+y+'L'+a+' '+b+'"/>';
  const dot=(x,y,r)=>'<circle cx="'+x+'" cy="'+y+'" r="'+r+'" fill="#ff9c34"/>';
  for(const x of [200,600,1024,3072,3496,3896]){
    s+='<path fill="url(#steel)" d="M'+(x-35)+' 1010v-90l-35-53h140l-35 53v90z"/>';
    s+='<rect x="'+(x-69)+'" y="992" width="138" height="30" fill="#4c5868"/>';
  }
  for(const x of [1024,3072]){
    for(let i=0;i<17;i++)for(const side of [-1,1]){
      const y=186+i*19,end=x+side*(960-i*49);
      s+=line(x,y,end,852,3.6,'#becbd8')+line(x+21,y+11,end+23,852,2.4,'#8e9da8')+dot(end,848,4);
    }
    s+='<path fill="url(#steel)" d="M'+(x-52)+' 865l38-724h39l30 724Z"/>';
    s+=line(x-12,161,x-36,847,5,'#fff1d7')+line(x,144,x,108,4,'#9298ac')+dot(x,106,7);
  }
  s+='<rect y="853" width="4096" height="42" fill="#364256"/><rect y="857" width="4096" height="13" fill="#98a6af"/>';
  for(let x=0;x<4096;x+=32) s+=line(x,871,x+16,893,3,'#b0bcc7')+line(x+16,893,x+32,871,3,'#adbfc4');
  for(let x=4;x<4096;x+=64){
    s+=line(x,852,x,826,3,'#586b84')+line(x,826,x+10,826,3,'#586b84')+dot(x+9,827,4);
    if(random(x,3)>.35)s+=line(x+14,847,x+32,847,8,'#ff954e');
  }
  await save(raster(4096,1024,s),'harbour',95);
}
Promise.all([mineral(),dial(),textile(),bridge()]).catch(e=>{console.error(e);process.exitCode=1;});
