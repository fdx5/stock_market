// Offline material bake. Run from frontend with sharp installed in your build tools.
// All fields are tileable. Keep micro-relief and gloss registered to the mineral veins.
const sharp = require('sharp');
const output = 'public/3d/wave-zone/finishes/';
const tau = 2*Math.PI;
const clamp = x => Math.min(1, Math.max(0, x));
function hash(x,y) {
  let h = Math.imul(x,374761393) + Math.imul(y,668265263);
  h = Math.imul(h^(h>>>13),1274126177);
  return ((h^(h>>>16))>>>0)/4294967296;
}
function noise(u,v,n) {
  const x=u*n, y=v*n, ix=Math.floor(x), iy=Math.floor(y);
  const dx=x-ix, dy=y-iy, t=dx*dx*(3-2*dx), s=dy*dy*(3-2*dy);
  const a=(ix%n+n)%n, b=(iy%n+n)%n, c=(a+1)%n, d=(b+1)%n;
  return (hash(a,b)*(1-t)+hash(c,b)*t)*(1-s)+(hash(a,d)*(1-t)+hash(c,d)*t)*s-.5;
}
function tile(width) {
  const data = new Uint8ClampedArray(width*width*3);
  return {
    set(x,y,r,g=r,b=r) {
      const i=(y*width+x)*3;
      data[i]=r; data[i+1]=g; data[i+2]=b;
    },
    save(name,size,quality) {
      return sharp(Buffer.from(data.buffer),{raw:{width,height:width,channels:3}})
        .resize(size).webp({quality,effort:5}).toFile(output+name+'.webp')
        .then(info=>console.log(name,info.size));
    },
  };
}
const edge = (p,w) => 1/(1+Math.pow((p-Math.round(p))/w,2));
async function stone() {
  const size=2048, color=tile(size), relief=tile(size);
  for (let y=0;y<size;y++) for (let x=0;x<size;x++) {
    const u=x/size,v=y/size;
    let f=0, grit=0;
    for (let i=0;i<9;i++) {
      const n=noise(u+.031,v+.201,4<<i);
      f+=n*Math.pow(.528,i);
      if (i>3) grit+=n;
    }
    const grain=hash(x,y)-.5;
    const s=u+.137*f, t=v+.098*noise(u,v,7)+.043*f;
    const flow=2*s+t+.058*Math.sin(tau*(u-v))+.086*f;
    const pocket=noise(s,t,5), ice=noise(t,s,12);
    const vein=edge(flow,.005+.013*clamp(pocket+.37));
    const halo=edge(flow,.046)*(21+ice*38);
    const seam=edge(2*flow+.28*pocket,.0045);
    const cross=edge(2*t-s+f*.18,.003)*clamp(.43-ice*1.7);
    const calcite=vein*(115+72*ice+22*grit)+seam*48+cross*103;
    const gold=clamp(.2+2.1*pocket)*calcite;
    const slate=56+31*f+14*ice+grit*8+grain*16+halo;
    color.set(x,y,slate+calcite*1.08+gold*.35,slate+4+calcite,slate+9+calcite*.93-gold*.4);
    relief.set(x,y,101+grit*8+grain*16+f*22+calcite*.29+halo*.34);
  }
  await Promise.all([color.save('nocturne',2048,89),relief.save('nocturne-grain',1024,89)]);
}
async function fabric() {
  const size=1024, yarn=tile(size), height=tile(size), weave=tile(size);
  for (let y=0;y<size;y++) for (let x=0;x<size;x++) {
    const u=x/size,v=y/size;
    const slub=noise(u,v,64)+.61*noise(u,v,128), fiber=hash(x,y)-.5;
    const a=u*96+.18*noise(u,v,44)+.053*fiber, b=v*96+.21*noise(v,u,44);
    const i=Math.floor(a),j=Math.floor(b), warp=((i+j)&1)===0;
    const sx=Math.abs(Math.sin(a*Math.PI)),sy=Math.abs(Math.sin(b*Math.PI));
    const thread=warp ? sx*(.7+.3*sy) : sy*(.7+.3*sx);
    const tint=warp ? hash(i,62) : hash(61,j);
    const loop=Math.sin((warp?a:b)*tau*3+slub*6);
    const tuft=thread*41+slub*29+loop*6+fiber*30;
    const shade=178+tuft+19*(tint-.5)+12*noise(u,v,8);
    yarn.set(x,y,shade+9,shade+3,shade-7);
    height.set(x,y,68+tuft*2.6);
    // Hand-drawn wave repeat with broken satin lines over a twill ground.
    const phase=6*v+1.12*Math.sin(tau*u)+.32*Math.cos(tau*(2*u+v));
    const wave=phase-Math.floor(phase);
    const herring=Math.abs((a/8)%2-1);
    const stitch=Math.sin((b+herring*8)*Math.PI);
    const lum=.87+tuft*.004+stitch*.076;
    const rgb=wave<.046 ? [225,193,139] : wave<.096 ? [191,163,108] :
      wave<.18 ? [18,44,51] : wave<.21 ? [155,186,170] : wave<.56 ? [49,92,94] : [31,63,71];
    weave.set(x,y,rgb[0]*lum,rgb[1]*lum,rgb[2]*lum);
  }
  await Promise.all([yarn.save('oat-boucle',1024,84),height.save('boucle-pile',1024,82),weave.save('tidal-jacquard',1024,88)]);
}
Promise.all([stone(),fabric()]).catch(e=>{ console.error(e); process.exitCode=1; });
