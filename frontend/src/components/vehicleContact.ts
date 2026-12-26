import * as THREE from 'three';

/** Soft ambient occlusion under the chassis. A single, colourless map
 * serves the entire fleet. Lighting's directional shadows remain separate. */
export function vehicleContactMap(){
  const n=64,pixels=new Uint8Array(n*n*4);
  const ramp=(a:number,b:number,x:number)=>{
    const u=Math.max(0,Math.min(1,(x-a)/(b-a)));
    return 1-u*u*(3-2*u);
  };
  for(let i=0;i<n*n;i++){
    const x=Math.abs(((i%n)+.5)*2/n-1);
    const y=Math.abs((Math.floor(i/n)+.5)*2/n-1);
    const corner=Math.hypot(Math.max(0,x-.37),Math.max(0,y-.56)*1.42);
    const chassis=ramp(.12,.60,corner)*ramp(.42,1,x)*ramp(.60,1,y);
    const tyre=ramp(.025,.195,Math.hypot(x-.48,(y-.54)*1.6));
    pixels[i*4]=pixels[i*4+1]=pixels[i*4+2]=255;
    pixels[i*4+3]=Math.round(255*Math.min(.88,.61*chassis+.35*tyre));
  }
  const tex=new THREE.DataTexture(pixels,n,n);
  tex.generateMipmaps=true;tex.magFilter=THREE.LinearFilter;
  tex.minFilter=THREE.LinearMipmapLinearFilter;tex.needsUpdate=true;
  return tex;
}
