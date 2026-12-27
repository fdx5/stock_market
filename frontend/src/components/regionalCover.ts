import {aerialTileUrl} from './aerial';

/** Coarse spectral evidence for the regional DEM only. Preserve no imagery:
 * use vegetation, blue-water and mineral brightness as three independent
 * weights. Neither buildings nor the collision surface are inferred from it. */
export function coverWeights(r:number,g:number,b:number):[number,number,number] {
  const clamp=(x:number)=>Math.max(0,Math.min(1,x));
  const green=clamp((g-r*.59-b*.41-1)/18);
  const blue=clamp((Math.min(g,b)-r-4)/19)*clamp((132-g)/54);
  return [green*(1-blue),blue,clamp((r+g+b-115)/370)];
}

export type RegionalCover=(x:number,y:number)=>[number,number,number]|null;

export async function regionalCover(key:string,lat:number,lon:number,radius:number,signal:AbortSignal):Promise<RegionalCover|null>{
  const zoom=11, scale=256*2**zoom;
  const kx=111320*Math.cos(lat*Math.PI/180);
  const u=(x:number)=>((lon+x/kx+180)/360)*scale;
  const v=(y:number)=>(1-Math.asinh(Math.tan((lat+y/110540)*Math.PI/180))/Math.PI)*.5*scale;
  const left=Math.floor(u(-radius)/256),top=Math.floor(v(radius)/256);
  const cols=Math.floor(u(radius)/256)-left+1,rows=Math.floor(v(-radius)/256)-top+1;
  if(!key||cols*rows>9||typeof OffscreenCanvas==='undefined')return null;
  const coverage=new Map<number,Uint8Array>();
  let next=0;
  async function sample(){
    while(next<cols*rows&&!signal.aborted){
      const i=next++;
      try{
        const response=await fetch(aerialTileUrl(key,zoom,top+Math.floor(i/cols),left+i%cols),{signal,mode:'cors'});
        if(!response.ok||!response.headers.get('content-type')?.startsWith('image/'))continue;
        const image=await createImageBitmap(await response.blob());
        const ctx=new OffscreenCanvas(256,256).getContext('2d',{willReadFrequently:true});
        try{
          if(!ctx||image.width!==256||image.height!==256)continue;
          ctx.drawImage(image,0,0);
        }finally{image.close();}
        const pixels=ctx.getImageData(0,0,256,256).data;
        const weights=new Uint8Array(256*256*3);
        for(let k=0;k<pixels.length;k+=4){
          const [a,b,c]=coverWeights(pixels[k],pixels[k+1],pixels[k+2]);
          const j=k/4*3;
          weights[j]=a*255;weights[j+1]=b*255;weights[j+2]=c*255;
        }
        coverage.set(i,weights);
      }catch{ /* Regions without spectral coverage keep the relief shading. */ }
    }
  }
  await Promise.all([sample(),sample()]);
  if(!coverage.size)return null;
  let previousY=NaN,row=0;
  return (x,y)=>{
    if(y!==previousY){row=Math.floor(v(y))-top*256;previousY=y;}
    const col=Math.floor(u(x))-left*256;
    const tile=coverage.get((row>>8)*cols+(col>>8));
    if(!tile)return null;
    const j=((row&255)*256+(col&255))*3;
    return [tile[j]/255,tile[j+1]/255,tile[j+2]/255];
  };
}
