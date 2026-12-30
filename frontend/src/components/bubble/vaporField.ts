// Shared, tileable 3D turbulence. Each voxel stores two independent density fields.
// Precompute the octaves once, so marching a ray only needs hardware filtering.
export function vaporField(side: 64 | 128) {
  const voxels = side ** 3;
  const bytes = new Uint8Array(voxels * 2);
  let seed = 5139;
  for (let channel=0; channel<2; channel++) {
    seed=5139+channel*173137;
    const volume = new Float32Array(voxels);
    for (let n=4; n<=side; n*=2) {
      const lattice = new Float32Array(n**3);
      for(let i=0;i<lattice.length;i++) {
        seed = (Math.imul(1664525,seed)+1013904223) >>> 0;
        lattice[i] = (seed/4294967296-.5)*220*(4/n)**.84;
      }
      const sample = (x:number,y:number,z:number) => lattice[(x%n)+n*((y%n)+n*(z%n))];
      const smooth = (f:number) => f*f*(3-2*f);
      for(let z=0,k=0; z<side; z++) for(let y=0;y<side;y++) {
        const b=y*n/side,c=z*n/side,j=Math.floor(b),l=Math.floor(c);
        const v=smooth(b-j),w=smooth(c-l);
        const slice = (i:number) => (sample(i,j,l)*(1-v)+sample(i,j+1,l)*v)*(1-w)
                                 + (sample(i,j,l+1)*(1-v)+sample(i,j+1,l+1)*v)*w;
        let lo=slice(0),hi=slice(1);
        for(let x=0;x<side;x++,k++) {
          const a=x*n/side,i=Math.floor(a);
          if(x && a===i){lo=hi; hi=slice(i+1);}
          volume[k]+=lo+(hi-lo)*smooth(a-i);
        }
      }
    }
    for(let i=0;i<voxels;i++) bytes[2*i+channel]=Math.max(0,Math.min(255,128+volume[i]));
  }
  return bytes;
}
