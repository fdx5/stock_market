import * as THREE from 'three';
import { court, floorScale, heightScale, westRadius, westSpring } from './roomDimensions';
import type { LuxurySuiteContext, Vec3Tuple } from './luxurySuite';

type Drawing = Pick<LuxurySuiteContext, 'add' | 'box' | 'cylinder'>;
type Finishes = Record<'stone' | 'marble' | 'bronze' | 'wood' | 'light' | 'glass' | 'quartz' | 'art' | 'linen' | 'amber', THREE.Material>;
const tau = 2 * Math.PI;
const roofHeight = (z: number) => 7.9 - .089 * z * z;
const eyeX = court.x, eyeWidth = 7.8, eyeDepth = 3.65;

function perimeter() {
  const shape = new THREE.Shape();
  // Meet the lounge slab bed at its edge, beyond the wall line. Overlapping
  // the coplanar marble here makes the two finishes flicker as the eye moves.
  shape.moveTo(-10.15, -6);
  shape.lineTo(westSpring, -6);
  shape.absellipse(westSpring, 0, westRadius, 6, -Math.PI / 2, -3 * Math.PI / 2, true, 0);
  shape.lineTo(-10.15, 6);
  shape.closePath();
  return shape;
}

function ellipse(x: number, rx: number, rz: number) {
  const shape = new THREE.Shape();
  shape.absellipse(x, 0, rx, rz, 0, tau, false, 0);
  return shape;
}

// Sweep a solid rectangular section along a curved structural centreline.
// The section stays vertical so ribs meet the vault and its glazed curb flush.
function ribGeometry(points: THREE.Vector3[], halfWidth: number, depth: number) {
  const pos: number[] = [], uv: number[] = [], indices: number[] = [];
  let distance = 0;
  points.forEach((p, i) => {
    const tangent = points[Math.min(points.length - 1, i + 1)].clone().sub(points[Math.max(0, i - 1)]);
    const lateral = new THREE.Vector3(-tangent.z, 0, tangent.x).normalize().multiplyScalar(halfWidth);
    if (i) distance += p.distanceTo(points[i - 1]);
    for (const [side, drop] of [[1,0],[-1,0],[-1,depth],[1,depth],[1,0]]) {
      pos.push(p.x + lateral.x * side, p.y - drop, p.z + lateral.z * side);
      uv.push(distance * .29, drop + side * .25);
    }
    if (i) for (let j = 0; j < 4; j++) {
      const k = (i - 1) * 5 + j;
      indices.push(k, k + 5, k + 1, k + 1, k + 5, k + 6);
    }
  });
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

// Three recessed photographic lightboxes share one panorama. From the court the
// viewer faces +Z, so the first third is mounted in the easternmost bay.
const galleryBays = [-17.75, -23.25, -28.5];
export const observatorySeats = galleryBays.map(x => [x - 1.87, x + 1.87, 4.94, 5.74]);

// Light from the recessed stair strips falls across the limestone and up
// the risers. Distance comes from the same ellipses as the inlaid strips.
export function stairLighting(material: THREE.Material) {
  material.onBeforeCompile = shader => {
    shader.vertexShader = 'varying vec3 courtPosition;\n' + shader.vertexShader.replace(
      '#include <project_vertex>', `
        courtPosition = transformed / vec3(${floorScale},${heightScale},${floorScale});
        #include <project_vertex>`);
    shader.fragmentShader = 'varying vec3 courtPosition;\n' + shader.fragmentShader.replace(
      '#include <opaque_fragment>', `
        if (courtPosition.y < -.0001) {
          float stepIndex=clamp(ceil(-courtPosition.y/${court.rise}-.001),1.,${court.steps.toFixed(1)});
          float height=courtPosition.y+stepIndex*${court.rise};
          vec2 radii=vec2(${court.rx},${court.rz.toFixed(2)})*(1.-(stepIndex-1.)*${court.inset});
          vec2 uvStep=(courtPosition.xz-vec2(${court.x},0.))/(radii-.0755);
          float gap=(1.-length(uvStep))/max(.01,length(uvStep/(radii-.0755)));
          float falloff=1./(1.+175.*gap*gap+65.*height*height);
          vec3 strip=stepIndex>${(court.steps-.5).toFixed(1)} ? vec3(.29,.84,1.) : vec3(1.,.49,.19);
          outgoingLight*=1.-.26*exp(-24.*abs(gap+.0755)-15.*abs(height));
          outgoingLight+=strip*falloff*(.042+.69*diffuseColor.rgb);
        }
        #include <opaque_fragment>`);
  };
}

export function buildObservatory({ add, box, cylinder }: Drawing, m: Finishes) {
  // Stone plate with a true opening. Each smaller plate is one tread lower.
  const slab = (shape: THREE.Shape, y: number, depth: number, material: THREE.Material,
    texel = (u: number, v: number): [number, number] => [u * .28, v * .28]) => {
    const g = new THREE.ExtrudeGeometry(shape, { depth, bevelEnabled: false, curveSegments: 52 });
    g.rotateX(-Math.PI / 2);
    const uv = g.attributes.uv;
    for (let i = 0; i < uv.count; i++) uv.setXY(i, ...texel(uv.getX(i), uv.getY(i)));
    add(material, g, [0, y - depth, 0]);
  };
  const floor = perimeter();
  floor.holes.push(ellipse(court.x, court.rx, court.rz));
  slab(floor, 0, .22, m.stone);
  for (let step = 1; step <= court.steps; step++) {
    const r = 1 - court.inset * (step - 1);
    const plate = ellipse(court.x, court.rx * r, court.rz * r);
    if (step < court.steps) plate.holes.push(ellipse(court.x, court.rx * (r - court.inset), court.rz * (r - court.inset)));
    const y = -court.rise * step;
    slab(plate, y, court.rise + .008, step === court.steps ? m.marble : m.stone);
    const band = ellipse(court.x, court.rx * r - .042, court.rz * r - .042);
    band.holes.push(ellipse(court.x, court.rx * r - .065, court.rz * r - .065));
    slab(band, y + .0025, .003, m.bronze);
    const reveal = ellipse(court.x, court.rx * r - .067, court.rz * r - .067);
    reveal.holes.push(ellipse(court.x, court.rx * r - .084, court.rz * r - .084));
    slab(reveal, y + .002, .003, step === court.steps ? m.light : m.amber);
  }
  const bottom = -court.steps * court.rise;
  // One quartzite slab, book-matched to the medallion: the whole sheet spans its long axis.
  slab(ellipse(court.x, 2.56, 1.52), bottom + .004, .005, m.quartz,
    (u, v) => [.5 + (u - court.x) / 5.3, .5 + v * 1.5 / 5.3]);  // the sheet is 3:2
  const setting = ellipse(court.x, 2.60, 1.56);
  setting.holes.push(ellipse(court.x, 2.56, 1.52));
  slab(setting, bottom + .005, .006, m.bronze);

  // Minute marks inlaid in the marble around the sea-glass medallion.
  for (let i = 0; i < 120; i++) {
    const angle = tau * i / 120, major = i % 10 === 0;
    const x = Math.cos(angle), z = Math.sin(angle);
    box(major ? m.light : m.bronze, [court.x + x*2.84, bottom+.006, z*1.75],
      [major ? .24 : .106, .008, major ? .025 : .014], 0, [0, -Math.atan2(z*2.84,x*1.75), 0]);
  }

  // Tessellate the barrel shell in strips following its section. Each strip
  // stops at the ellipse, so the central oculus opens directly onto the sky.
  const roofStrip = (left: (z:number)=>number, right: (z:number)=>number, z0:number, z1:number) => {
    const section = new THREE.Shape();
    section.moveTo(left(z0), -z0); section.lineTo(right(z0), -z0);
    section.lineTo(right(z1), -z1); section.lineTo(left(z1), -z1); section.closePath();
    const g = new THREE.ExtrudeGeometry(section, { depth:.29, bevelEnabled:false });
    g.rotateX(-Math.PI / 2);
    const p = g.attributes.position, uv = g.attributes.uv;
    for (let i=0;i<p.count;i++) {
      p.setY(i, p.getY(i) + roofHeight(p.getZ(i)));
      uv.setXY(i, p.getX(i) * .24, p.getZ(i) * .24);
    }
    g.computeVertexNormals();
    add(m.stone, g, [0,0,0]);
  };
  const west = (z:number) => westSpring - westRadius * Math.sqrt(Math.max(0, 1 - (z/6)**2));
  const eyeSpan = (z:number) => eyeWidth * Math.sqrt(Math.max(0, 1 - (z/eyeDepth)**2));
  // Angular spacing keeps the shell opening coincident with its curved reveal.
  const levels = [-6,-5.9,-5.7,-5.4,-5,-4.55,-4.05,
    ...Array.from({length:49}, (_,i)=>eyeDepth*Math.sin(-Math.PI/2+i*Math.PI/48)),
    4.05,4.55,5,5.4,5.7,5.9,6];
  for (let i=1;i<levels.length;i++) {
    const lo=levels[i-1], hi=levels[i];
    if (Math.abs((lo+hi)/2) < eyeDepth) {
      roofStrip(west, z=>eyeX-eyeSpan(z), lo, hi);
      roofStrip(z=>eyeX+eyeSpan(z), ()=>-10, lo, hi);
    } else roofStrip(west, ()=>-10, lo, hi);
  }
  const rim = (rx:number, rz:number, drop:number, width:number, depth:number, mat:THREE.Material) => {
    const pts = Array.from({length:161}, (_,i)=>{
      const a = tau*i/160, z = rz*Math.sin(a);
      return new THREE.Vector3(eyeX + rx*Math.cos(a), roofHeight(z)-drop,z);
    });
    add(mat, ribGeometry(pts, width, depth), [0,0,0]);
  };
  rim(eyeWidth,eyeDepth,0,.14,.47,m.bronze);
  rim(eyeWidth,eyeDepth,.45,.095,.035,m.light);
  rim(eyeWidth+.37,eyeDepth+.30,.02,.07,.19,m.wood);

  // Brass hour marks echo the court dial without crossing the clear aperture.
  for (let i=0;i<96;i++) {
    const a=i*tau/96, major=i%8===0;
    const x=eyeX+eyeWidth*Math.cos(a), z=eyeDepth*Math.sin(a);
    const yaw=-Math.atan2(eyeWidth*Math.sin(a),eyeDepth*Math.cos(a));
    const h=major ? .38 : .16;
    box(major ? m.amber : m.bronze,[x,roofHeight(z)-.485-h*.5,z],
      [major ? .122 : .074,h,major ? .065 : .032],0,[0,yaw,0]);
  }

  // Forked limestone piers spring from both façades. Two tapered arms
  // branch off each pier and carry the roof to the edge of the oculus.
  for (const side of [-1,1]) for (const x of [-31,-26,-20.5,-15,-10.5]) {
    for (const hand of [-1,1]) {
      const endX = THREE.MathUtils.clamp(x + hand * 2.4, -31.8, -10.2);
      const inner = Math.sqrt(Math.max(0,1-((endX-eyeX)/eyeWidth)**2));
      const endZ = side * Math.max(.35, eyeDepth * inner + .15);
      const curve = new THREE.CubicBezierCurve3(
        new THREE.Vector3(x, -.04, side*5.86), new THREE.Vector3(x,3.7,side*5.86),
        new THREE.Vector3(endX,roofHeight(endZ)-.36,side*5.03),
        new THREE.Vector3(endX,roofHeight(endZ)+.02,endZ));
      const sp = curve.getPoints(34);
      add(m.stone, ribGeometry(sp,.17,.43), [0,0,0]);
      add(m.bronze, ribGeometry(sp,.041,.045), [0,-.43,0]);
    }
  }

  // Slatted walnut soffits follow the vault between the stone ribs. Narrow
  // brass channels sit below the wood and throw a warm line along the glazing.
  for (const side of [-1, 1]) {
    for (let slat = 0; slat < 9; slat++) {
      const z = side * (4.18 + slat * .19);
      const begin = west(z) + .3, end = -10.06;
      box(m.wood, [(begin + end) / 2, roofHeight(z) - .13, z],
        [end - begin, .17, .085], 0, [0,0,0], [(end - begin) * .36, .3]);
      if (slat === 2 || slat === 7) box(m.amber,
        [(begin + end) / 2, roofHeight(z) - .224, z], [end - begin, .012, .025]);
    }
  }

  galleryBays.forEach((x, i) => {
    // A recessed shadow joint separates the bronze lip from the backing.
    box(m.wood, [x,2.13,5.83], [4.45,3.99,.19], .025, [0,0,0], [1.1,1.8]);
    box(m.bronze, [x,2.39,5.71], [3.20,3.20,.11], .018);
    const print = new THREE.PlaneGeometry(3.11,3.11);
    const uv = print.attributes.uv;
    for (let j=0;j<uv.count;j++) uv.setX(j,(i+uv.getX(j))/3);
    add(m.art,print,[x,2.39,5.648],[0,Math.PI,0]);
    // Bookmatched walnut wings and a low upholstered viewing bench.
    for (const side of [-1,1]) {
      for (let flute=0;flute<7;flute++) {
        box(m.wood,[x+side*(1.68+flute*.074),2.13,5.69],[.038,3.78,.085],0,[0,0,0],[.07,2.3]);
      }
      box(m.amber,[x+side*1.635,2.39,5.703],[.017,3.02,.018]);
    }
    box(m.bronze,[x,.16,5.36],[3.33,.28,.56],.025);
    box(m.wood,[x,.335,5.36],[3.75,.13,.82],.035,[0,0,0],[1.9,.42]);
    box(m.amber,[x,.265,5.057],[3.302,.014,.016]);
    for (let j=-19;j<=19;j++) box(m.wood,[x+.084*j,.131,5.069],[.042,.207,.038]);
    for (const offset of [-.925,.925]) {
      box(m.linen,[x+offset,.465,5.36],[1.83,.19,.78],.065,[0,0,0],[2.3,1.2]);
    }
  });

  // Continuous glazing wraps around the curved end of the headland.
  const bays: [number,number][] = [];
  for(let i=0;i<=5;i++) bays.push([-10-i*4,-6]);
  for(let i=1;i<=16;i++) {
    const a = -Math.PI/2 - Math.PI*i/16;
    bays.push([westSpring+westRadius*Math.cos(a), 6*Math.sin(a)]);
  }
  for(let i=1;i<=5;i++) bays.push([westSpring+i*4,6]);
  for(let i=1;i<bays.length;i++) {
    const [ax,az]=bays[i-1], [bx,bz]=bays[i];
    const length=Math.hypot(bx-ax,bz-az);
    const rotation: Vec3Tuple = [0,-Math.atan2(bz-az,bx-ax),0];
    const cx=(ax+bx)/2, cz=(az+bz)/2, h=roofHeight(az);
    const pane=new THREE.PlaneGeometry(length,1);
    const p=pane.attributes.position;
    for(let j=0;j<p.count;j++) p.setY(j,p.getY(j)>0 ? roofHeight(p.getX(j)<0?az:bz) : .17);
    add(m.glass,pane,[cx,0,cz],rotation);
    box(m.stone,[cx,.12,cz],[length+.018,.24,.28],0,rotation,[length*.28,.16]);
    box(m.bronze,[cx,.25,cz],[length,.018,.29],0,rotation);
    cylinder(m.bronze,[ax,h/2,az],.045,.06,h,12);
  }
}
