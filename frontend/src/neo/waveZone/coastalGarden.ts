import * as THREE from "three";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import { decodeTreeKit } from "../../components/treeDecodeClient";
import type { Meta, TwigAtlas } from "../../components/treeGeometry";
import { cdn, fetchStatic } from "../../staticCdn";
import { roomHalfWidth } from "./roomDimensions";

function height(x: number, z: number) {
  const shore = -11.35 - .023*x + .68*Math.sin(x*.172+.72) + .31*Math.sin(x*.40-1.3);
  const sand = Math.min(-.23,-.92 - (shore-z)*.27 - .07*Math.sin(x*.67+z*.25) - .045*Math.sin(x*1.8-z*.9));
  const west = THREE.MathUtils.smoothstep(-x - roomHalfWidth, .15, 9);
  const front = THREE.MathUtils.smoothstep(z, -10.25, -5.8);
  const ridge = 2.8 + 1.22 * Math.sin(z * .227 + x * .13) + .54 * Math.cos(x * .37 - z * .21);
  return sand + west * front * ridge + .12 * Math.sin(x * .65 + z * .41) * west * front;
}

const pathCenter = (z: number) => -15.15 - .67 * Math.sin(.266 * z + .2);
const bollardZ = [-5.6,-1.1,3.6,8.15];

const planting = {
  pine: [[-19.8,-5.4,5.6],[-26.4,-2.3,9.1],[-33.2,-.7,9.9],[-19.4,8.8,7.2],[-28.9,11.4,7.1]],
  conifer: [[-22.5,2.1,7.1],[-37.6,4.6,10.3],[-31.4,8.2,9.3],[-24.5,9.5,5.3]],
  zelkova: [[-19.9,5.0,6.3],[-24.7,-6.9,6.7],[-32.2,-5.1,7.7]],
  ginkgo: [[-20,-.35,4.8],[-25.5,6.1,6.7],[-39.3,8.8,10.3]],
  boxwood: [[-17.1,-4.2,1.2],[-17.6,-2.6,1.0],[-17.8,1,1.25],[-18.0,2.8,1.0],[-18.45,6.1,1.26],[-17.1,7.8,.98]],
} satisfies Record<string, number[][]>;

export function buildCoastalGarden(scene: THREE.Scene) {
  const textures = new THREE.TextureLoader();
  function map(path: string, color: boolean, repeat = true) {
    const t = textures.load(cdn(path));
    if (color) t.colorSpace = THREE.SRGBColorSpace;
    if (repeat) t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.anisotropy = 6;
    return t;
  }
  const ground = new THREE.PlaneGeometry(41, 27, 103, 66);
  ground.rotateX(-Math.PI / 2);
  ground.translate(-32, 0, 2);
  const positions = ground.attributes.position;
  const uv = ground.attributes.uv;
  const colors = new Float32Array(positions.count * 3);
  const trees = Object.values(planting).flat();
  for (let i = 0; i < positions.count; i++) {
    const x = positions.getX(i), z = positions.getZ(i);
    const h = height(x,z);
    positions.setY(i, h - .034);
    uv.setXY(i,x*.29,z*.29);
    let shade = 0;
    for (const [sx,sz,h] of trees) {
      const r = 1.1 + h*.25;
      const d2 = (x-sx)**2 + (z-sz)**2;
      if (d2 < r*r) shade = Math.max(shade, .26 * (1 - d2/(r*r)));
    }
    const field = (.70 + .18 * Math.sin(x*.25+z*.31) * Math.sin(z*.54-x*.40)) * (1 - shade);
    const edge = THREE.MathUtils.smoothstep(z,-11.2,-7.3);
    const glow = bollardZ.reduce((v, lampZ) => v + .40 * Math.exp(-.58*((x - pathCenter(lampZ) - .85)**2+(z-lampZ)**2)),0);
    colors.set([field*(.83+.17*edge)+glow,field*(.76+.24*edge)+glow*.55,field*(.67+.28*edge)+glow*.24], i*3);
  }
  ground.setAttribute("color",new THREE.BufferAttribute(colors,3));
  ground.computeVertexNormals();
  const grass = new THREE.MeshStandardMaterial({
    map:map("/3d/walk/out/grass_ground_diff.webp",true), normalMap:map("/3d/walk/out/grass_ground_nor.webp",false),
    roughness:.94, envMapIntensity:.18, vertexColors:true, normalScale:new THREE.Vector2(.66,.66),
  });
  scene.add(new THREE.Mesh(ground,grass));

  const path = new THREE.PlaneGeometry(2,20,4,84);
  path.rotateX(-Math.PI/2);
  path.translate(0,0,2.7);
  const p = path.attributes.position;
  for (let i=0;i<p.count;i++){
    const z=p.getZ(i), x=pathCenter(z)+p.getX(i)*.7;
    p.setXYZ(i,x,height(x,z)+.025,z);
    path.attributes.uv.setXY(i,p.getX(i)*.7,z*.72);
  }
  path.computeVertexNormals();
  scene.add(new THREE.Mesh(path,new THREE.MeshStandardMaterial({
    map:map("/3d/walk/out/interlocking_concrete_pavers_diff.webp",true),
    normalMap:map("/3d/walk/out/interlocking_concrete_pavers_nor.webp",false),
    color:0x8a877f,roughness:.88,envMapIntensity:.18,
  })));

  const darkMetal = new THREE.MeshStandardMaterial({color:0x514842,roughness:.48,metalness:.65});
  const warmLamp = new THREE.MeshBasicMaterial({color:new THREE.Color(2.6,1.52,.68)});
  const posts: THREE.BufferGeometry[] = [], caps: THREE.BufferGeometry[] = [];
  for (const z of bollardZ) {
    const x=pathCenter(z)+.93, y=height(x,z);
    posts.push(new THREE.BoxGeometry(.085,.58,.085).translate(x,y+.29,z));
    caps.push(new THREE.BoxGeometry(.12,.026,.12).translate(x,y+.56,z));
  }
  const postMesh=mergeGeometries(posts)!, capMesh=mergeGeometries(caps)!;
  [...posts,...caps].forEach(g=>g.dispose());
  scene.add(new THREE.Mesh(postMesh,darkMetal),new THREE.Mesh(capMesh,warmLamp));

  const controller=new AbortController();
  const get = async (url:string) => {
    const r=await fetchStatic(url,{signal:controller.signal});
    if(!r.ok) throw new Error("Missing tree asset " + url);
    return r;
  };
  void Promise.all([
    get("/3d/trees.json").then(r=>r.json() as Promise<Meta>),
    get("/3d/trees.bin").then(r=>r.arrayBuffer()),
    get("/3d/twigs.json").then(r=>r.json() as Promise<TwigAtlas>),
  ]).then(async ([metadata,bin,atlas])=>{
    if(controller.signal.aborted) return;
    const selected:Meta={
      ...metadata,
      variants:metadata.variants.filter(v=>v.species in planting && v.variant==="a"),
    };
    const variants = await decodeTreeKit(selected,bin,atlas);
    if (controller.signal.aborted) {
      for(const group of variants.values()) for(const v of group) {
        for(const g of [v.bark,v.leaves,v.farBark,v.farLeaves,v.farthestLeaves]) g.dispose();
      }
      return;
    }
    const twigs = map("/3d/twigs.webp",true,false);
    const leaves = map("/3d/leaves.webp",true,false);
    const barkTexture = map("/3d/bark-pine.webp",true);
    const bark = new THREE.MeshStandardMaterial({map:barkTexture,vertexColors:true,roughness:.96,envMapIntensity:.17});
    const foliage = (t: THREE.Texture) => new THREE.MeshStandardMaterial({
      map:t, vertexColors:true, side:THREE.DoubleSide,alphaTest:.44,roughness:.87,envMapIntensity:.21,
      color:0xd3ddd1,
    });
    const twigMaterial=foliage(twigs), leafMaterial=foliage(leaves);
    const object=new THREE.Object3D();
    for (const [species, points] of Object.entries(planting)) {
      const tree=variants.get(species)?.[0];
      if (!tree) continue;
      const parts = [[tree.bark,bark],[tree.leaves,tree.twig?twigMaterial:leafMaterial]] as const;
      for (const g of [tree.farBark,tree.farLeaves,tree.farthestLeaves]) g.dispose();
      for (const [geometry, material] of parts) {
        if (!geometry.getAttribute("position")?.count) continue;
        const mesh=new THREE.InstancedMesh(geometry, material, points.length);
        points.forEach(([x,z,h],i) => {
          object.position.set(x,height(x,z)-.05,z);
          const scale=h/tree.v.height;
          object.scale.set(scale*(.92+.17*Math.sin(i*2.57+1)),scale,scale);
          object.rotation.y=i*2.34+species.length;
          object.updateMatrix();
          mesh.setMatrixAt(i,object.matrix);
        });
        mesh.computeBoundingSphere();
        mesh.name="Wave Zone " + species;
        scene.add(mesh);
      }
    }
  }).catch(error => { if (!controller.signal.aborted) console.warn("Wave Zone garden", error); });

  return () => controller.abort();
}
