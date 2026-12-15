/** The sky and the specular probe share the same two periodic maps and lighting.
 * The eye sees the underside of the rings, with a narrow lane in the planet's shadow. */
export const firmament = `
uniform sampler2D shoal, nacre;
vec3 stardust(vec3 d){
  float latitude = asin(clamp(d.y, -1., 1.));
  float a = atan(d.x, -d.z);
  float u = a * .15915494 + .52 + clock * .00013;
  float v = .5 + (latitude - .55 - .21 * sin(2. * a + .65)) * .82;
  vec3 s = textureGrad(shoal, vec2(u, v), dFdx(d.xy) * .36, dFdy(d.xy) * .36).rgb;
  float veil = smoothstep(.055, .37, d.y) * (1. - smoothstep(.82, 1., d.y));
  vec3 colour = mix(vec3(.18,.56,.96),vec3(1.,.51,.25),dusk);
  return s * s * veil * mix(colour * (.32 + .46 * aurora), vec3(1.4,.82,1.35), cosmic);
}
vec3 giant(vec3 sky, vec3 d){
  vec3 center = normalize(vec3(.96,.428,.24));
  float b = dot(d, center);
  if (b < .76 || cosmic < .001) return sky;
  const float radius = .247;
  vec3 pole = normalize(vec3(-.18,.94,.39));
  vec3 sun = normalize(vec3(-.48,.56,-.76));
  float plane = dot(d,pole);
  float t = dot(center,pole) / max(.0001, plane);
  vec3 rp = (t*d-center)/radius;
  float rr = length(rp);
  vec3 perp = (d*b - center) / radius;
  float r = length(perp);
  float limb = sqrt(max(0., 1. - r*r));
  vec3 n = perp - d * limb;
  vec3 east = normalize(cross(pole, center));
  vec3 q = vec3(dot(n,east),dot(n,pole),dot(n,cross(pole,east)));
  vec2 uv = vec2(.48 + atan(q.x, q.z) * .15915494 + .006 * q.y + .00055 * clock,
                 .5 + asin(clamp(q.y,-1.,1.)) * .31830989);
  vec3 belts = textureLod(nacre, uv, .2).rgb;
  float phase = dot(n,sun);
  float lit = smoothstep(-.12,.78,phase);
  vec3 pearl = belts * belts * (vec3(.075,.09,.19) + lit * vec3(2.35,1.95,1.55));
  pearl += vec3(.012,.017,.063);
  // Cool limb and a thin sunlit atmosphere, both outside and inside the disc.
  float rim = .13 + .87 * smoothstep(-.45,.75,phase);
  pearl += vec3(.46,.72,1.) * rim * pow(1. - limb, 2.4);
  vec3 c = sky + vec3(.28,.55,1.) * exp(-abs(r-1.)*14.) * rim * .55;
  float arc = smoothstep(1.18,1.21,rr) * (1. - smoothstep(2.08,2.17,rr));
  if (arc > 0.){
    float shadow = dot(rp,sun) < 0. ? smoothstep(.92,1.04,length(rp-sun*dot(sun,rp))) : 1.;
    float sediment = textureLod(nacre, vec2(.6, rr*.81), 1.).r;
    float bands = .34 + .60 * sediment + .065 * cos(rr*164.);
    arc *= bands * smoothstep(.018,.036,abs(rr-1.78)) * smoothstep(.003,.012,abs(rr-1.45));
    vec3 ice = mix(vec3(1.24,.77,.45), vec3(.36,.57,.96),smoothstep(1.25,2.14,rr));
    vec3 ring = ice * (.06 + shadow * sediment * .93);
    c = mix(c,ring,arc);
    if(t < b - radius*limb) pearl = mix(pearl,ring,arc);
  }
  return mix(sky,mix(c,pearl,1.-smoothstep(.994,1.003,r)),cosmic);
}
`;
