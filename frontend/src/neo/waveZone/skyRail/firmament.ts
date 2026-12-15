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
// Late sunlight behind the harbour. Apply the same extinction to the sky
// and its probe so the water, train and glazing all see the same horizon.
vec3 evening(vec3 sky, vec3 d){
  float strength = smoothstep(.18,.95,dusk)*(1.-cosmic)*(1.-blueHour*.81);
  if(strength<.001 || d.y<-.04) return sky;
  vec3 sun=normalize(vec3(-.78,.135,.63));
  float r=length(d-sun);
  float haze=exp(-abs(d.y-.064)*5.8);
  float horizonLight=smoothstep(-.012,.07,d.y);
  vec3 sunset=mix(vec3(1.,.30,.105),vec3(.99,.58,.28),smoothstep(.05,.16,d.y));
  float disc=1.-smoothstep(.019,.022,r);
  float halo=.28*exp(-r*3.5)+.77*exp(-r*15.)+.49*exp(-r*45.);
  vec3 c=sky*mix(vec3(1.),vec3(.47,.64,.96),smoothstep(.08,.52,d.y)*.74);
  if(d.y<.60){
    vec2 p=d.xz/(.19+d.y)+eye.xz*.000058;
    vec2 wind=vec2(clock*.00095,clock*.00022);
    vec2 curl=textureLod(noiseMap,p*.097+wind,0.).rg;
    float lines=textureLod(noiseMap,p*vec2(.18,.67)+wind+.28*curl,0.).r;
    float veil=smoothstep(.45,.76,lines*.74+curl.y*.37)*(1.-smoothstep(.12,.60,d.y));
    c=mix(c,vec3(.23,.095,.20)+sunset*(.28+halo),.45*veil);
    c+=sunset*smoothstep(.48,.86,lines)*veil*(.24+halo);
    disc*=1.-veil*.78;
  }
  c+=sunset*(.24*haze+halo)+vec3(4.,2.7,1.26)*disc;
  return mix(sky,c,strength*horizonLight);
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
  // Intersect the ray from the planet toward its star with the ring plane.
  float along=-dot(n,pole)/dot(sun,pole);
  float orbit=length(n+along*sun);
  float shade=smoothstep(1.16,1.26,orbit)*(1.-smoothstep(2.08,2.17,orbit))*
    smoothstep(.0,.08,along)*smoothstep(.015,.058,abs(orbit-1.78));
  pearl*=1.-shade*lit*.43;
  float latitude=abs(q.y);
  float polar=exp(-abs(latitude-.78-.022*sin(uv.x*75.))*61.);
  pearl+=vec3(.04,.77,.72)*polar*(1.-lit)*smoothstep(.02,.15,limb)*.36;
  vec3 c = sky + vec3(.28,.55,1.) * exp(-abs(r-1.)*14.) * rim * .55;
  float arc = smoothstep(1.18,1.21,rr) * (1. - smoothstep(2.08,2.17,rr));
  if (arc > 0.){
    float shadow = dot(rp,sun) < 0. ? smoothstep(.92,1.04,length(rp-sun*dot(sun,rp))) : 1.;
    // Map the full radial interval onto the atlas. Sampling rr directly
    // clamped almost the whole ring to the very last row.
    float lane = clamp((rr-1.18)/.99,0.,1.);
    float sediment = textureLod(nacre, vec2(.6, lane), 1.).r;
    float spacing = textureLod(nacre,vec2(.18,fract(lane*3.8)),2.).g;
    sediment *= .62+.64*spacing;
    float bands = clamp(.15+.88*sediment+.087*cos(rr*164.)+.06*sin(rr*470.),.04,.97);
    bands *= mix(.46,1.,smoothstep(.002,.025,abs(rr-1.91)));
    arc *= bands * smoothstep(.018,.036,abs(rr-1.78)) * smoothstep(.003,.012,abs(rr-1.45));
    vec3 ice = mix(vec3(1.24,.77,.45), vec3(.36,.57,.96),smoothstep(1.25,2.14,rr));
    vec3 ring = ice * (.06 + shadow * sediment * .93);
    c = mix(c,ring,arc);
    if(t < b - radius*limb) pearl = mix(pearl,ring,arc);
  }
  return mix(sky,mix(c,pearl,1.-smoothstep(.994,1.003,r)),cosmic);
}
`;
