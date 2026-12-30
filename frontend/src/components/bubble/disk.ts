import { AdditiveBlending, BufferAttribute, BufferGeometry, Points, ShaderMaterial, Vector2 } from "three";

// Four thin dust lanes at different inclinations. A single point mesh gives
// real parallax during orbit and dolly, without compositing a bloom pass.
export function createDisk() {
  const geometry = new BufferGeometry();
  const count = 24576;
  const seeds = new Float32Array(count * 3);
  let seed = 5713;
  const rand = () => (seed = (Math.imul(1664525, seed) + 1013904223) >>> 0) / 4294967296;
  for (let i = 0; i < count; i++) {
    seeds[i * 3] = rand() * Math.PI * 2;
    seeds[i * 3 + 1] = (rand() + rand() - 1) * Math.pow(rand(), 2);
    seeds[i * 3 + 2] = (i % 4) + rand();
  }
  geometry.setAttribute("position", new BufferAttribute(seeds, 3));
  const material = new ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: AdditiveBlending,
    uniforms: { uTime: { value: 0 }, uPx: { value: 1 }, uSpan: { value: new Vector2() } },
    vertexShader: `
      uniform float uTime,uPx;
      uniform vec2 uSpan;
      varying vec3 vColor;
      varying float vPoint;
      void main() {
        float lane=floor(position.z);
        float id=fract(position.z);
        float a=position.x+uTime*(.041-.006*lane)+.03*position.y;
        float h=sin(a);
        float k=cos(a);
        float width=position.y;
        float r=.55+.145*lane+width*.16;
        vec3 body=vec3(k*uSpan.x*r,
          (h*r*(.64-.057*lane)+k*.25+width*.09)*uSpan.y,
          -260.+h*(185.+lane*54.)+width*120.);
        vec4 mv=modelViewMatrix*vec4(body,1.);
        gl_Position=projectionMatrix*mv;
        float light=pow(.5+.5*cos(2.*a+lane*1.7-uTime*.24),4.);
        float star=pow(id,48.);
        vec3 cold=mix(vec3(.23,.47,1.),vec3(.14,.94,1.),.5+.5*k);
        vec3 warm=mix(vec3(1.,.37,.18),vec3(1.,.82,.48),id);
        vec3 hue=mix(cold,warm,step(lane,.1));
        float fade=1.-smoothstep(.18,.86,abs(width));
        vColor=hue*fade*(.074+.24*light+.52*star)*(.62+.38*sin(id*20.+uTime));
        vPoint=star;
        gl_PointSize=uPx*clamp((1.85+star*7.)*1850./max(550.,-mv.z),1.,11.);
      }`,
    fragmentShader: `
      varying vec3 vColor;
      varying float vPoint;
      void main() {
        vec2 p=gl_PointCoord*2.-1.;
        float d=dot(p,p);
        gl_FragColor=vec4(vColor*(exp(-3.9*d)+vPoint*exp(-26.*d)),1.);
      }`,
  });
  const disk = new Points(geometry, material);
  disk.frustumCulled = false;
  disk.renderOrder = -2;
  return disk;
}
