import * as THREE from "three";

export type RockMaps = { color: THREE.Texture; normal: THREE.Texture; arm: THREE.Texture };

// The same polar profile stores the silhouette and the nearest wet rock.
// It is populated once, before any of the meshes or textures reach the GPU.
export function ridgeProfile(waterY: number) {
  const width = 512;
  const data = new Uint8Array(width * 4);
  const profile = new THREE.DataTexture(data, width, 1);
  profile.minFilter = profile.magFilter = THREE.LinearFilter;
  profile.needsUpdate = true;
  function sample(x: number, y: number, z: number, terrain: boolean) {
    const h = y - waterY;
    if (terrain ? h < 0 : Math.abs(h) > 1) return;
    const bin = Math.floor(Math.atan2(-x, -z) * width * 2 / Math.PI);
    const distance = Math.hypot(x, z);
    const height = 2 * (h + (h > 9 ? 4 : 1));
    const spread = terrain ? 2 : 1;
    for (let k = Math.max(0,bin-spread); k <= Math.min(width-1,bin+spread); k++) {
      const offset = k * 4;
      if (terrain && height > data[offset]) {
        data[offset] = Math.min(255, Math.round(height));
        data[offset+1] = Math.round(distance * .25);
      }
      // Pack range into two channels to retain sub-metre detail.
      const near = Math.round(distance * 64);
      const previous = data[offset+2]*256+data[offset+3];
      if (!previous || near < previous) {
        data[offset+2] = near >> 8;
        data[offset+3] = near & 255;
      }
    }
  }
  return { profile, sample };
}

// A single evergreen comprises drooping sprays around a bent leader.
// The same branch texture is shared across the whole stand.
export function firCrown() {
  const pos: number[] = [], rgb: number[] = [], uv: number[] = [];
  for (let k=0;k<9;k++) {
    const t=k/8;
    for (let i=0;i<7;i++) {
      const angle=i*Math.PI*2/7 + k*2.39996;
      const s=Math.sin(angle), c=Math.cos(angle);
      const radius=(.24-.14*t)*(.94+.18*Math.cos(3*angle+k));
      const lean=.05*t*t;
      const base=.046+k*.105+.048*Math.cos(4*angle);
      const h=.37-.123*t;
      const half=.74*radius;
      pos.push(lean,base+h,0,
        lean+c*radius-s*half,base,s*radius+c*half,
        lean+c*radius+s*half,base+.035*Math.sin(4*angle),s*radius-c*half);
      uv.push(.5,1, 0,0, 1,0);
      const l = .56+.42*t;
      rgb.push(.62*l,.65*l,.66*l, l,l,l, l,l,l);
    }
  }
  const mesh = new THREE.BufferGeometry();
  mesh.setAttribute("position",new THREE.Float32BufferAttribute(pos,3));
  mesh.setAttribute("color",new THREE.Float32BufferAttribute(rgb,3));
  mesh.setAttribute("uv",new THREE.Float32BufferAttribute(uv,2));
  mesh.computeVertexNormals();
  return mesh;
}

// Branching silhouette with small, uneven groups of needles. Mipmaps
// integrate the small details when the headland is seen from the room.
export function firNeedles() {
  const canvas=document.createElement("canvas");
  canvas.width=canvas.height=128;
  const c=canvas.getContext("2d")!;
  c.lineCap="round";
  function twig(x: number, y: number, dx: number, dy: number, width: number) {
    c.beginPath();
    c.moveTo(x,y);
    c.lineTo(x+dx,y+dy);
    c.lineWidth=width;
    c.stroke();
  }
  c.strokeStyle="#d2d7d2";
  twig(64,0,1,126,9);
  for (let i=0;i<21;i++) {
    const side=i%2 ? -1 : 1;
    const y=i*5.5, dx=side*(11+.36*y)*(.9+.14*Math.cos(i*2.8));
    const dy=20+7*Math.sin(1.8*i);
    c.strokeStyle=i%3 ? "#d7dedc" : "#b9c6be";
    twig(64,y,dx,dy,5.8);
    for (let j=0;j<12;j++) {
      const f=j/12;
      twig(64+f*dx,y+f*dy,side*(5+6*f),8*Math.cos(j*2.4)+6,2.8);
    }
  }
  const map=new THREE.CanvasTexture(canvas);
  map.colorSpace=THREE.SRGBColorSpace;
  return map;
}

// Warp a common closed surface, keeping coincident vertices together. The
// flattish bedding planes break the regular silhouette of an icosahedron.
export function granite() {
  const g = new THREE.IcosahedronGeometry(1, 2);
  const p = g.getAttribute("position");
  for (let i=0; i<p.count; i++) {
    const x=p.getX(i), y=p.getY(i), z=p.getZ(i);
    const stratum = y+.18*x-.08*z;
    const r = 1+.104*Math.sin(x*6+z*3)*Math.cos(y*5-z*4)+.071*Math.sin(14*stratum);
    p.setXYZ(i,x*r,Math.min(.79-.19*x, y*r-.08*Math.sin(11*stratum)),z*r);
  }
  g.computeVertexNormals();
  // Preserve the fractures while softening the exposed corners.
  const radial = new THREE.Vector3(), n = new THREE.Vector3();
  const normals = g.getAttribute("normal");
  for (let i=0;i<p.count;i++) {
    radial.fromBufferAttribute(p,i).normalize();
    n.fromBufferAttribute(normals,i).lerp(radial,.66).normalize();
    normals.setXYZ(i,n.x,n.y,n.z);
  }
  return g;
}

export function coastalStone(rock: RockMaps, waterY: number, clock: {value:number}, mood: THREE.Vector2, field: THREE.Texture) {
  return new THREE.ShaderMaterial({
    uniforms: {
      rockColor:{value:rock.color}, rockNormal:{value:rock.normal}, rockArm:{value:rock.arm},
      waterY:{value:waterY}, clock, mood:{value:mood}, field:{value:field},
    },
    vertexShader: /* glsl */ `
      varying vec3 world, face, stone;
      void main() {
        mat3 basis=mat3(instanceMatrix);
        vec3 scale2=vec3(dot(basis[0],basis[0]),dot(basis[1],basis[1]),dot(basis[2],basis[2]));
        face=normalize(basis*(normal/scale2));
        stone=instanceColor;
        world=(instanceMatrix*vec4(position,1.)).xyz;
        gl_Position=projectionMatrix*viewMatrix*vec4(world,1.);
      }`,
    fragmentShader: /* glsl */ `
      uniform sampler2D rockColor, rockNormal, rockArm, field;
      uniform float clock, waterY;
      uniform vec2 mood;
      varying vec3 world, face, stone;

      vec3 strata(sampler2D tex, vec3 p, vec3 w) {
        return texture2D(tex,p.zy).rgb*w.x + texture2D(tex,p.xz).rgb*w.y
             + texture2D(tex,p.xy).rgb*w.z;
      }

      void main() {
        vec3 n=normalize(face);
        vec3 w=n*n;
        w*=w;
        w/=dot(w,vec3(1.));
        vec3 p=world*.041;
        p.y+=p.x*.18-p.z*.08;
        vec3 albedo=pow(max(strata(rockColor,p,w),vec3(.006)),vec3(.42));
        // Fine grained inclusions erode along the local bedding planes.
        vec2 grainUV=vec2(p.x+.48*p.z,1.91*p.y-.38*p.z);
        vec4 grain=texture2D(field,grainUV*.63);
        vec4 veins=texture2D(field,grainUV*1.8+grain.rg*.047);
        albedo*=.56+.64*grain.b+.39*veins.b;
        albedo*=1.-.31*smoothstep(.55,.85,veins.a+.14*grain.a);
        vec2 arm=strata(rockArm,p,w).rg;
        vec2 a=texture2D(rockNormal,p.zy).rg*2.-1.;
        vec2 b=texture2D(rockNormal,p.xz).rg*2.-1.;
        vec2 c=texture2D(rockNormal,p.xy).rg*2.-1.;
        vec3 perturb=vec3(0.,a.y,a.x)*w.x+vec3(b.x,0.,b.y)*w.y+vec3(c,0.)*w.z;
        n=normalize(n+1.11*perturb+vec3(grain.rg-.5,veins.g-.5)*.51);
        vec3 eye=normalize(cameraPosition-world);
        vec3 light=normalize(vec3(.51,.24,-1.));
        float level=world.y-waterY;
        float phase=world.x*.41+world.z*.33-clock*.96;
        float tide=level-.6*sin(phase)-.25*sin(world.x*.86+clock*1.32);
        float wet=1.-smoothstep(.0,2.9,tide+.9*arm.r);
        float fresnel=pow(1.-clamp(dot(eye,n),0.,1.),4.);
        float diffuse=max(0.,dot(light,n));
        float sky=.52+.48*max(0.,n.y);
        vec3 key=mix(vec3(.56,.73,1.),vec3(1.,.49,.24),mood.y);
        vec3 fill=mix(vec3(.125,.185,.285),vec3(.30,.179,.21),mood.y);
        vec3 col=albedo*stone*(sky*fill+.21*key*diffuse)*(.41+.59*arm.r)*(1.-.32*wet);
        float gleam=pow(max(0.,dot(n,normalize(eye+light))),mix(72.,18.,arm.g));
        col+=key*gleam*(.09+.62*wet)+fill*wet*(.05+.48*fresnel)*sky;
        vec4 splash=texture2D(field,p.xy*.52+vec2(.003,-.009)*clock);
        float chop=.37*sin(1.6*phase+world.x)+1.6*(splash.b-.5);
        float wash=exp(-1.4*abs(tide+chop))*smoothstep(.37,.79,splash.b+.24*sin(phase)+.23*splash.a);
        col=mix(col,key*.31,.72*wash);
        float haze=smoothstep(115.,780.,length(cameraPosition-world));
        col=mix(col,fill*.47,haze*.47);
        gl_FragColor=vec4(col,1.);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  });
}
