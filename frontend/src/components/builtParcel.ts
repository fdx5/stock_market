/** The cadastre records land use, not the paving material. Match building
 * sites between the two map projections by their metric size, never by
 * tile order. Large complexes retain planting space inside their perimeter.
 * Self-contained because the far worker runs from a Blob. */
export function builtParcel(ring:readonly (readonly number[])[],tones:readonly string[]){
  let twice=0,longest=0;
  for(let i=0,j=ring.length-1;i<ring.length;j=i++){
    const a=ring[j],b=ring[i];
    twice+=a[0]*b[1]-a[1]*b[0];
    longest=Math.max(longest,(a[0]-b[0])**2+(a[1]-b[1])**2);
  }
  const area=Math.abs(twice)*.5;
  const tone=(Math.round(Math.sqrt(area)*.7)+Math.round(Math.sqrt(longest)*.5))%tones.length;
  return {paving:tones[tone],court:area>=3600};
}
