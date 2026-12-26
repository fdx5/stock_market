// Constructed materials only. No building photograph is sampled by this shader.
// Windows and joints are antialiased with pixel derivatives; distant features
// converge to their area coverage instead of shimmering or reducing resolution.
export const BUILDING_APPEARANCE_WGSL = /* wgsl */`{
  let f = bitcast<vec4f>(in.vs.facade);
  let kind = floor((f.x % 32.0) / 8.0);
  let finish = f.x % 8.0;
  let variant = floor(f.y % 8.0);
  let buildingSeed = fract(f.y) * 8192.0;
  let windowLayout = floor(f.y / 8.0);
  let q = fract(in.uv);
  let uvPixel = fwidth(in.uv);
  let footprint = max(uvPixel, vec2f(0.0001));
  let distant = smoothstep(0.15, 0.7, max(footprint.x, footprint.y));
  let up = smoothstep(0.5, 0.8, abs(in.N.y));
  let plain = select(1.0, 0.0, f.x < 32.0) + up;
  var paint = in.color.rgb;
  var rough = select(0.82, 0.9, up > 0.5);
  var metal = 0.0;
  // Relief in metres, transformed into a surface gradient below. Physical
  // joint widths and shading fade together once a joint is sub-pixel.
  var relief = 0.0;
  if (up < 0.5 && finish > 0.5 && finish < 1.5) {
    let brickScale = vec2f(f.z / 0.24, f.w / 0.075);
    let brickUV = in.uv * brickScale;
    let row = floor(brickUV.y);
    let brick = fract(brickUV + vec2f((row % 2.0) * 0.5, 0.0));
    let aa = max(uvPixel * brickScale, vec2f(0.001));
    let edge = min(brick, 1.0 - brick);
    let joint = 1.0 - smoothstep(0.025 - aa.x, 0.025 + aa.x, edge.x) * smoothstep(0.055 - aa.y, 0.055 + aa.y, edge.y);
    let visibility = 1.0 - smoothstep(0.2, 0.7, max(aa.x, aa.y));
    paint = mix(paint, vec3f(0.38, 0.36, 0.32), joint * visibility * 0.5);
    let clay = fract(sin(dot(floor(brickUV+vec2f((row%2.0)*0.5,0.0)),vec2f(36.7,91.4))+buildingSeed)*3141.59);
    paint *= 1.0 + (clay-0.5)*0.21*visibility*(1.0-joint);
    relief = ((clay-0.5)*0.002 - joint*0.005)*visibility;
    rough = 0.92;
  } else if (up < 0.5 && finish > 1.5 && finish < 3.5) {
    let panelScale = vec2f(f.z / select(1.2, 0.65, finish > 2.5), f.w);
    let panelUV = in.uv * panelScale;
    let panel = fract(panelUV);
    let aa = max(uvPixel * panelScale, vec2f(0.001));
    let edge = min(panel, 1.0 - panel);
    let joint = 1.0 - smoothstep(0.007 - aa.x, 0.007 + aa.x, edge.x) * smoothstep(0.007 - aa.y, 0.007 + aa.y, edge.y);
    paint *= 1.0 - joint * 0.22 * (1.0 - smoothstep(0.25, 0.8, max(aa.x, aa.y)));
    relief = -0.007*joint*(1.0-smoothstep(0.045,0.2,max(aa.x,aa.y)));
    rough = select(0.6, 0.32, finish > 2.5);
    metal = select(0.0, 0.62, finish > 2.5);
  }
  // Painted concrete and blank service walls share the same mineral
  // texture. Work in metres so a change of bay spacing cannot stretch it.
  // Use a world tangent on blank faces with collapsed/unmapped UVs.
  let wallM = vec2f(dot(in.P.xz,vec2f(-in.N.z,in.N.x)),in.P.y);
  let wallPixel = max(fwidth(wallM),vec2f(0.0001));
  let wallDetail = 1.0-smoothstep(0.18,0.86,max(wallPixel.x,wallPixel.y));
  if (up < 0.5 && finish < 0.5 && wallDetail > 0.0) {
    let metres = wallM + vec2f(buildingSeed*0.014,0.0);
    let wash = skyNoise(metres*vec2f(0.64,0.115));
    let lime = skyNoise(metres*0.23+vec2f(2.3,5.1));
    let damp = smoothstep(0.42,0.95,wash)*smoothstep(0.25,0.9,lime);
    let fine = 1.0-smoothstep(0.045,0.23,max(wallPixel.x,wallPixel.y));
    var pores = 0.0;
    if (fine>0.0) {
      pores = (skyNoise(metres*vec2f(4.4,3.7))-0.5)*fine;
    }
    // Subtle formwork seams, without implying extra floors or openings.
    let jointPitch = vec2f(2.4,max(2.4,f.w));
    let jointUV = vec2f(metres.x,in.uv.y*f.w);
    let seamM = abs(fract(jointUV/jointPitch+0.5)-0.5)*jointPitch;
    let seal = (1.0-smoothstep(vec2f(0.008)-wallPixel,vec2f(0.008)+wallPixel,seamM))
      * min(vec2f(1.0),vec2f(0.017)/wallPixel);
    let cut = max(seal.x,seal.y);
    paint *= 1.0 + wallDetail*((lime-0.5)*0.14+(wash-0.5)*0.09 + pores*0.14 - damp*0.12 - cut*0.38);
    rough = clamp(rough+wallDetail*(pores*0.2-damp*0.13),0.40,0.97);
    relief += wallDetail*(pores*0.003-cut*0.006);
  }
  // Evaluate gradients before the normal-dependent roof branch.
  let roofFootprint = max(fwidth(in.P.xz / 6.0), vec2f(0.001));
  if (up > 0.5) {
    // Roof slabs: waterproofing laid in sheets (6 m, world-aligned: a surveyed roof's uv is flat),
    // each sheet its own shade of weathering, the laps between them darker. Antialiased like the
    // joints; beyond a few pixels a sheet keeps only its shade.
    let ruv = in.P.xz / 6.0;
    let sheet = floor(ruv);
    let rf = fract(ruv);
    let raa = roofFootprint;
    let redge = min(rf, 1.0 - rf);
    let lap = 1.0 - smoothstep(0.012 - raa.x, 0.012 + raa.x, redge.x) * smoothstep(0.012 - raa.y, 0.012 + raa.y, redge.y);
    let shade = fract(sin(dot(sheet, vec2f(12.9898, 78.233)) + buildingSeed) * 43758.5453);
    let roofTone = skyNoise(in.P.xz * 0.37 + vec2f(3.4,6.1));
    let worn = smoothstep(0.52,0.87,roofTone) * (1.0-smoothstep(0.07,0.26,max(raa.x,raa.y)));
    let roofWear = smoothstep(0.38,0.59,skyNoise(in.P.xz*1.23+buildingSeed*0.003)) * worn;
    rough = 0.74 + roofTone * 0.2 - 0.16*roofWear;
    paint *= (0.84 + roofTone * 0.28) * (1.0-0.24*roofWear);
    relief = lap * 0.004 * (1.0-smoothstep(0.03,0.15,max(raa.x,raa.y)));
    paint *= (0.9 + 0.14 * shade) * (1.0 - lap * 0.2 * (1.0 - smoothstep(0.25, 0.8, max(raa.x, raa.y))));
  }
  var width = select(0.31, 0.36, kind < 0.5);
  var height = select(0.27, 0.31, kind < 0.5);
  width += (variant % 3.0 - 1.0) * 0.035;
  height += (floor(variant / 3.0) - 1.0) * 0.025;
  if (finish > 3.5) { width = 0.475; height = select(0.405, 0.44, variant % 2.0 > 0.5); }
  if (kind > 1.5 && kind < 2.5 && in.uv.y < 1.0) { width = 0.44; height = 0.4; }
  var centre = vec2f(0.5, 0.49);
  var openings = 1.0;
  var coverage = 1.0;
  if (windowLayout > 0.5 && windowLayout < 1.5) {
    // Punched windows: solid masonry/panel wall around a smaller opening.
    width = 0.19 + (variant % 3.0 - 1.0) * 0.025; height = 0.26; centre.y = 0.54;
  } else if (windowLayout > 1.5 && windowLayout < 2.5) {
    // Two narrow windows per bay, separated by an opaque wall pier.
    width = 0.105; height = 0.245 + (variant % 2.0) * 0.025;
    centre = vec2f(select(0.27, 0.73, q.x > 0.5), 0.54); coverage = 2.0;
  } else if (windowLayout > 2.5 && windowLayout < 3.5) {
    // A horizontal ribbon with substantial opaque sill and spandrel bands.
    width = 0.46; height = 0.13 + (variant % 3.0) * 0.015; centre.y = 0.61;
  } else if (windowLayout > 3.5) {
    // Aligned window columns with a blank bay between them.
    width = 0.23; height = 0.29; centre.y = 0.54; coverage = 0.5;
    openings = select(1.0, 0.0, fract((floor(in.uv.x) + variant) * 0.5) > 0.25);
  }
  // Street-level shopfronts and the lobby of an office use a single
  // continuous transom, stone piers and a recessed pane. Never cut a
  // service wall, a roof band or a basement. Upper floors keep their
  // independent structural opening layout.
  let shop = kind > 1.5 && kind < 2.5;
  let officeWall = kind > 2.5;
  let business = (shop || officeWall) && plain < .5;
  let lobby = business && in.uv.y >= 0. && in.uv.y < 1.;
  let bayNumber = floor(in.uv.x);
  let bayGroup = floor((bayNumber+variant)/3.);
  let sectionTone = fract(sin(bayGroup*73.15+buildingSeed)*4827.4);
  let closeBlock = 1.0-smoothstep(.09,.55,max(footprint.x,footprint.y));
  if (business) {
    let stone = select(vec3f(.24,.208,.179),vec3f(.16,.189,.214),variant>3.5);
    let column = 1.-smoothstep(.043-footprint.x,.043+footprint.x,min(q.x,1.-q.x));
    let rib = smoothstep(.515,.77,sectionTone) * select(.28,.8,shop);
    paint = mix(paint,stone,closeBlock*(.28*column+rib*.45));
    if (lobby) {
      width = select(.445,.472,officeWall);
      height = .339;
      centre = vec2f(.5,.404);
      openings=1.;coverage=1.;
      let baseStone = mix(stone*.56,stone*1.45,sectionTone);
      let metalStrip = 1.-smoothstep(.013-footprint.y,.013+footprint.y,abs(q.y-.768));
      let fascia = smoothstep(.774-footprint.y,.774+footprint.y,q.y);
      let anodised = mix(vec3f(.055,.084,.103),vec3f(.274,.15,.089),smoothstep(.44,.53,sectionTone));
      paint=mix(baseStone,mix(anodised,baseStone,.65*column),fascia);
      paint=mix(paint,vec3f(.59,.57,.515),metalStrip*closeBlock);
      rough=mix(.51,.32,fascia);metal=.27*fascia;
    }
  }
  // Inferred apartment elevations: keep the same structural stacks from
  // floor to floor. Windowless faces and registered roof rooms are excluded.
  let housing = kind < 0.5 && plain < 0.5 && windowLayout < 0.5 && finish < 3.5;
  let stack = floor(fract((floor(in.uv.x)+variant)*0.25)*4.0);
  let loggia = housing && (stack < 0.5 || stack > 2.5);
  let utility = housing && stack == 2.0;
  let stackFade = 1.0-smoothstep(0.26,1.0,footprint.x);
  if (housing) {
    let apertureWidth = select(select(0.318,0.215,utility),0.456,loggia);
    let apertureHeight = select(select(0.285,0.23,utility),0.389,loggia);
    width = mix(width,apertureWidth,stackFade);
    height = mix(height,apertureHeight,stackFade);
    centre.y += select(select(0.025,0.094,utility),0.0,loggia)*stackFade;
    // Recessed groups of glazed bays, rendered piers and a darker base.
    let reveal = select(0.0,1.0,loggia)*stackFade;
    let base = 1.0-smoothstep(1.9-footprint.y,1.97+footprint.y,in.uv.y);
    let band = select(vec3f(0.52,0.57,0.61),vec3f(0.62,0.56,0.49),variant>3.5);
    paint *= mix(vec3f(1.0),band,0.86*reveal);
    paint *= mix(vec3f(1.0),vec3f(0.54,0.56,0.57),base);
    let lip = 1.0-smoothstep(0.028-footprint.y,0.028+footprint.y,abs(q.y-0.06));
    paint *= 1.0 + 0.67*lip*reveal*(1.0-distant);
  }
  // Project the eye and sunlight onto the inset pane in metres. Use the
  // actual UV derivative to keep reversed/corner walls consistent.
  // Recover the signed wall tangent, including reversed UV islands.
  let dxP = dpdx(in.P); let dyP = dpdy(in.P);
  let jacobian = dot(cross(dxP,dyP),in.N);
  let orient = select(-1.0, 1.0, jacobian >= 0.0);
  let reliefGrad = cross(dyP,in.N)*dpdx(relief) + cross(in.N,dxP)*dpdy(relief);
  let perturb = reliefGrad * orient / max(abs(jacobian),0.000001);
  let grad = (cross(dyP, in.N) * dpdx(in.uv.x) + cross(in.N, dxP) * dpdy(in.uv.x)) * orient;
  let edge = abs(q - centre);
  let box = (1.0 - smoothstep(width - footprint.x, width + footprint.x, edge.x)) * (1.0 - smoothstep(height - footprint.y, height + footprint.y, edge.y)) * openings;
  let frameWidth = select(0.012, 0.022, finish < 3.5);
  let inner = (1.0 - smoothstep(width - frameWidth - footprint.x, width - frameWidth + footprint.x, edge.x)) * (1.0 - smoothstep(height - frameWidth - footprint.y, height - frameWidth + footprint.y, edge.y)) * openings;
  let split = select(0.5, 0.333, variant % 3.0 > 1.5);
  let splitAt = select(split, centre.x + (split - 0.5) * width * 2.0, windowLayout > 0.5);
  let mullion = smoothstep(0.008 - footprint.x, 0.008 + footprint.x, abs(q.x - splitAt));
  var pane = inner * mullion;
  var pocket = 0.0;
  var paneShade = 1.0;
  var paneUV = q;
  var interiorLight = vec3f(1.0);
  var skyFacing = 0.0;
  let solidWall = clamp(1.0 - plain, 0.0, 1.0);
  let resolved = (1.0 - smoothstep(0.055, 0.23, max(footprint.x, footprint.y))) * solidWall;
  if (resolved * box > 0.0) {
    let U = normalize(grad + vec3f(1e-8));
    let V = normalize(vec3f(0.0, 1.0, 1e-8) - in.N * in.N.y);
    let eye = normalize(frame.cameraPos - in.P);
    skyFacing = smoothstep(-0.09,0.32,reflect(-eye,in.N).y);
    let depth = select(select(select(0.135, 0.26, loggia), 0.045, finish > 3.5), .315, lobby) * resolved / max(f.zw, vec2f(0.5));
    paneUV -= vec2f(dot(eye,U), dot(eye,V)) * depth / max(dot(eye,in.N), 0.16);
    let aperture = vec2f(width,height);
    let edgeBack = aperture - abs(paneUV - centre);
    let clear = smoothstep(-footprint, footprint, edgeBack);
    let inside = smoothstep(-footprint, footprint, edgeBack - frameWidth);
    var bar = smoothstep(0.008 - footprint.x, 0.008 + footprint.x, abs(paneUV.x - splitAt));
    if (lobby) {
      let upper = abs(paneUV.y - .585);
      let transom = smoothstep(.013-footprint.y,.013+footprint.y,upper);
      let doorSeam = abs(abs(paneUV.x-.5)-.24);
      let uprights = smoothstep(.012-footprint.x,.012+footprint.x,doorSeam);
      bar = transom*select(bar,uprights,sectionTone>.38);
    }
    if (loggia) {
      let sideBar = abs(abs(paneUV.x - centre.x)-width*0.52);
      bar = smoothstep(0.013-footprint.x,0.013+footprint.x,sideBar);
    }
    // A slim casement rail is visible only on tall, framed openings.
    // Unlike the outer opening it moves with the recessed glass plane.
    let railY = centre.y - height * 0.45;
    let railHalf = 0.022 / max(f.w,0.5);
    let rail = (1.0 - smoothstep(railHalf-footprint.y,railHalf+footprint.y,abs(paneUV.y-railY)))
      * (1.0-smoothstep(railHalf,railHalf*4.0,footprint.y))
      * select(0.0,1.0,kind<1.5 && height*f.w>0.69 && finish<3.5);
    pane = mix(pane, box * inside.x * inside.y * bar * (1.0-rail), resolved);
    pocket = box * (1.0 - clear.x * clear.y) * resolved;
    let sun = frame.sunDir;
    let ray = paneUV + vec2f(dot(sun,U), dot(sun,V)) * depth / max(dot(sun,in.N),0.12);
    let sunEdge = aperture - abs(ray - centre);
    let direct = smoothstep(-footprint, footprint + 0.012, sunEdge);
    let occluded = 1.0 - direct.x * direct.y;
    paneShade -= resolved * (0.18 * (1.0 - smoothstep(0.0, 0.09, min(edgeBack.x,edgeBack.y))) +
      0.34 * occluded * smoothstep(0.0, 0.2, dot(in.N,sun)) * smoothstep(0.0,0.15,sun.y));
    // Intersect a room in metric bay space. The side walls and floor move
    // behind the stationary glass with the viewing angle. This is an optical
    // material only and never alters the measured shell or apartment plan.
    if (pane * resolved > 0.01) {
      let local = (paneUV - centre) * f.zw;
      let rayIn = -vec2f(dot(eye,U),dot(eye,V)) / max(dot(eye,in.N),0.12);
      let extent = max(aperture*f.zw + vec2f(0.35,0.44), vec2f(0.6));
      let sideT = (extent - sign(rayIn)*local) / max(abs(rayIn),vec2f(0.001));
      let roomDepth = clamp(f.z*1.1,2.1,4.5);
      let travel = min(roomDepth,min(sideT.x,sideT.y));
      let corner = abs(local + travel*rayIn)/extent;
      let soft = 0.05 + 1.5*max(footprint.x,footprint.y);
      let edges = smoothstep(vec2f(1.0-soft),vec2f(1.0+soft),corner);
      let hitsSide = 1.0-smoothstep(roomDepth-soft,roomDepth+soft,min(sideT.x,sideT.y));
      let horizontal = select(vec3f(1.1,1.08,1.02),vec3f(0.46,0.38,0.31),rayIn.y<0.0);
      let walls = mix(vec3f(0.81,0.85,0.89),horizontal,smoothstep(-soft,soft,sideT.x-sideT.y));
      let ambient = mix(vec3f(0.52,0.57,0.62),walls,hitsSide) * (1.0 - 0.37 * edges.x*edges.y);
      interiorLight = mix(vec3f(1.0),ambient,resolved);
    }
  }
  // Far off, each axis box-filtered over the pixel's footprint (the exact share of the pixel the
  // windows cover across, and up): a row of windows stays a row as long as the floors are wider
  // than a pixel, and only an axis that is truly below a pixel averages out. (A single average
  // for both axes turned every tower beyond a few hundred metres into one flat grey.)
  let hx = max(footprint.x * 0.5, 0.0001);
  let hy = max(footprint.y * 0.5, 0.0001);
  let x0 = in.uv.x - hx; let x1 = in.uv.x + hx;
  let y0 = in.uv.y - hy; let y1 = in.uv.y + hy;
  let w2 = 2.0 * width; let h2 = 2.0 * height;
  var ax = centre.x - width;
  if (coverage > 1.5) { ax = 0.27 - width; }
  var fx = ((floor(x1) * w2 + clamp(fract(x1) - ax, 0.0, w2)) - (floor(x0) * w2 + clamp(fract(x0) - ax, 0.0, w2))) / (2.0 * hx);
  if (coverage > 1.5) {
    let bx = 0.73 - width;
    fx += ((floor(x1) * w2 + clamp(fract(x1) - bx, 0.0, w2)) - (floor(x0) * w2 + clamp(fract(x0) - bx, 0.0, w2))) / (2.0 * hx);
  }
  let ay = centre.y - height;
  let fy = ((floor(y1) * h2 + clamp(fract(y1) - ay, 0.0, h2)) - (floor(y0) * h2 + clamp(fract(y0) - ay, 0.0, h2))) / (2.0 * hy);
  // (spaced columns: every other bay blank — half the share across once a bay is under a pixel)
  let spaced = select(1.0, mix(openings, 0.5, smoothstep(0.3, 0.9, footprint.x)), windowLayout > 3.5);
  let area = clamp(fx, 0.0, 1.0) * clamp(fy, 0.0, 1.0) * 0.91 * spaced;
  let glazing = mix(pane, area, distant) * clamp(1.0 - plain, 0.0, 1.0);
  let frameMask = (box - pane) * (1.0 - distant) * clamp(1.0 - plain, 0.0, 1.0);
  let framePaint = select(vec3f(0.54, 0.55, 0.54), vec3f(0.16, 0.18, 0.19), variant % 2.0 > 0.5);
  let trim = clamp(frameMask - pocket, 0.0, 1.0);
  paint = mix(paint * (1.0 - pocket * 0.46), framePaint * paneShade, trim);
  rough = mix(rough, 0.36, trim);
  metal = mix(metal, 0.32, trim);
  var glass = mix(vec3f(0.035, 0.065, 0.085), vec3f(0.09, 0.14, 0.18), variant / 7.0);
  if (business) {
    let tint = select(vec3f(.068,.143,.158),vec3f(.104,.146,.192),variant>3.);
    glass=mix(glass,tint,select(.72,.43,lobby));
  }
  var glassRough = 0.16;
  var glassSpec = 1.35;
  // Wear and life (11-15, "실사처럼"): what makes a facade read as built and lived in, not drawn —
  // rain run-off under each sill, the base's grime, each bay's render a shade apart, the floor
  // slabs' line; panes that each reflect a little differently, some behind blinds or curtains.
  // All from the building's own uv and seed (no texture, no draw); faded out with distance, so a
  // far facade keeps its exact average (no shimmer).
  let nearBy = 1.0 - distant;
  let wallShare = clamp(1.0 - plain, 0.0, 1.0);
  // (the base: a darker plinth over the lowest half floor, at every distance — it is larger than a pixel)
  let grime = (1.0 - smoothstep(0.0, 0.55, in.uv.y)) * wallShare;
  paint *= 1.0 - 0.16 * grime;
  if (nearBy * wallShare > 0.01) {
    let bay = floor(in.uv);
    let tone = fract(sin(dot(bay, vec2f(127.1, 311.7)) + buildingSeed * 0.37) * 43758.5453);
    let life = fract(sin(dot(bay, vec2f(269.5, 183.3)) + buildingSeed * 0.71) * 24634.6345);
    // each bay's render a shade apart (a facade repainted, weathered unevenly)
    paint *= 1.0 + (tone - 0.5) * 0.07 * nearBy * wallShare;
    // rain run-off: a stain under the sill, the window's width, fading down the wall
    let sill = centre.y - height;
    let underSill = (1.0 - smoothstep(width * 0.85, width * 1.05, abs(q.x - centre.x))) * smoothstep(0.0, sill, q.y) * step(q.y, sill);
    paint *= 1.0 - underSill * (0.05 + 0.1 * tone) * nearBy * wallShare * openings * (1.0 - up);
    // the floor slab's line, where each storey meets the next
    let slab = 1.0 - smoothstep(0.02, 0.05 + footprint.y, min(q.y, 1.0 - q.y));
    paint *= 1.0 - slab * 0.07 * nearBy * wallShare * (1.0 - up);
    // panes: each its own reflection (tint, sharpness) — and blinds or curtains drawn part way in some
    glass *= (0.82 + 0.36 * life) * interiorLight;
    glassRough = mix(0.16, 0.06 + 0.2 * tone, nearBy);
    let blindDown = select(0.0, 0.25 + 0.6 * fract(life * 7.31), life > 0.58 && !lobby);
    let paneTop = centre.y + height;
    let blindEdge = paneTop - blindDown * 2.0 * height;
    let blind = smoothstep(blindEdge - footprint.y, blindEdge + footprint.y, paneUV.y) * step(0.001, blindDown) * nearBy;
    let blindColour = select(vec3f(0.42, 0.39, 0.33), vec3f(0.30, 0.31, 0.32), tone > 0.6);
    // Folded blinds behind the pane, band-limited in storey coordinates.
    let slats = 1.0 - smoothstep(0.18,0.55,footprint.y*f.w*12.0);
    let fold = 1.0 + 0.13*cos((paneUV.y-blindEdge)*f.w*75.398)*slats;
    glass = mix(glass, blindColour*fold, blind * 0.55);
    glassRough = mix(glassRough, 0.55, blind * 0.6);
    glassSpec = mix(glassSpec, 0.9, blind * 0.6);
    // Slightly bowed panes break the perfectly mirrored reflection of a
    // whole tower. Suppress the perturbation before a bay becomes subpixel.
    let bow = (paneUV.x - centre.x) * (0.028 + 0.023 * tone);
    s.normal = normalize(s.normal + vec3f(in.N.z * bow, (life - 0.5) * 0.021, -in.N.x * bow) * glazing * resolved);
    if (resolved > 0.0 && glazing > 0.0) {
      // Curtains sit behind the glass. Vary the drawn width and pleat
      // phase per household, while keeping the mullions in front.
      let draw = clamp((0.68-life)*1.32,0.0,0.83);
      let clothX = paneUV.x-centre.x+(tone-0.5)*width*0.26;
      let gap = width*(1.0-draw);
      let textile = smoothstep(gap-footprint.x,gap+footprint.x,abs(clothX))
        * select(0.0,1.0,kind<1.5 && life<0.56) * resolved;
      let folds = cos(clothX*f.z*39.27+tone*4.0)*(1.0-smoothstep(0.025,0.087,footprint.x*f.z));
      let linen = mix(vec3f(0.41,0.33,0.25),vec3f(0.43,0.47,0.48),tone);
      glass = mix(glass,linen*(0.64+0.19*folds)*interiorLight,textile);
      let viewDir = normalize(frame.cameraPos-in.P);
      let grazing = 1.0-clamp(dot(viewDir,s.normal),0.0,1.0);
      let reflected = reflect(-viewDir,s.normal);
      let skyWeight = smoothstep(-0.22,0.19,reflected.y);
      let cool = mix(vec3f(.045,.066,.071),vec3f(.22,.36,.48),skyWeight);
      glass = mix(glass,cool,(0.12+0.46*grazing*grazing)*resolved);
      glassSpec *= 1.0+0.55*grazing*resolved;
    }
    glass *= paneShade;
    glassSpec *= (0.65 + 0.35 * paneShade) * (1.0 + 0.38 * skyFacing * resolved);
    // The exterior pane reflects even when a blind is down behind it.
    // Keep the tinted transmission and reflected double-glass response
    // separate, including the thin, dark gasket around the glazing.
    if (glazing * resolved > .01) {
      let coat = select(.48, .91, finish > 3.5 || officeWall);
      let glassEdge = (vec2f(width,height)-abs(paneUV-centre)-frameWidth)*f.zw;
      let span = footprint*f.zw;
      let gasket = (1.-smoothstep(vec2f(.019)-span,vec2f(.019)+span,glassEdge))*min(vec2f(1.),.034/span);
      let rubber = max(gasket.x,gasket.y)*resolved;
      glass *= mix(vec3f(1.),vec3f(.72,.82,.87),coat*resolved)*(1.-.76*rubber);
      glassRough = mix(glassRough,.095+.055*tone,coat*resolved);
      glassSpec = mix(glassSpec,1.85+.51*sectionTone,coat*resolved)*(1.-.74*rubber);
    }
    // Vary the finish of rendered walls at damp sill edges. Glazing and
    // factory-coated cladding keep their own BRDF.
    if (finish < 0.5 && resolved>0.0) {
      // A thin projecting drip edge shades the render immediately beneath
      // it. Direction and length follow the actual sun and wall normal.
      let sunUp = max(0.0,frame.sunDir.y);
      let front = dot(in.N,frame.sunDir);
      let shadowM = clamp(0.085*sunUp/max(front,0.12),0.0,0.38);
      let below = (sill-q.y)*f.w;
      let penumbra = footprint.y*f.w+0.012;
      let ledge = smoothstep(-penumbra,penumbra,below)
        * (1.0-smoothstep(shadowM-penumbra,shadowM+penumbra,below))
        * (1.0-smoothstep(width-footprint.x,width+footprint.x,edge.x));
      let darken = ledge*smoothstep(0.02,0.3,front)*smoothstep(0.02,0.3,sunUp);
      paint *= 1.0-0.30*darken*openings*resolved*(1.0-trim);
    }
  }
  // Exterior safety rails sit in front of the recessed glass. Work
  // in metres on the outer wall, before the perspective offset into
  // the room. Integrate thin bars as their spacing falls below a pixel.
  var railing = 0.0;
  if (loggia && resolved*box > 0.0) {
    let u = (q.x-centre.x)*f.z;
    let y = (q.y-centre.y+height)*f.w;
    let pixel = footprint*f.zw;
    let tube = abs(y-0.97);
    let cap = (1.0-smoothstep(.023-pixel.y,.023+pixel.y,tube))*min(1.0,.05/pixel.y);
    let metalX = abs(fract(u/.129+.5)-.5)*.129;
    let bars = (1.0-smoothstep(.007-pixel.x,.007+pixel.x,metalX))*min(1.0,.015/pixel.x);
    let screen = mix(bars,0.11,smoothstep(.023,.072,pixel.x));
    let fence = smoothstep(.04-pixel.y,.04+pixel.y,y)*(1.0-smoothstep(.97-pixel.y,.97+pixel.y,y));
    railing = clamp(max(cap,screen*fence)*box*resolved,0.0,1.0);
  }
  // A folded coping shares the building pipeline. Its source colour and
  // brushed finish must survive the roof membrane and wall weathering code.
  let coping = f.x >= 64. && f.x < 96.;
  // Structural end walls and service enclosures keep their measured faces.
  // In particular neither admits a lit room or an apartment window.
  if (f.x >= 32. && !coping && up < .5) {
    let heightM = in.uv.y * f.w;
    let alongM = wallM.x + buildingSeed*.021;
    let edgeM = max(wallPixel,vec2f(.002));
    let streak = skyNoise(vec2f(alongM*1.17,heightM*.17));
    let castM = vec2f(alongM,heightM);
    let cellM = vec2f(2.4,max(2.7,f.w));
    let lineM = abs(fract(castM/cellM+.5)-.5)*cellM;
    let recess = (1.-smoothstep(vec2f(.014)-edgeM,vec2f(.014)+edgeM,lineM))*min(vec2f(1.),.047/edgeM);
    let rib = max(recess.x,recess.y);
    let streakMask=smoothstep(.46,.93,streak);
    paint *= (1.-.37*rib)*(1.-.115*streakMask);
    if(f.x < 64. && kind < .5){
      // Low plinth and a continuous band around a small group of floors.
      let plinth=1.-smoothstep(2.88-edgeM.y,2.88+edgeM.y,heightM);
      let breakAt=3.+floor(variant*.53);
      let belt=1.-smoothstep(.46-footprint.y,.46+footprint.y,abs(in.uv.y-breakAt));
      let tint=mix(vec3f(.38,.40,.43),vec3f(.54,.45,.33),fract(variant*.31));
      paint*=mix(vec3f(1.),tint,max(plinth,.47*belt));
    }
    if(f.x >= 96.){
      // Height is relative to the roof deck, not the ground floor.
      // Weatherproof louvres are opaque. Their blades converge to
      // an area average before the 9 cm spacing becomes subpixel.
      let edge=abs(vec2f(fract(alongM/4.8)*4.8-2.4,heightM-2.08));
      let casing=1.-smoothstep(vec2f(.78,.26)-edgeM,vec2f(.78,.26)+edgeM,edge);
      let opening=1.-smoothstep(vec2f(.73,.21)-edgeM,vec2f(.73,.21)+edgeM,edge);
      let vanes=.5+.5*cos(heightM*69.81317)*(1.-smoothstep(.017,.049,edgeM.y));
      let grille=opening.x*opening.y;
      let trimMask=casing.x*casing.y;
      let zinc=vec3f(.30,.32,.34);
      paint=mix(paint,zinc,trimMask);
      paint=mix(paint,zinc*(.42+.58*vanes),grille);
      rough=mix(rough,.53,trimMask);metal=mix(metal,.46,trimMask);
    }
  }
  if (coping) {
    let gap = abs(fract(in.uv.x/2.4+.5)-.5)*2.4;
    let joint = (1.-smoothstep(.009-footprint.x,.009+footprint.x,gap))*min(1.,.019/footprint.x);
    paint=in.color.rgb*(1.-.58*joint);
    rough=.36+.21*joint;metal=.62;
  }
  let bump = perturb * min(1.0,0.32*inverseSqrt(max(dot(perturb,perturb),1e-6)));
  s.normal = normalize(s.normal - bump*(1.0-glazing)*(1.0-trim)*select(1.,0.,coping));
  s.albedo = mix(paint, glass, glazing);
  s.roughness = mix(rough, glassRough, glazing);
  s.metalness = mix(metal, 0.0, glazing);
  s.specularIntensity = mix(0.6, glassSpec, glazing);
  let railFinish = select(vec3f(0.45,0.47,0.48),vec3f(0.15,0.17,0.18),variant>4.5);
  s.albedo = mix(s.albedo,railFinish,railing);
  s.roughness = mix(s.roughness,.34,railing);
  s.metalness = mix(s.metalness,.53,railing);
  s.alpha = 1.0;
  // Stable per-building, floor and room variation: no frame-dependent flicker,
  // repeated eight-building light map, extra lights, textures or draw calls.
  if (any(mat.emissive != vec3f(0.0))) {
  let cell = floor(in.uv);
  let building = fract(sin(buildingSeed * 1.71 + 3.7) * 43758.5453);
  let room = fract(sin(dot(cell, vec2f(12.9898, 78.233)) + buildingSeed) * 43758.5453);
  let floorLight = fract(sin(cell.y * 17.71 + buildingSeed * 2.3) * 15731.743);
  let suite = fract(sin(dot(floor(cell / vec2f(3.0, 2.0)), vec2f(39.73, 11.13)) + buildingSeed) * 27531.49);
  let office = select(0.0, 1.0, kind > 2.5);
  let occupancy = clamp(0.22 + building * 0.32 + office * 0.14 + (floorLight - 0.5) * 0.28 + (suite - 0.5) * 0.3, 0.12, 0.88);
  let occupied = mix(select(0.0, 1.0, room < occupancy), occupancy, distant);
  let temperature = fract(building * 2.7 + suite * 0.22 + room * 0.16);
  let warm = mix(vec3f(1.0, 0.51, 0.22), vec3f(1.0, 0.82, 0.58), smoothstep(0.0, 0.55, temperature));
  let tint = mix(warm, vec3f(0.70, 0.84, 1.0), smoothstep(0.55, 1.0, temperature));
  let brightness = (0.24 + building * 0.60 + office * 0.42) * (0.55 + floorLight * 0.50 + room * 0.38);
  s.emissive = mat.emissive * tint * glazing * occupied * brightness * interiorLight * (1.0-railing);
  }
}`;
