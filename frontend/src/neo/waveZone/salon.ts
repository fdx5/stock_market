import * as THREE from 'three';
import type { LuxurySuiteContext } from './luxurySuite';
import { floorScale, heightScale } from './roomDimensions';

type Tools = Pick<LuxurySuiteContext, 'add' | 'box' | 'cylinder' | 'groundShadow'>;
type Finishes = Record<'wood' | 'bronze' | 'dark' | 'velvet' | 'linen' | 'stone' | 'rug' |
  'opal' | 'amber' | 'ice' | 'marble' | 'ceramic' | 'book' | 'pages', THREE.Material>;
const tau = 2 * Math.PI;
const chairs = [[4.88, -2.06, -2.36], [6.82, -2.18, 2.44]];
const table = [5.89, -1.07];
export const salonBounds = [...chairs, table].map(([x,z],i): [number,number,number,number] => {
  const r = i < chairs.length ? .63 : .54;
  return [(x-r)*floorScale,(x+r)*floorScale,(z-r)*floorScale,(z+r)*floorScale];
});

export function buildSalon({ add, box, cylinder, groundShadow }: Tools, m: Finishes) {
  const [cx,cz] = table;
  const profile = (pairs: number[][]) => pairs.map(([r,y]) => new THREE.Vector2(r,y));
  const turned = (mat: THREE.Material, x: number, z: number, pairs: number[][]) =>
    add(mat, new THREE.LatheGeometry(profile(pairs), 40), [x,0,z]);

  // Bound wool oval. Place the weave in the plane of the rug.
  const oval = (geo: THREE.BufferGeometry, mat: THREE.Material, y: number) => {
    geo.scale(2.16,1.82,1);
    add(mat,geo,[cx,y,-1.68],[-Math.PI/2,0,0]);
  };
  oval(new THREE.CircleGeometry(1,96),m.rug,.019);
  oval(new THREE.RingGeometry(.943,1,96),m.velvet,.021);
  for (const r of [.914,.974]) oval(new THREE.RingGeometry(r,r+.006,96),m.bronze,.023);

  for (const [x,z,yaw] of chairs) {
    groundShadow(x,z,1.92,1.92,.026);
    cylinder(m.dark,[x,.113,z],.465,.42,.18,40);
    cylinder(m.bronze,[x,.159,z],.472,.471,.029,40);
    turned(m.velvet,x,z,[[0,.18],[.49,.18],[.58,.22],[.61,.28],[.60,.34],[0,.36]]);
    turned(m.linen,x,z,[[0,.31],[.48,.31],[.527,.344],[.536,.429],[.505,.49],[.4,.515],[0,.529]]);
    // A continuous upholstered barrel slopes down to the ends of the arms.
    // The piping and the inside lining follow the same cut as the walnut shell.
    const sweep = 3.89;
    const wrap = (mat: THREE.Material, pairs: number[][]) => {
      const g = new THREE.LatheGeometry(profile(pairs),44,-sweep/2,sweep);
      const p = g.attributes.position;
      for (let i=0; i<p.count; i++) {
        const a = Math.atan2(p.getX(i),p.getZ(i));
        const h = p.getY(i);
        p.setY(i,h - Math.max(0,h-.35)*.49*(1-Math.cos(a*1.61))*.5);
      }
      g.computeVertexNormals();
      add(mat,g,[x,0,z],[0,yaw,0],[2,1]);
    };
    wrap(m.wood,[[.55,.195],[.618,.27],[.656,.93],[.649,.98],[.62,1.005],[.50,.93],[.50,.34],[.55,.195]]);
    wrap(m.bronze,[[.653,.878],[.661,.885],[.663,.913],[.654,.92]]);
    wrap(m.velvet,[[.645,.947],[.644,1.012],[.60,1.068],[.54,1.079],[.474,1.043],[.432,.97],[.427,.76],[.46,.54],[.5,.34]]);
    wrap(m.linen,[[.624,1.044],[.611,1.064],[.601,1.07]]);
    for (const sign of [-1,1]) {
      const a = yaw+sign*sweep/2;
      box(m.velvet,[x+.543*Math.sin(a),.514,z+.543*Math.cos(a)],[.085,.415,.215],.04,[0,a,0]);
    }
  }

  groundShadow(cx,cz,1.7,1.7,.026);
  cylinder(m.dark,[cx,.249,cz],.25,.369,.44,40);
  for (let i=0;i<32;i++) {
    const a = i*tau/32;
    cylinder(m.wood,[cx+.313*Math.sin(a),.25,cz+.313*Math.cos(a)],.026,.036,.431,7,[-.259*Math.cos(a),0,.259*Math.sin(a)]);
  }
  cylinder(m.bronze,[cx,.452,cz],.50,.44,.03,56);
  turned(m.stone,cx,cz,[[0,.464],[.506,.464],[.557,.485],[.554,.535],[.528,.551],[0,.551]]);
  // Portable opaline reading light and two small catalogues.
  cylinder(m.bronze,[cx+.19,.693,cz-.09],.044,.117,.285,24);
  turned(m.opal,cx+.19,cz-.09,[[0,.773],[.198,.773],[.198,.816],[.17,.904],[.109,.961],[0,.977]]);
  cylinder(m.bronze,[cx+.19,.781,cz-.09],.202,.202,.019,32);
  for (let i=0;i<2;i++) {
    box(i ? m.book : m.pages,[cx-.17,.58+i*.057,cz+.08],[.302,.056,.421],.008,[0,.21-i*.31,0]);
  }

  // East wall. Shallow relief with three layers of bronze fins, luminous
  // filaments and a stone backplate. All fixed parts batch into existing meshes.
  box(m.bronze,[9.837,2.199,2.2],[.114,1.878,4.61]);
  box(m.marble,[9.766,2.199,2.2],[.038,1.804,4.527],0,[0,0,0],[1.1,2.8]);
  for (const y of [1.31,3.088]) box(m.amber,[9.739,y,2.2],[.014,.012,4.48]);
  const wave = (u:number,k:number) => {
    const a = u*tau;
    return 2.19 + Math.sin(u*Math.PI)**.7 *
      (.43*Math.sin(a*1.62-.75+k*.99)+.21*Math.cos(a*2.6+k*.4)+k*.188);
  };
  for (let i=0;i<=90;i++) {
    const u=i/90, top=wave(u,1), bottom=wave(u,-1);
    box(m.bronze,[9.708,(top+bottom)/2,.049+4.302*u],[.054,.085+Math.abs(top-bottom),.025]);
  }
  for (let i=-4;i<=4;i++) {
    const pts = Array.from({length:65},(_,j)=>new THREE.Vector3(9.66-.008*i,wave(j/64,i/4),.049+4.302*j/64));
    add(i===-4 ? m.ice : i===4 ? m.amber : m.bronze,
      new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts),80,i%4 ? .009 : .016,5),[0,0,0]);
  }
  for (let i=0;i<80;i++) {
    box(i%20===0 ? m.bronze : m.wood,[8.967,.485,-.08+.057*i],[.035,.694,.033]);
  }
  for (let i=0;i<3;i++) {
    box(i%2 ? m.pages : m.book,[9.29,1.004+i*.073,2.97],[.4,.073,.636],.008,[0,.12-i*.09,0]);
  }
  for (const [z,h] of [[.58,.57],[.95,.34]]) {
    turned(h>.4 ? m.ceramic : m.bronze,9.28,z,[[.1,.966],[.153,1.041],[.171,.966+h*.47],
      [.081,.966+h*.82],[.068,.966+h],[.052,.966+h],[.051,.966+h*.85]]);
  }

  // Back wall: a round moon window, made of overlapping silhouettes.
  // Compensate for the different horizontal and vertical room scales.
  const mx=-.79, my=1.95, scaleY=floorScale/heightScale;
  const panel = (mat:THREE.Material,g:THREE.BufferGeometry,depth:number,dx=0,dy=0) => {
    g.scale(1,scaleY,1);
    add(mat,g,[mx-dx,my+dy*scaleY,depth],[0,Math.PI,0]);
  };
  for (let i=-16;i<=16;i++) {
    box(m.wood,[mx+i*.093,1.824,5.83],[.051,3.54,.091],0,[0,0,0],[.08,2.2]);
  }
  panel(m.amber,new THREE.CircleGeometry(1.137,96),5.769);
  panel(m.marble,new THREE.CircleGeometry(1.102,96),5.76);
  panel(m.opal,new THREE.CircleGeometry(.475,64),5.748,-.181,.195);
  const R=1.065;
  for (let i=0;i<4;i++) {
    const shape=new THREE.Shape();
    shape.moveTo(-R,0);
    for (let j=1;j<80;j++) {
      const t=Math.PI*j/80;
      const y=(.165*Math.sin(6*t+.93*i)+.066*Math.cos(11*t-i)+.145-i*.219)*Math.sin(t);
      shape.lineTo(-R*Math.cos(t),y);
    }
    shape.lineTo(R,0);
    shape.absarc(0,0,R,0,-Math.PI,true);
    panel([m.bronze,m.stone,m.velvet,m.marble][i],new THREE.ShapeGeometry(shape,40),5.73-i*.019);
  }
  panel(m.bronze,new THREE.TorusGeometry(1.088,.039,8,96),5.66);
  panel(m.amber,new THREE.TorusGeometry(1.044,.008,6,96),5.662);
}
