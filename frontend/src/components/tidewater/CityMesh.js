import { Mesh } from '../../vendor/tidewater/engine/scene/Mesh.js';

// Only the CPU-side proxy used by ComplexRenderer. Keep one property
// layout across ordinary buildings, animated vehicles and instanced
// forests, whether a mesh was first seen by a shadow or a colour pass.
// Allocate no GPU objects or arrays until the corresponding pass needs them.
export class CityMesh extends Mesh {
  matrixAutoUpdate = false;
  worldTransformVersion = 0;
  worldAt = -1;
  worldInstances = undefined;
  syncEpoch = -1;
  buffersCheckedAt = -Infinity;
  isInstancedMesh = false;
  instanceMatrix = undefined;
  instanceColor = undefined;
  instVersion = undefined;
  boundingSphere = null;
  instanceRanges = undefined;
  instanceLod = undefined;
  moving = false;
  movedAt = -1;
  resetVelocity = false;
  __frameRow = null;
  __worldSphere = null;
  __boundsOwner = null;
  __boundsFrame = -1;
  __boundsVersion = -1;
  __boundsGeometry = null;
  __draw = null;
  __runs = null;
  __bsI = -1;
  __bsS = -1;
  __bsC = -1;
  __bundleShapeAt = -1;
}
