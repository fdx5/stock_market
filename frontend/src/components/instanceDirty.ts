import type * as THREE from 'three';
import {hybridSceneEnabled} from './hybridScene';
const previous=new WeakMap<THREE.BufferAttribute,{array:Float32Array;bits:Uint32Array;old:Uint32Array}>();
/** Identical Float32 packing to InstancedMesh.setMatrixAt, using one native
 * bulk copy for the hot vehicle/wheel/sleeper paths. Uploads stay explicit. */
export function setInstanceMatrix(mesh:THREE.InstancedMesh,index:number,matrix:THREE.Matrix4){
 mesh.instanceMatrix.array.set(matrix.elements,index*16);
}
/** Compare the final packed pose, including hide/show writes that cancel out.
 * Active prefix only; newly exposed slots are compared too. First upload stays full. */
export function flushInstanceAttribute(a:THREE.BufferAttribute,count=a.count,hybrid=hybridSceneEnabled()){
 if(!hybrid||!(a.array instanceof Float32Array)){a.needsUpdate=true;return;}
 const data=a.array,n=Math.min(data.length,Math.max(0,count)*a.itemSize);
 const state=previous.get(a);
 // Reinterpret the bytes of each float. Exact packed comparisons include
 // signed zero and avoid boxing floats on mostly stationary crowds.
 if(!state||state.array!==data){
   const bits=new Uint32Array(data.buffer,data.byteOffset,data.length);
   previous.set(a,{array:data,bits,old:bits.slice()});a.clearUpdateRanges();a.needsUpdate=true;return;
 }
 const {bits,old}=state;
 // A single upload spans every changed slot. Find just its ends.
 // The independently moving middle never needs a second comparison.
 let lo=0,hi=n;
 while(lo<n&&bits[lo]===old[lo])lo++;
 if(lo===n)return;
 while(hi>lo+1&&bits[hi-1]===old[hi-1])hi--;
 // Merge with unconsumed writes: a hidden mesh may not have uploaded yet.
 for(const r of a.updateRanges){lo=Math.min(lo,r.start);hi=Math.max(hi,r.start+r.count);}
 a.clearUpdateRanges();a.addUpdateRange(lo,hi-lo);old.set(bits.subarray(lo,hi),lo);a.needsUpdate=true;
}
