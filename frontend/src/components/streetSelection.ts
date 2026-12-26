/** An input-order cap filled the first few streets and left entire
 * districts empty. Allocate small groups per block so roads read as rows
 * while entrances from any direction receive the same coverage. */
export function streetSelection<T>(items:T[],limit:number,locate:(item:T)=>[number,number,number],batch:number){
  if(items.length<=limit)return items;
  const cells=new Map<string,{distance:number;entries:{item:T;width:number;order:number}[]}>();
  for(let order=0;order<items.length;order++){
    const item=items[order],[x,y,width]=locate(item);
    const i=Math.floor(x/136),j=Math.floor(y/136),key=i+','+j;
    let cell=cells.get(key);
    if(!cell){
      cell={distance:Math.max(Math.abs(i+.5),Math.abs(j+.5)),entries:[]};
      cells.set(key,cell);
    }
    cell.entries.push({item,width,order});
  }
  const sorted=[...cells.values()].sort((a,b)=>a.distance-b.distance);
  for(const cell of sorted)cell.entries.sort((a,b)=>b.width-a.width||a.order-b.order);
  const out:T[]=[];
  // The departure surface extends to 680 m. Surplus samples continue
  // across the handoff after all in-view streets have been populated.
  for(const region of [sorted.filter(c=>c.distance<5),sorted.filter(c=>c.distance>=5)]){
    let more=true;
    for(let at=0;more;at+=batch){
      more=false;
      for(const {entries} of region){
        for(let i=at;i<Math.min(entries.length,at+batch);i++){
          out.push(entries[i].item);
          if(out.length===limit)return out;
        }
        if(entries.length>at+batch)more=true;
      }
    }
  }
  return out;
}
