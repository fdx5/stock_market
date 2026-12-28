/** Self-contained for the classic workers. Empty geography is a valid
 * response, not a synonym for a failed script or an interrupted page.
 * Retry the same page once; the tile scheduler owns backoff and cancellation.
 * Never include the request URL in a diagnostic (it carries a provider key).
 */
export function sceneFeaturePage(url:string, callback:'ringCb'|'farCb'|'riverCb'):any[]|null {
  for(let attempt=0;attempt<2;attempt++){
    let response:any=null;
    (self as any)[callback]=(b:any)=>{response=b?.response;};
    try { importScripts(url); } catch { continue; }
    if(response?.status==='NOT_FOUND')return [];
    const features=response?.result?.featureCollection?.features;
    if(response?.status==='OK'&&Array.isArray(features))return features;
  }
  return null;
}
