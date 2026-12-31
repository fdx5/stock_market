import { Uniform, type PerspectiveCamera } from "three";
import { BlendFunction, Effect, EffectAttribute } from "postprocessing";

// Short-range horizon occlusion for the room. The composer already has
// resolved depth, including the floor, so no second geometry pass is needed.
const fragment = /* glsl */ `
uniform mat4 unproject;

vec3 viewPoint(vec2 uv, float depth) {
  vec4 p=unproject*vec4(uv*2.-1.,depth*2.-1.,1.);
  return p.xyz/p.w;
}

vec3 neighbour(vec2 uv) {
  return viewPoint(uv,readDepth(uv));
}

// Use the neighbour on the same surface at a depth discontinuity. Taking
// a central difference across a silhouette would shade the empty background.
vec3 alongSurface(vec3 p, vec2 uv, vec2 axis) {
  vec3 forward=neighbour(uv+axis)-p;
  vec3 backward=p-neighbour(uv-axis);
  return abs(forward.z)<abs(backward.z) ? forward : backward;
}

void mainImage(const in vec4 inputColor, const in vec2 uv, const in float depth, out vec4 outputColor) {
  outputColor=inputColor;
  vec3 p=viewPoint(uv,depth);
  if (-p.z>17. || p.z>=0.) return;
  vec3 dx=alongSurface(p,uv,vec2(texelSize.x,0.));
  vec3 dy=alongSurface(p,uv,vec2(0.,texelSize.y));
  vec3 normal=normalize(cross(dx,dy));
  // A contact radius in metres projects to fewer pixels as we step back.
  // Use close, middle and outer taps along each of six directions.
  float spread=clamp(.19/(-p.z*unproject[1][1]*texelSize.y),3.,52.);
  vec2 axis=vec2(.942,.336);
  mat2 rotateStep=mat2(.5,.8660254,-.8660254,.5);
  float sum=0.;
  for (int i=0;i<6;i++) {
    float horizon=0.;
    for (int j=0;j<3;j++) {
      float radius=j==0 ? 1.6 : j==1 ? max(3.,spread*.32) : spread;
      vec2 sampleUV=uv+floor(axis*radius+.5)*texelSize;
      vec3 delta=neighbour(sampleUV)-p;
      float d2=dot(delta,delta);
      float cosine=dot(delta,normal)*inversesqrt(.000003+d2);
      float support=1.-smoothstep(.0016,.15,d2);
      horizon=max(horizon,(cosine-.065)*support);
    }
    sum+=horizon;
    axis=rotateStep*axis;
  }
  float energy=max(inputColor.r,max(inputColor.g,inputColor.b));
  float weight=(1.-smoothstep(.68,1.65,energy))*(1.-smoothstep(10.,17.,-p.z));
  outputColor.rgb*=exp(-.285*sum*weight);
}`;

export function contactShade(camera: PerspectiveCamera) {
  return new Effect("Lounge contact shadows",fragment,{
    attributes: EffectAttribute.DEPTH,
    blendFunction: BlendFunction.NORMAL,
    uniforms: new Map([["unproject",new Uniform(camera.projectionMatrixInverse)]]),
  });
}
