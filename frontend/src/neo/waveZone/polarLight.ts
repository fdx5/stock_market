// Direction-space radiance shared by the lounge, the rail sky and both
// reflections. Filtering the two noise lookups also softens unresolved
// fibres on moving water without blurring the silhouette of the waves.
export const polarLight = `
vec3 polarRibbon(sampler2D atlas, vec3 d, float t) {
  float a = atan(d.x, -d.z);
  float mask = smoothstep(.055,.24,d.y) * (1. - smoothstep(1.10,1.74,abs(a)));
  float drift = sin(3.4*a + .17*t);
  float fold = a + .123*sin(5.7*a + .085*t) + .038*sin(13.*a - .11*t + drift);
  float beam = fold - d.y*(.22 + .19*a + .065*drift);
  vec3 threads = texture(atlas, vec2(beam*.83 - .005*t, .34 + .002*t)).rgb;
  vec3 fine = texture(atlas, vec2(beam*2.32 + .009*t, .73 + .003*t)).rgb;

  // Two curtains slide past one another. The lower edge is thin and
  // bright, the upper ends diffuse into violet at different heights.
  float hem = .308 + .088*sin(3.9*fold+.32+.45*drift)
                   + .048*sin(8.2*fold+.074*t) + .032*(threads.b-.5);
  float h = d.y - hem;
  float behind = h + .056 + .061*sin(5.2*a - .128*t + threads.g);
  float core = smoothstep(-.019,.014,h)*exp(-max(h,0.)*12.);
  float veil = smoothstep(-.095,.048,h)*exp(-max(h,0.)*5.8);
  float echo = smoothstep(-.012,.009,behind)*exp(-max(behind,0.)*19.);
  float energy = (.39 + 1.32*threads.b*threads.b + .28*threads.g)
               * (.76 + .24*sin(7.*fold+.23*t));
  float strands = .32 + 2.46*fine.g*fine.g + .38*fine.b;
  vec3 lower = mix(vec3(.014,.70,.39),vec3(.021,.47,.85),.48+.45*drift);
  vec3 upper = mix(vec3(.16,.052,.60),vec3(.58,.065,.42),threads.r);
  vec3 light = mix(lower,upper,smoothstep(.01,.14,h)) * core * strands;
  light += (.38*upper + .09*lower) * veil * (.5+fine.r);
  light += mix(vec3(.028,.47,.47),vec3(.54,.088,.36),threads.g)
         * echo * (.24 + fine.b*fine.b) * (.45+.55*threads.r);
  return mask * energy * light;
}
`;
