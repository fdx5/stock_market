import * as THREE from "three";
import { air, airGlsl, airUniforms } from "./air";

// Time of bloom, offset from the spire, altitude, depth, radius and shape.
// The display travels around the bay in the same direction as the train.
// Each launch stays in world space, even when the viewer turns away.
const flower = 0, orbit = 1, willow = 2, bouquet = 3, palm = 4;
const score = [
  [169.4, 80, 520, 200, 90, flower], [170.2, -140, 570, 45, 120, orbit],
  [172.3, -225, 492, 260, 88, palm], [172.65, -30, 516, 405, 94, palm],
  [174.6, 155, 555, 480, 126, willow], [176.8, 390, 422, 440, 74, bouquet],
  [178.7, 285, 486, 550, 114, orbit], [180.2, 50, 455, 430, 83, flower],
  [181.1, -125, 488, 408, 110, bouquet], [183.4, -390, 478, 320, 130, willow],
  [185.3, -448, 390, 125, 78, palm], [185.65, -470, 415, 320, 84, palm],
  [186.6, -510, 527, 205, 122, orbit], [188.6, -420, 430, -150, 98, bouquet],
  [190.7, -300, 421, -379, 103, flower], [191.3, -98, 499, -445, 140, willow],
  [193.5, 66, 385, -422, 84, orbit], [195.2, 330, 459, -395, 121, bouquet],
  [196.9, 452, 359, -201, 90, palm], [197.25, 465, 381, -9, 85, palm],
  [198.6, 524, 474, -119, 140, willow], [200.9, 469, 343, 186, 87, orbit],
  [202.4, 363, 400, 382, 105, flower], [203.2, 148, 352, 427, 95, bouquet],
  [205.0, -36, 340, 510, 104, palm], [205.54, 190, 380, 605, 110, palm],
  [206.6, 74, 470, 590, 144, willow], [209.8, 435, 325, 782, 90, bouquet],
  [211.1, 714, 305, 868, 76, flower], [211.5, 1030, 321, 734, 82, flower],
  [212.25, 902, 410, 926, 144, orbit], [213.4, 1002, 354, 1120, 132, willow],
];

export function fireworks(mobile: boolean, x: number, z: number) {
  const calm = matchMedia("(prefers-reduced-motion: reduce)").matches;
  const count = mobile ? 88 : 144, segments = mobile ? 9 : 14;
  const centers = Array.from({ length: 8 }, () => new THREE.Vector4());
  const shapes = centers.map(() => new THREE.Vector4());
  const mood = { value: 0 };
  const geometry = new THREE.InstancedBufferGeometry();
  const vertices: number[] = [], indices: number[] = [];
  // First two stations form the rounded incandescent tip. The others sample
  // successively older positions on the very same ballistic trajectory.
  for (let i = 0; i <= segments; i++) {
    const t = i === 0 ? -1 : ((i - 1) / (segments - 1)) ** 1.45;
    vertices.push(-1,t,0, 1,t,0);
    const k = i * 2;
    if (k) indices.push(k-2,k-1,k, k,k-1,k+1);
  }
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(vertices, 3));
  geometry.setIndex(indices);
  geometry.instanceCount = 0;
  const material = new THREE.ShaderMaterial({
    glslVersion: THREE.GLSL3, side: THREE.DoubleSide, forceSinglePass: true,
    transparent: true, depthWrite: false, blending: THREE.CustomBlending,
    blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor,
    uniforms: { ...airUniforms, centers: { value: centers }, shapes: { value: shapes }, mood },
    vertexShader: `${airGlsl}
      uniform vec4 centers[8], shapes[8];
      uniform float mood;
      out vec3 radiance;
      out vec2 q;
      out float grain;
      const float tau=6.2831853;
      float hash(float n){n=fract(n*.1031);n*=n+33.33;n*=n+n;return fract(n);}
      vec3 ball(float f,float a){
        float y=1.-2.*f;
        return vec3(cos(a)*sqrt(max(0.,1.-y*y)), y, sin(a)*sqrt(max(0.,1.-y*y)));
      }
      void main(){
        int b=gl_InstanceID/${count}, j=gl_InstanceID%${count};
        vec4 shape=shapes[b], center=centers[b];
        float age=center.w, seed=shape.z, type=shape.y;
        bool rise=j<4;
        if ((rise && age>.48)||(!rise && age<0.)){
          gl_Position=vec4(2.,2.,2.,1.);return;
        }
        float k=float(j), a=hash(k+seed), h=hash(k+seed+12.3);
        float f=(k-3.5)/${count-4}., phi=k*2.399963+seed;
        vec3 dir=ball(f,phi);
        float span=shape.x*(.91+.12*a), drag=1.7, gravity=7.6;
        float trail=.24+.25*h, life=1.58+.85*a;
        vec3 gold=vec3(1.,.39,.04), ice=vec3(.09,.77,1.);
        vec3 mainColor=mood<0.?ice:vec3(1.,.074,.17);
        vec3 color=mix(mainColor,mood<0.?vec3(.78,.92,1.):gold,step(.68,h));
        if (type==1.) {
          // Two inclined orbits with a small spherical heart.
          if (f<.76){
            float th=tau*f/.38, tilt=f<.38?.51:-.73;
            vec3 right=vec3(cos(shape.w),0.,sin(shape.w));
            dir=right*cos(th)+vec3(0.,sin(th),0.);
            dir+=cross(right,vec3(0.,1.,0.))*sin(th)*tilt;
            span=shape.x*(f<.38?1.:.73);trail=.14+.12*a;
            color=f<.38?ice:vec3(1.,.34,.68);
          } else {dir=ball((f-.76)/.24,phi);span*=.36;color=gold;}
        } else if(type==2.) {
          dir.y=dir.y*.73+.28; drag=1.25;gravity=12.8;trail=1.22;life+=1.43;
          color=mix(gold,vec3(1.,.89,.46),a);
        } else if(type==3.) {
          // Nine blossoms separate a second time at the ends of the spokes.
          float group=mod(k,9.);
          dir=ball((group+.5)/9.,group*2.4+seed);
          span=shape.x*.80; life+=.45;
          color=mix(vec3(.58,.13,1.),vec3(.04,1.,.72),step(4.,group));
        } else if(type==4.) {
          float th=mod(k,10.)*.62832+seed+.069*(a-.5);
          dir=normalize(vec3(cos(th),.28+.66*hash(mod(k,10.)+seed),sin(th)));
          trail=.89;gravity=14.;life+=.5;color=mix(gold,mainColor,.58);
        } else if (f<.32){dir=ball(f/.32,phi);span*=.50;color=gold;}
        float past=max(0.,position.y), u=max(0.,age-past*trail);
        float spread=span*exp(-u*drag);
        vec3 p=center.xyz+dir*(span-spread);
        vec3 speed=dir*spread*drag;
        if(type==3.){
          float delay=max(0.,u-.67), sub=shape.x*.34*exp(-2.9*delay);
          vec3 twig=ball(h,tau*a);
          p+=twig*(shape.x*.34-sub);
          speed+=twig*sub*2.9*step(.001,delay);
        }
        vec3 drift=vec3(1.8,-gravity,.6);
        p+=drift*u*u;speed+=drift*2.*u;
        float power=smoothstep(0.,.18,age)*(1.-smoothstep(life*.46,life,age));
        power*=1.-smoothstep(.0,.15,past*trail-age+.12);
        if(type==3.) power*=.18+.82*smoothstep(.64,.81,age);
        if(rise){
          float t=min(0.,age-past*.51);
          speed=vec3(14.,98.-117.*t,5.);
          p=center.xyz+vec3(t*14.+a,98.*t-58.5*t*t,t*5.+h);
          color=mix(gold,vec3(1.,.95,.77),h);
          power=.66*smoothstep(-1.54,-1.19,t)*(1.-smoothstep(0.,.46,age));
        }
        vec3 vp=(viewMatrix*vec4(p,1.)).xyz, velocity=mat3(viewMatrix)*speed;
        vec2 tangent=normalize(velocity.xy-velocity.z*vp.xy/min(-1.,vp.z)+vec2(.0001));
        float radius=max(.54+.36*a, -vp.z*1.62/(projectionMatrix[1][1]*${mobile ? "420." : "650."}));
        radius*=1.-.61*past;
        vp.xy+=radius*(vec2(-tangent.y,tangent.x)*position.x-tangent*min(0.,position.y));
        gl_Position=projectionMatrix*vec4(vp,1.);
        q=position.xy;grain=50.*a+age*(4.+h);
        float d=length(eye-p);
        power*=smoothstep(100.,235.,d)*(1.-smoothstep(1600.,2600.,d));
        radiance=color*power*${calm ? "1.1" : "3.4"};
      }`,
    fragmentShader: `precision highp float;
      in vec3 radiance; in vec2 q; in float grain; out vec4 o;
      void main(){
        float t=max(0.,q.y), r=q.x*q.x+min(0.,q.y)*min(0.,q.y);
        float hot=exp(-r*8.-t*16.), line=exp(-r*3.2)*(1.-t);
        float grit=${calm ? "1." : ".62+.38*sin(grain+t*53.)"};
        o=vec4((radiance*(hot+line*grit)+vec3(dot(radiance,vec3(.056)))*hot),0.);
      }`,
  });
  function update(rideTime: number) {
    // The faster crossing brings the train to the city spiral 2.45 s earlier.
    const time = rideTime + 2.45;
    let used=0, best=0;
    air.festival.value.w=0;
    air.blueHour.value=THREE.MathUtils.smoothstep(time,168,181)*(1-THREE.MathUtils.smoothstep(time,208,224));
    for (let i=0; i<score.length; i++) {
      const cue=score[i], age=time-cue[0];
      if (age < -1.56 || age > 4 || (calm && i%3!==0)) continue;
      const [, dx, y, dz, radius, form]=cue;
      centers[used].set(x+dx,y,z+dz,age);
      shapes[used++].set(radius,form,7.2+i*1.13,Math.atan2(-dx,dz));
      const light=THREE.MathUtils.smoothstep(age,0,.32)*(1-THREE.MathUtils.smoothstep(age,.32,1.86));
      if (light>best) {
        best=light;
        air.festival.value.set(x+dx,y,z+dz,calm ? 0 : light);
        air.festivalHue.value.fromArray(form===orbit ? [0.16,.68,1] as const :
          form===bouquet ? [.56,.22,1] as const : form===willow ? [1,.52,.16] as const :
          mood.value<0 ? [.12,.46,1] as const : [1,.12,.22] as const);
      }
    }
    geometry.instanceCount=used*count;
  }
  return { mesh:new THREE.Mesh(geometry,material), update, mood };
}
