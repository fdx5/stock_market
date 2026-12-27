"""Compare the old copy and promoted texture byte-for-byte on a local Vite server."""
import argparse
from playwright.sync_api import sync_playwright

parser = argparse.ArgumentParser()
parser.add_argument('--base', default='http://127.0.0.1:39410')
args = parser.parse_args()

CHECK = r'''async () => {
  const {GPU} = await import('/src/vendor/tidewater/engine/gpu/GPU.js');
  const {Texture} = await import('/src/vendor/tidewater/engine/gpu/Texture.js');
  const {ComplexRenderer} = await import('/src/components/tidewater/ComplexRenderer.js');
  await GPU.init({headless:true});
  GPU.device.pushErrorScope('validation');
  const w=1024, h=768;
  const read = async tex => {
    const levels=[];
    let size=0;
    for(let i=0; i<tex.mipLevelCount; ++i){
      const width=Math.max(1,w>>i),height=Math.max(1,h>>i);
      const bytesPerRow=Math.ceil(width*4/256)*256;
      levels.push({width,height,bytesPerRow,offset:size});
      size+=bytesPerRow*height;
    }
    const buffer=GPU.device.createBuffer({size,usage:GPUBufferUsage.COPY_DST|GPUBufferUsage.MAP_READ});
    levels.forEach(({width,height,bytesPerRow,offset},mipLevel)=>{
      GPU.getEncoder().copyTextureToBuffer({texture:tex.getGPU(),mipLevel},{buffer,bytesPerRow,offset},[width,height]);
    });
    GPU.submit();
    await buffer.mapAsync(GPUMapMode.READ);
    const bytes=new Uint8Array(buffer.getMappedRange()).slice();
    buffer.unmap();buffer.destroy();
    return bytes;
  };
  let cases=0, levels=0;
  for(const colorSpace of ['srgb',''])for(const flipY of [false,true])for(const alpha of [false,true]){
    const canvas=new OffscreenCanvas(w,h),ctx=canvas.getContext('2d'),data=ctx.createImageData(w,h);
    for(let i=0;i<w*h*4;i++)data.data[i]=!alpha && i%4===3?255:(i*13+(i>>10))%256;
    ctx.putImageData(data,0,0);
    const image=canvas.transferToImageBitmap();
    const r=Object.assign(Object.create(ComplexRenderer.prototype),{shown:true,frameNo:0,textures:new Map()});
    const source={image,colorSpace,flipY,version:1,userData:{releaseAfterUpload:true}};
    const old={...source,userData:{}};
    const format=colorSpace?'rgba8unorm-srgb':'rgba8unorm';
    const reference=new Texture({width:w,height:h,format,mips:true,usage:['sample','render','copySrc','copyDst']});
    const stage = t => {
      for(let i=0;i<10;i++) {
        r.frameNo++;
        const ready=r.staged(t);
        if(ready)return ready;
      }
      throw Error('staging timed out');
    };
    r.fromStaged(old,stage(old),reference);
    const initial=stage(source), gpu=initial.getGPU();
    const result=r.texture(source);
    if(result!==initial || result.getGPU()!==gpu || result.format!==format || r.stagings.has(source)
      || !source.userData.released || r.texture(source)!==result) throw Error('invalid texture ownership');
    result.view();
    const expected=await read(reference),actual=await read(result);
    if(actual.length!==expected.length || actual.some((v,i)=>v!==expected[i]))throw Error('pixel difference '+JSON.stringify({colorSpace,flipY,alpha}));
    levels+=result.mipLevelCount;
    cases++;
    result.destroy();reference.destroy();
  }
  const error=await GPU.device.popErrorScope();
  if(error)throw Error(error.message);
  return {cases,levels};
}'''

with sync_playwright() as api:
    browser = api.chromium.launch(channel='chrome', headless=True, args=['--enable-gpu', '--mute-audio'])
    page = browser.new_page()
    page.route('**/texture-check.html', lambda route: route.fulfill(content_type='text/html', body='<html></html>'))
    page.goto(args.base + '/texture-check.html')
    print(page.evaluate(CHECK))
    browser.close()
