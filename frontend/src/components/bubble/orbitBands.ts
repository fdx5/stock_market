import { AdditiveBlending, Color, DoubleSide, Mesh, RingGeometry, ShaderMaterial, Vector3, type Quaternion } from "three";

// Radii in units of the local sphere. The mesh crosses the front and back of
// the lens, so normal depth testing hides the far side as the viewer turns.
const vertexShader = `
varying vec2 vPlane;
void main() {
  vPlane=position.xy;
  gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);
}`;
const fragmentShader = `
varying vec2 vPlane;
uniform float uTime, uStrength, uPhase;
uniform vec3 uAccent;
float gauss(float x){return exp(-x*x);}
void main(){
  float r=length(vPlane);
  float a=atan(vPlane.y,vPlane.x);
  float px=max(.002,fwidth(r));
  float t=uTime*.38+uPhase;
  float sweep=cos(a-t);
  float lit=.44+.33*sweep+.23*cos(3.*a+t);
  float lo=gauss((r-1.238)/max(.006,px));
  float hi=gauss((r-1.409)/max(.005,px));
  float rail=gauss((r-1.335)/max(.012,px));
  float hair=gauss((r-1.298)/max(.003,px));
  float band=gauss((r-1.33)*14.);
  float ticks=smoothstep(.75,.96,cos(a*108.+t))*gauss((r-1.449)*67.);
  float striae=(.5+.5*cos(r*353.+sin(6.*a-t)))*(1.-smoothstep(.004,.022,px));
  vec3 gold=mix(uAccent,vec3(.87,.95,1.),.57);
  vec3 radiance=gold*(lo*.62+hi*.7+hair*.38+ticks*.50)+uAccent*(rail+.24*band+.16*striae*band);
  vec2 star=vPlane-1.335*vec2(cos(t),sin(t));
  float pin=length(star);
  float spark=gauss(pin/.048)+.36*gauss(pin/.153)
    +.58*gauss(star.x*180.)*gauss(star.y*8.)+.74*gauss(star.x*5.)*gauss(star.y*160.);
  vec2 moon=vPlane-1.409*vec2(cos(2.6-t*.77),sin(2.6-t*.77));
  vec3 c=radiance*(.19+.66*lit)+gold*(spark+gauss(length(moon)/.026));
  gl_FragColor=vec4(c*uStrength,1.);
}`;

export class OrbitBands {
  private geometry = new RingGeometry(1.085, 1.64, 180);
  readonly bands = [0xffcd83, 0x67eaff, 0xb59fff, 0x8dfff0].map((hex, i) => {
    const band = new Mesh(
      this.geometry,
      new ShaderMaterial({
        vertexShader,
        fragmentShader,
        transparent: true,
        depthWrite: false,
        side: DoubleSide,
        blending: AdditiveBlending,
        forceSinglePass: true,
        uniforms: {
          uAccent: { value: new Color(hex) },
          uTime: { value: 0 },
          uStrength: { value: 1 },
          uPhase: { value: i * 2.2 + 0.21 },
        },
      }),
    );
    band.renderOrder = 2 + i * 2;
    band.visible = false;
    return band;
  });

  update(
    time: number,
    bodies: readonly { p: Vector3; r: number; dim: number; hover: number }[],
    hover: number | null,
    focus: number | null,
    view: Quaternion,
  ) {
    this.bands.forEach((band, i) => {
      const body = bodies[i === 3 ? (hover ?? -1) : i];
      band.visible = !!body && (i < 3 || (hover ?? -1) > 2) && (focus === null || i === focus || i === 3);
      if (!body || !band.visible) return;
      band.position.copy(body.p);
      band.scale.setScalar(body.r);
      band.rotation.set(
        -0.91 + 0.046 * Math.cos(0.37 * time + i),
        0.08 * Math.sin(time * 0.3 + i),
        [0.3, -0.43, -0.21, 0.24][i] + 0.055 * Math.sin(time * 0.21 + i),
        "ZXY",
      );
      // Keep the handle below the quote even when orbiting to the rear.
      band.quaternion.premultiply(view);
      const u = band.material.uniforms;
      u.uTime.value = time;
      u.uStrength.value = (i === 0 ? 0.96 : i === 3 ? (focus !== null ? 1 : body.hover) : 0.58) * (1 - body.dim);
    });
  }
  dispose() {
    this.geometry.dispose();
    for (const band of this.bands) {
      band.removeFromParent();
      band.material.dispose();
    }
  }
}
