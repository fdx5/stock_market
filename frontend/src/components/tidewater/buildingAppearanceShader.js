// Constructed materials only. No building photograph is sampled by this shader.
// Windows and joints are antialiased with pixel derivatives; distant features
// converge to their area coverage instead of shimmering or reducing resolution.
export const BUILDING_APPEARANCE_WGSL = /* wgsl */`{
  var f = bitcast<vec4f>(in.vs.facade);
  let entryFace=f.x<0.;
  let entryBay=floor(-f.x/32.)-4096.;
  if(entryFace){ f.x=(-f.x)%32.; }
  let kind = floor((f.x % 32.0) / 8.0);
  let finish = f.x % 8.0;
  let variant = floor(f.y % 8.0);
  let buildingSeed = fract(f.y) * 8192.0;
  // Surveyed curtain-wall runs carry the actual number of panels
  // between two piers in the otherwise unused layout field.
  let fittedCurtain=f.x>=29. && f.x<32.;
  let curtainPanes=select(3.+variant%3.,max(1.,floor(f.y/8.)),fittedCurtain);
  let curtainOffset=select(variant,0.,fittedCurtain);
  let windowLayout = select(floor(f.y / 8.0),0.,fittedCurtain);
  // Stable mineral paint families across the main wall, service bays and
  // blind gable. Multipliers retain the source wall colour underneath.
  let enamel=fract(buildingSeed*.618034+variant*.187);
  let ceramic=mix(vec3f(.49,.62,.68),vec3f(.75,.56,.43),smoothstep(.22,.79,enamel));
  let accent=select(ceramic,vec3f(.37,.46,.54),enamel<.16);
  let q = fract(in.uv);
  let uvPixel = fwidth(in.uv);
  let footprint = max(uvPixel, vec2f(0.0001));
  let distant = smoothstep(0.15, 0.7, max(footprint.x, footprint.y));
  let fittedDeck = f.x >= 160.;
  let pitched = f.x >= 128. && !fittedDeck;
  let coping = f.x >= 64. && f.x < 96.;
  let up = select(smoothstep(0.5, 0.8, abs(in.N.y)),1.,pitched);
  let plain = select(1.0, 0.0, f.x < 32.0) + up;
  var paint = in.color.rgb;
  var rough = select(0.82, 0.9, up > 0.5);
  var metal = 0.0;
  // Relief in metres, transformed into a surface gradient below. Physical
  // joint widths and shading fade together once a joint is sub-pixel.
  var relief = 0.0;
  let wallM = vec2f(dot(in.P.xz,vec2f(-in.N.z,in.N.x)),in.P.y);
  let wallPixel = max(fwidth(wallM),vec2f(0.0001));
  let wallDetail = 1.0-smoothstep(0.18,0.86,max(wallPixel.x,wallPixel.y));
  if (!coping && up < 0.5 && finish > 0.5 && finish < 1.5) {
    // Anchor the bond in metres, including diagonal walls. Integrate
    // each axis separately so distant mortar keeps its area coverage.
    let pitch = vec2f(.205,.068);
    let course = vec2f(wallM.x+buildingSeed*.005,in.uv.y*f.w)/pitch;
    let laid = course + vec2f(fract(floor(course.y)*.5),0.);
    let edge = abs(fract(laid)-.5);
    let aa = wallPixel/pitch;
    let seam = vec2f(.005)/pitch;
    let detail = 1.-smoothstep(vec2f(.14),vec2f(.62),aa);
    let cut = smoothstep(.5-seam-.5*aa,.5-seam+.5*aa,edge);
    let joint = mix(2.*seam,cut,detail);
    let mortar = 1.-(1.-joint.x)*(1.-joint.y);
    let fired = (skyHash(floor(laid)+buildingSeed*.01)-.5)*detail.x*detail.y;
    let patina = (skyNoise(wallM*vec2f(.63,.32)+variant)-.5)*wallDetail;
    let kiln = paint*(vec3f(1.)+vec3f(.36,.51,.56)*fired+.22*patina);
    let grout = mix(vec3f(.19,.17,.15),vec3f(.41,.39,.35),variant/7.);
    let bevel = smoothstep(.5-seam-vec2f(.008)/pitch-.5*aa,.5-seam+.5*aa,edge)*detail;
    let recess = max(bevel.x,bevel.y);
    paint = mix(kiln,grout,mortar)*(1.-.24*recess);
    relief = fired*.0045 - recess*.006;
    rough = clamp(.83+.12*mortar+.15*fired,.64,.98);
    // Pressed clay edges weather before the core. A recessed bed joint
    // shades the course below it, with mineral deposits in damp areas.
    let closeClay=detail.y*wallDetail;
    if(closeClay>.002){
      let tooth=terrainNoise(wallM*vec2f(44.,67.)+vec2f(buildingSeed*.013,variant));
      let worn=smoothstep(.52,.81,tooth)*recess;
      let lower=smoothstep(.23,.41,fract(laid.y))*bevel.y;
      let salts=smoothstep(.15,.39,patina)*smoothstep(.28,.81,tooth);
      let flake=clamp(.62*salts+.34*worn,0.,.74)*closeClay;
      paint=mix(paint,vec3f(.374,.308,.237),flake*(1.-.57*mortar));
      paint*=1.+closeClay*(.18*lower-.21*(bevel.y-lower)-.38*worn+.26*(tooth-.5));
      relief-=closeClay*(.0023*worn+.0012*(1.-tooth));
      rough=mix(rough,.953,flake);
    }
  } else if (!coping && up < 0.5 && finish > 1.5 && finish < 3.5) {
    // Stone cladding and folded sheet use actual joint widths. Filter the
    // bevel separately from the inset seal so it holds up in raking light.
    let stone = finish < 2.5;
    let moduleM = select(vec2f(.65,1.),vec2f(1.20,.60),stone);
    let panelUV = in.uv*f.zw/moduleM;
    let edgeM = (.5-abs(fract(panelUV)-.5))*moduleM;
    let px = footprint*f.zw;
    let halfJoint = select(.006,.0045,stone);
    let seal = (1.-smoothstep(vec2f(halfJoint)-px,vec2f(halfJoint)+px,edgeM))
      *min(vec2f(1.),vec2f(2.*halfJoint)/px);
    let bevel = (1.-smoothstep(vec2f(.014)-px,vec2f(.014)+px,edgeM))
      *min(vec2f(1.),vec2f(.028)/px);
    let cut=max(seal.x,seal.y);
    let chamfer=max(bevel.x,bevel.y);
    rough=select(.32,.58,stone);
    metal=select(.62,0.,stone);
    if(wallDetail>.001){
      let slab=skyHash(floor(panelUV)+buildingSeed*.031)-.5;
      let fade=wallDetail*(1.-smoothstep(.09,.37,max(px.x,px.y)));
      let edgeTone=chamfer-cut;
      paint *= 1.+(.18*edgeTone-.59*cut+slab*select(.09,.145,stone))*fade;
      relief = (-.004*chamfer-.003*cut)*fade;
      rough += (.19*cut-.105*edgeTone+.12*slab)*fade;
      if(stone){
        // Veins follow the cut of each slab. Small mineral flakes mostly
        // change the specular lobe instead of producing black paint spots.
        let uv=wallM+vec2f(slab*7.,buildingSeed*.03);
        let bed=skyNoise(uv*vec2f(.87,2.35))-.5;
        let veinUV=uv.y*3.4+uv.x*(.9+slab)+1.55*bed;
        let vein=(1.-smoothstep(.015,.135+3.*px.y,abs(fract(veinUV)-.5)))
          *(1.-smoothstep(.006,.055,max(px.x,px.y)));
        var grit=0.;
        if(max(px.x,px.y)<.052){
          grit=(skyNoise(uv*17.)-.5)*(1.-smoothstep(.009,.052,max(px.x,px.y)));
        }
        paint *= vec3f(1.)+vec3f(.135,.111,.09)*bed*wallDetail+.105*grit-.092*vein;
        rough=clamp(rough+.28*grit-.08*vein,.32,.88);
        relief += .0011*grit+.00055*bed;
      }
    }
  }
  // Painted concrete and blank service walls share the same mineral
  // texture. Work in metres so a change of bay spacing cannot stretch it.
  // Use a world tangent on blank faces with collapsed/unmapped UVs.
  if (!coping && up < 0.5 && finish < 0.5 && wallDetail > 0.0) {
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
    if (kind<1.5 && fine>.003) {
      // Warm mineral wash collects in shallow vertical runs. The light
      // edge and dark seal follow the same form panel at grazing angles.
      let salt=skyNoise(metres*vec2f(2.31,.39)+vec2f(0.,wash));
      let streak=smoothstep(.53,.91,salt)*(.26+.74*damp);
      let formEdge=fract(jointUV/jointPitch+.5)-.5;
      let bevel=(1.-smoothstep(vec2f(.012)-wallPixel,vec2f(.031)+wallPixel,seamM))*min(vec2f(1.),.045/wallPixel);
      let lip=(bevel.y*sign(formEdge.y)+.56*bevel.x*sign(formEdge.x))*(1.-cut);
      let pigment=mix(vec3f(.922,.943,.994),vec3f(1.089,1.036,.928),lime);
      paint*=mix(vec3f(1.),pigment*(1.+.17*lip-.23*streak+.126*(wash-.5)),fine);
      rough=clamp(rough-.09*streak*fine,.4,.97);
    }
  }
  // Neutral Cycles relief, tiled in the original wall's metric grid.
  // Isolate each quadrant and clamp the filter footprint to its gutter.
  let kitWeight=mat.kitLevel*(1.-smoothstep(.048,.29,max(wallPixel.x,wallPixel.y)));
  var mineralValue=0.;
  if(!coping && up<.5 && kitWeight>.001){
    let brick=finish==1.;
    var gridM=vec2f(2.4,max(2.4,f.w));
    var tileUV=vec2f(wallM.x+buildingSeed*.014,in.uv.y*f.w);
    if(brick){
      gridM=vec2f(.820,.816);
      tileUV.x=wallM.x+buildingSeed*.005;
    }else if(finish>=2.){
      gridM=select(vec2f(1.3,4.),vec2f(2.4),finish==2.);
      tileUV=in.uv*f.zw;
    }
    // Use only the mineral bed from the baked atlas on engineered panels.
    // The joints already have metric widths, bevels and normals above.
    let cutPanel=finish>=2.;
    if(cutPanel){gridM=select(vec2f(.65,1.),vec2f(1.20,.60),finish==2.);}
    let samplePx=max(wallPixel.x/gridM.x,wallPixel.y/gridM.y);
    let lod=clamp(log2(max(1.,samplePx*1024.)),0.,6.);
    let pad=exp2(ceil(lod))*.00052;
    var uv=fract(tileUV/gridM);
    // Concrete takes only the stone grain, leaving its own formwork seams.
    if(finish==0.){uv=vec2f(.023,.015)+uv*vec2f(.455,.219);}
    if(cutPanel){
      let cell=floor(tileUV/gridM);
      let index=floor(skyHash(cell+buildingSeed*.011)*7.999);
      let origin=vec2f(index%2.,floor(index*.5))*vec2f(.5,.25);
      let inset=vec2f(.021,.016)+min(.034,pad);
      uv=origin+inset+uv*(vec2f(.5,.25)-2.*inset);
    }
    uv=clamp(vec2f(uv.x,1.-uv.y),vec2f(pad),vec2f(1.-pad));
    let baked=textureSampleLevel(facadeKitMap,smpLinearClamp,uv*.5+vec2f(select(.5,0.,brick),0.),lod).rgb;
    let value=clamp((baked.g-select(.56,.593,brick))*2.5,-.64,.66);
    mineralValue=value*kitWeight;
    let amount=kitWeight*select(select(1.,.68,finish==2.),.14,finish>=3.);
    // Broad weathering survives when subpixel pores have been filtered.
    let span=skyNoise(vec2f(wallM.x*.31,wallM.y*.117)+buildingSeed*.003)-.5;
    let cold=vec3f(.83,.91,.96);
    let oxide=vec3f(1.1,1.015,.916);
    paint*=mix(vec3f(1.),mix(cold,oxide,span+.5)*(1.+span*.29),amount);
    paint*=1.+value*amount;
    rough=clamp(rough-.21*amount*value,.24,.98);
    relief+=value*amount*select(.0032,.006,brick);
  }
  // Close villa walls: small granules in render, weathered fired clay
  // and aggregate in cut stone. Fade before the grain undersamples.
  let micro=1.-smoothstep(.005,.031,max(wallPixel.x,wallPixel.y));
  if (kind==1. && plain<.5 && micro>.001 && finish<2.5) {
    let grainUV=wallM*vec2f(31.,36.)+buildingSeed*.047;
    let grain=terrainNoise(grainUV)-.5;
    let grit=terrainNoise(grainUV*1.79+vec2f(.13,1.57))-.5;
    let voids=1.-smoothstep(-.36,-.17,grain+.63*grit);
    let clay=finish>.5&&finish<1.5;
    // Mineral render is a fine sprayed finish. Avoid a dark spotted
    // pattern on pale stucco while keeping grazing-angle relief.
    let size=select(select(.49,.59,finish>1.5),1.2,clay)*micro;
    paint*=1.+size*(.19*grain+.16*grit-.108*voids);
    rough=clamp(rough+size*(.09*grain+.045*voids),.29,.98);
    relief+=size*(.0014*grain+.00077*grit-.00081*voids);
  }
  // Stagger short laps, keep each building's roll origin stable.
  // Project in world metres, independent of mesh origin and triangulation.
  // The building survey is east/north; view space maps north to -Z.
  let longAxis = f.zw-vec2f(1.,0.);
  let en = vec2f(in.P.x,-in.P.z);
  let fittedM = vec2f(dot(en,vec2f(-longAxis.y,longAxis.x)),dot(en,longAxis));
  let roofM = select(select(in.P.xz,in.P.zx,variant>3.5),fittedM,fittedDeck)+vec2f(.017,.041)*buildingSeed;
  let roofPixel = max(fwidth(roofM),vec2f(.0001));
  if (pitched) {
    // Courses measured up the slope. Rounded pantiles on terracotta or
    // small residential roofs, folded standing seams on coated sheets.
    let tiles = paint.r > paint.g*1.28 || (kind == 1. && variant < 5.);
    let pitch = select(vec2f(.47,3.6),vec2f(.255,.318),tiles);
    let course = in.uv/pitch+vec2f(buildingSeed*.007,0.);
    let uv = fract(course);
    let px = footprint/pitch;
    let detail = 1.-smoothstep(vec2f(.12),vec2f(.56),px);
    let width = select(vec2f(.022,.006),vec2f(.042,.054),tiles);
    let seam = (1.-smoothstep(width-.5*px,width+.5*px,min(uv,1.-uv)))*detail;
    let arc = 1.-2.*abs(uv.x-.5);
    let roll = select(0.,arc*(2.-arc)*detail.x,tiles);
    let shade = (skyHash(floor(course))-.5)*detail.x*detail.y;
    let streak = skyNoise(in.uv*vec2f(1.6,.23)+variant)-.5;
    let under = (1.-smoothstep(.015,.19,uv.y))*detail.y*select(.24,1.,tiles);
    let dust = .14*streak*(1.-smoothstep(.25,1.,max(footprint.x,footprint.y)));
    paint *= (1.+dust+.24*shade+.11*roll)*(1.-.23*seam.x-.26*seam.y-.13*under);
    rough = select(.48,.78,tiles)+.12*shade+.08*under;
    metal = select(.28,0.,tiles);
    relief = select(.014*seam.x,.016*roll-.004*seam.x,tiles)-.009*seam.y+.004*shade;
  } else if (up > .5 && !coping) {
    // Infer long folded sheets only for a metal-clad frame. Preserve the
    // surveyed colour and resolve the shoulder and cap down to pixel scale.
    let folded = fittedDeck && finish==3. && kind>=2.;
    let spanM = select(vec2f(1.12,7.5),vec2f(.54,12.),folded);
    let strip = floor(roofM.x/spanM.x);
    let ruv = roofM/spanM+vec2f(0.,fract(strip*.381966));
    let seamM = abs(fract(ruv+.5)-.5)*spanM;
    let raa = roofPixel*.55;
    let lap = (1.-smoothstep(vec2f(.022)-raa,vec2f(.022)+raa,seamM))*min(vec2f(1.),.044/roofPixel);
    let sharp = 1.-smoothstep(.12,.59,max(roofPixel.x,roofPixel.y));
    let shade = (skyHash(floor(ruv))-.5)*sharp;
    let roofTone = skyNoise(roofM*vec2f(.47,.29));
    let roofWear = smoothstep(.46,.82,roofTone)*smoothstep(.22,.72,skyNoise(roofM*1.23))*sharp;
    var grain=0.;
    if(max(roofPixel.x,roofPixel.y)<.14){
      grain=(skyNoise(roofM*6.4)-.5)*(1.-smoothstep(.032,.14,max(roofPixel.x,roofPixel.y)));
    }
    let bond = max(lap.x,lap.y);
    rough = clamp(.75+.18*roofTone-.29*roofWear+.13*grain,.38,.97);
    paint *= (.82+.31*roofTone+.13*shade+.15*grain)*(1.-.29*roofWear-.23*bond);
    // Long-wave drying patterns stay visible from above. Use world
    // distances so adjacent triangles and streamed tiles share the coat.
    let deckPx=max(roofPixel.x,roofPixel.y);
    let exposure=1.-smoothstep(.52,2.4,deckPx);
    let basin=skyNoise(roofM*vec2f(.124,.091)+roofTone*.26);
    let waterline=smoothstep(.62,.78,basin+.132*roofTone);
    let deposit=(1.-smoothstep(.018,.062+deckPx*.11,abs(basin+.132*roofTone-.635)))*sharp;
    let stripEdge=(1.-smoothstep(.028-raa.x,.084+raa.x,seamM.x))*min(1.,.12/roofPixel.x);
    let chalk=vec3f(.206,.197,.179)*(.68+.54*roofTone);
    paint=mix(paint,chalk,exposure*(.058+.138*deposit));
    paint*=1.+exposure*(.47*(basin-.5)-.27*waterline-.17*stripEdge);
    rough=clamp(rough-.19*waterline*exposure+.12*deposit,.35,.98);
    // Mineral granules and the bead squeezed out of the welded lap.
    // Use one signed lip so the two sides do not both catch a highlight.
    let weldDist=(fract(ruv.x+.5)-.5)*spanM.x-.039;
    let weld=(1.-smoothstep(.006-raa.x,.012+raa.x,abs(weldDist)))*min(1.,.018/roofPixel.x);
    var granules=0.;
    if(deckPx<.048){
      granules=(terrainNoise(roofM*35.7)-.5)*(1.-smoothstep(.01,.048,deckPx));
    }
    let lapTint=terrainHash(vec2f(strip,floor(ruv.y)))-.5;
    paint*=1.+.16*lapTint*sharp+.39*granules-.46*weld;
    rough=clamp(rough+.21*granules-.24*weld,.29,.98);
    relief = .004*bond+.002*grain+.003*stripEdge+.003*weld+.0016*granules;
    if(folded){
      let rib=(1.-smoothstep(.008-raa.x,.029+raa.x,seamM.x))*min(1.,.037/roofPixel.x);
      let shoulder=(1.-smoothstep(.024-raa.x,.072+raa.x,seamM.x))*sharp;
      let crown=sharp*pow(1.-min(1.,seamM.x*3.7),2.);
      paint*=1.+.37*rib+.1*shoulder-.09*crown+.09*shade;
      rough=clamp(.45+.14*grain-.12*rib+.09*deposit,.27,.69);
      metal=.27+.18*rib;
      relief=.029*rib+.006*shoulder+.004*crown+.002*lap.y;
    }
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
  let bump = perturb * min(1.0,0.32*inverseSqrt(max(dot(perturb,perturb),1e-6)));
  // All derivatives above are uniform. Opaque surfaces skip window
  // filtering, room intersections and occupancy altogether.
  if (plain >= 1.) {
    // A folded coping shares the building pipeline. Its source colour and
    // brushed finish must survive the roof membrane and wall weathering code.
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
      // Brick end walls carry the same bond as the inhabited facade.
      let castingJoint = select(0.,rib,finish < .5);
      paint *= (1.-.37*castingJoint)*(1.-.115*streakMask);
      if(f.x < 64. && kind < .5){
        // Low plinth and a continuous band around a small group of floors.
        let plinth=1.-smoothstep(2.88-edgeM.y,2.88+edgeM.y,heightM);
        let breakAt=3.+floor(variant*.53);
        let belt=1.-smoothstep(.46-footprint.y,.46+footprint.y,abs(in.uv.y-breakAt));
        let tint=mix(vec3f(.38,.40,.43),vec3f(.54,.45,.33),fract(variant*.31));
        paint*=mix(vec3f(1.),tint,max(plinth,.47*belt));
        // End-wall paint returns around the same podium as the main face.
        // Do not turn these structural walls into synthetic windows.
        if(finish<.5){
          let span=7.+floor(5.*enamel);
          let spine=abs(fract((in.uv.x+variant*.21)/span)-.5)*span;
          let width=.46+enamel*.46;
          let stripe=1.-smoothstep(width-footprint.x,width+footprint.x,spine);
          let keyline=(1.-smoothstep(.018-footprint.x,.036+footprint.x,abs(spine-width-.093)))
            *min(1.,.053/footprint.x);
          let shell=1.-smoothstep(.48,1.35,footprint.x);
          paint*=mix(vec3f(1.),accent,clamp((stripe+.87*keyline)*shell*(1.-plinth),0.,1.));
        }
      }
      if(kind==3. && finish>3.5){
        // Ventilated cladding on the otherwise blank lift shaft, upper
        // mechanical penthouse and blind returns. Never open lit windows.
        let size=vec2f(1.12,.5*f.w);
        let panel=castM/size;
        let dist=abs(fract(panel+.5)-.5)*size;
        let seam=(1.-smoothstep(vec2f(.019)-edgeM,vec2f(.019)+edgeM,dist))*min(vec2f(1.),.044/edgeM);
        let reveal=max(seam.x,seam.y);
        let tone=skyHash(floor(panel)+variant)-.5;
        let zinc=mix(vec3f(.17,.213,.24),in.color.rgb,.45);
        let weather=(.17*tone-.095*streakMask)*wallDetail;
        paint=zinc*(1.+weather-.71*reveal);
        rough=.39+.12*reveal;metal=.38;
        if(f.x>=96.){
          let housing=abs(fract(alongM/4.48+.5)-.5)*4.48;
          let vent=(1.-smoothstep(1.83-edgeM.x,1.83+edgeM.x,housing))
            *smoothstep(.32-edgeM.y,.32+edgeM.y,heightM);
          let slat=.5+.5*cos(heightM*37.)*(1.-smoothstep(.034,.112,edgeM.y));
          paint=mix(paint,zinc*(.21+.56*slat),vent*.88);
        }
      }
      if(f.x >= 96. && !(kind==3. && finish>3.5)){
        // Height is relative to the roof deck, not the ground floor.
        // Weatherproof louvres are opaque. Their blades converge to
        // an area average before the 9 cm spacing becomes subpixel.
        let signedEdge=vec2f(fract(alongM/4.8)*4.8-2.4,heightM-2.08);
        let edge=abs(signedEdge);
        let casing=1.-smoothstep(vec2f(.78,.26)-edgeM,vec2f(.78,.26)+edgeM,edge);
        let opening=1.-smoothstep(vec2f(.73,.21)-edgeM,vec2f(.73,.21)+edgeM,edge);
        let grille=opening.x*opening.y;
        let trimMask=casing.x*casing.y;
        let zinc=vec3f(.30,.32,.34);
        let seal=1.-smoothstep(-.005,.015+max(edgeM.x,edgeM.y),min(.78-edge.x,.26-edge.y));
        paint=mix(paint,zinc*(1.-.63*seal),trimMask);
        if(grille>.0001){
          // Look through the recessed aperture to a stack of opaque
          // angled blades. Their projected width and visible rear cavity
          // change with elevation, without opening a room on this face.
          let view=normalize(frame.cameraPos-in.P);
          let tangent=vec3f(-in.N.z,0.,in.N.x);
          let slope=clamp(vec2f(dot(view,tangent),view.y)/max(.15,dot(in.N,view)),vec2f(-3.),vec2f(3.));
          let back=signedEdge-slope*.036;
          let frameEdge=vec2f(.73,.21)-abs(back);
          let inset=smoothstep(-edgeM,edgeM,frameEdge);
          let contact=smoothstep(.001,.038+max(edgeM.x,edgeM.y),min(frameEdge.x,frameEdge.y));
          let depth=.045;
          let span=clamp(.043+depth*slope.y,-.089,.089);
          let local=abs(fract((back.y-.5*span)/.09+.5)-.5)*.09;
          let px=max(.0001,edgeM.y);
          let halfSpan=.5*abs(span);
          let fold=abs(local-halfSpan);
          let fine=1.-smoothstep(.016,.052,px);
          let blade=mix(.49,1.-smoothstep(halfSpan-px,halfSpan+px,local),fine);
          let lip=(1.-smoothstep(.003-px,.003+px,fold))*min(1.,.006/px)*fine;
          let throat=vec3f(.019,.029,.039);
          let face=mix(throat,zinc*(.66+.42*lip),blade);
          let wash=1.-smoothstep(.004,.045+px,.21-back.y);
          let louvre=mix(zinc*.27,face*(.54+.46*contact)*(1.-.41*wash),inset.x*inset.y);
          paint=mix(paint,louvre,grille);
          let vane=normalize(in.N+vec3f(0.,1.04,0.));
          s.normal=normalize(mix(s.normal,vane,grille*blade*fine*contact));
        }
        rough=mix(rough,.53,trimMask);metal=mix(metal,.46,trimMask);
      }
    }
    if (coping) {
      let ridge = f.x == 65.;
      let spacing = select(2.4,.34,ridge);
      let gap = abs(fract(in.uv.x/spacing+.5)-.5)*spacing;
      let joint = (1.-smoothstep(.009-footprint.x,.009+footprint.x,gap))*min(1.,.019/footprint.x);
      paint=in.color.rgb*(1.-.58*joint);
      rough=select(.36,.72,ridge)+.21*joint;metal=select(.62,.05,ridge);
      if(f.x==64.){
        // Integrate the narrow fold before it occupies less than a pixel.
        // Keep close metal highlights, avoid pinpoints in a moving skyline.
        let span=max(length(dxP),length(dyP));
        let fine=1.-smoothstep(.025,.18,span);
        let lip=1.-smoothstep(.002,.012+footprint.y,abs(in.uv.y-.028));
        // A rolled edge, lock seam and a thin dark return where runoff
        // curls underneath the metal. Brushing follows the flashing.
        let runoff=terrainNoise(in.uv*vec2f(2.71,.94)+vec2f(variant,7.));
        let folded=(1.-smoothstep(.003,.016+footprint.x,abs(gap-.023)))*min(1.,.023/footprint.x);
        let brush=(terrainNoise(in.uv*vec2f(6.,124.))-.5)*(1.-smoothstep(.002,.015,footprint.y));
        let returnShade=1.-smoothstep(.003,.029+footprint.y,abs(in.uv.y));
        paint*=1.+fine*(.24*lip+.15*folded+.21*brush-.23*returnShade+.17*(runoff-.5));
        rough=mix(.66,clamp(rough-.072*lip-.05*folded+.19*brush,.21,.83),fine);
        metal=mix(.28,metal,fine);
      }
      if (f.x==66.) {
        let pitch=abs(fract((in.uv.y-.47)/1.82+.5)-.5)*1.82;
        let band=(1.-smoothstep(.016-footprint.y,.031+footprint.y,pitch))*min(1.,.042/footprint.y);
        let shoe=1.-smoothstep(.12-footprint.y,.15+footprint.y,in.uv.y);
        paint=in.color.rgb*(1.-.62*band-.26*shoe);
        rough=.46+.18*shoe;
        metal=.37+.38*band;
      }
    }
    s.normal = normalize(s.normal-bump*select(1.,0.,coping));
    s.albedo = paint;
    s.roughness = rough;
    s.metalness = metal;
    s.specularIntensity = .6;
    s.alpha = 1.;
    s.emissive = vec3f(0.);
    if(f.x>=69. && f.x<=71.){
      s.albedo=in.color.rgb;
      s.roughness=.36;
      s.metalness=.48;
      if(f.x==70.){
        // Flamed granite tread with three recessed anti-slip cuts.
        // Dimensions are relative to the actual uphill step, not sea level.
        let aggregate=terrainNoise(in.P.xz*43.+vec2f(in.P.y));
        let run=in.uv.y;
        let px=footprint.y;
        let groove=abs(run-.083-clamp(round((run-.083)/.031),-1.,1.)*.031);
        let grip=(1.-smoothstep(.004-px,.007+px,groove))*min(1.,.012/px)*up;
        let lip=(1.-smoothstep(.004-px,.013+px,abs(run)))*min(1.,.02/px);
        let mortar=1.-smoothstep(.003-px,.008+px,abs(run+.048));
        let face=1.-up;
        s.albedo *= (1.+.57*(aggregate-.5)*micro)*(.95+.44*lip-.69*grip-.52*mortar*face);
        // Tread edges and the joint below the overhang retain a small
        // contact shadow. Unlike a fixed screen line it moves with the stone.
        let seamX=abs(fract((in.uv.x+.27)/.54+.5)-.5)*.54;
        let grout=(1.-smoothstep(.002-footprint.x,.005+footprint.x,seamX))
          *min(1.,.009/footprint.x);
        let seat=smoothstep(.234,.348,run)*up;
        s.albedo*=1.-.44*grout-.32*seat;
        s.roughness=.72+.16*grip-.27*lip;
        s.emissive+=s.albedo*vec3f(.173,.157,.128)*smoothstep(.02,.3,frame.sunDir.y);
        s.metalness=0.;
      }
      if(f.x==71.){
        let lens=vec2f(.036,.085)-abs(in.uv-vec2f(.788,1.72));
        let mask=smoothstep(-footprint,footprint,lens);
        s.emissive=vec3f(1.,.69,.39)*mask.x*mask.y*(.14+2.3*frame.night);
      }
    }
    if(f.x==72. || f.x==73.){
      // The original rooftop boxes carry their true side and lid spans.
      // A grille converges to its average before individual ribs alias.
      let p=in.uv;
      let px=max(footprint.x,footprint.y);
      let uv=select(p-vec2f(0.,.5*f.w),p,up>.5);
      let inset=f.zw*.5-abs(uv);
      let rim=min(inset.x,inset.y);
      let edge=1.-smoothstep(.028-px,.042+px,rim);
      let fade=1.-smoothstep(.094,.48,px);
      let sharp=1.-smoothstep(.008,.032,px);
      let zinc=vec3f(.454,.476,.487);
      var coat=zinc*(.83+.27*edge);
      if(f.x==72.){
        if(up>.5){
          let r=length(p+vec2f(.148,0.));
          let disk=1.-smoothstep(.358-px,.358+px,r);
          let rimBand=(1.-smoothstep(.017-px,.017+px,abs(r-.365)))*min(1.,.046/px);
          let hub=1.-smoothstep(.086-px,.086+px,r);
          let guard=.5+.5*cos(157.08*r)*sharp;
          let struts=1.-smoothstep(.009-px,.009+px,min(abs(p.x+.148),abs(p.y)));
          // Blades are below the protective wire, not part of the lid.
          // Fade the radial pattern before it aliases at the hub.
          let angle=atan2(p.y,p.x+.148+.000001);
          let sweep=sin(5.*angle+5.7*r);
          let blade=smoothstep(-.25,.12,sweep)*smoothstep(.076,.14,r)*sharp;
          let cavity=vec3f(.019,.024,.028)+vec3f(.065,.075,.078)*blade;
          let wire=max(guard*.62,max(hub,struts*sharp));
          let grill=mix(cavity,vec3f(.233,.246,.258),wire);
          coat=mix(coat,grill,disk)*(1.-.53*rimBand);
          let access=(1.-smoothstep(.008-px,.008+px,abs(p.x-.319)))*min(1.,.02/px);
          coat*=1.-.76*access;
        }else{
          let aperture=smoothstep(.055-px,.091+px,rim);
          let fin=.5+.5*cos(174.533*p.y)*sharp;
          let ribs=1.-smoothstep(.014-px,.014+px,abs(abs(p.x)-.245));
          coat=mix(coat,vec3f(.064,.081,.09)*(.58+1.17*fin),aperture*(1.-ribs*min(1.,.036/px)));
          coat*=.49+.51*smoothstep(.04,.21,p.y);
        }
      }else{
        let seams=abs(fract((uv+f.zw*.5)*vec2f(4.,3.)/f.zw+.5)-.5)*f.zw/vec2f(4.,3.);
        let rib=min(seams.x,seams.y);
        let join=(1.-smoothstep(.018-px,.018+px,rib))*min(1.,.05/px);
        let boss=smoothstep(.028,.26,rib);
        coat*=.68+.39*boss-.41*join;
      }
      s.albedo=mix(in.color.rgb*.63,coat,fade);
      s.roughness=.38+.14*edge;
      s.metalness=select(.47,.23,f.x==72.);
    }
    if(f.x==76. || f.x==77.){
      // Brushed aluminium shopfront trim. Recessed circular luminaires
      // live on the underside only, with a separate annular reflector.
      let px=max(.0001,max(footprint.x,footprint.y));
      let gap=abs(fract(in.uv.x/(2.*f.z)+.5)-.5)*(2.*f.z);
      let joint=(1.-smoothstep(.003-footprint.x,.003+footprint.x,gap))*min(1.,.006/footprint.x);
      let brushed=(skyNoise(in.uv*vec2f(5.,165.))-.5)*(1.-smoothstep(.004,.026,px));
      s.albedo=in.color.rgb*(1.+brushed*.19-.69*joint);
      s.metalness=.61-.39*joint;
      s.roughness=.255+.27*joint-.145*brushed;
      if(f.x==77.){
        let centre=vec2f((fract(in.uv.x/f.z)-.5)*f.z,in.uv.y-.44*f.w);
        let r=length(centre);
        let well=(1.-smoothstep(.058-px,.058+px,r))*min(1.,.116/px);
        let rim=(1.-smoothstep(.006-px,.006+px,abs(r-.052)))*min(1.,.012/px);
        let lens=(1.-smoothstep(.031-px,.031+px,r))*min(1.,.062/px);
        s.albedo=mix(s.albedo,vec3f(.016,.02,.023),well);
        s.albedo=mix(s.albedo,vec3f(.55,.57,.59),rim);
        s.albedo=mix(s.albedo,vec3f(.72,.705,.63),lens);
        s.roughness=mix(s.roughness,.17,rim);
        s.emissive=vec3f(1.,.765,.51)*lens*(.082+2.64*frame.night);
      }
    }
    if(f.x==75.){
      let px=max(.0001,footprint.y);
      let groove=(1.-smoothstep(.002-px,.006+px,abs(in.uv.y+.086)))*min(1.,.011/px);
      let stain=skyNoise(vec2f(in.uv.x*3.7,in.uv.y*1.26)+variant)-.5;
      let drip=1.-smoothstep(.013,.108+px,-in.uv.y);
      let powder=mix(vec3f(.53,.50,.453),vec3f(.392,.431,.448),smoothstep(2.,6.,variant));
      s.albedo=mix(powder,in.color.rgb,.23)*(1.+.17*stain-.48*groove+.12*drip);
      s.metalness=.15+.23*drip;
      s.roughness=clamp(.47+.19*stain+.24*groove-.15*drip,.25,.75);
    }
    if(f.x==74.){
      // Brushed aluminium caps with staggered expansion joints and a
      // folded drip. Dimensions and antialiasing are in wall metres.
      let pitch=max(1.,f.z*2.);
      let gap=abs(fract(in.uv.x/pitch+.5)-.5)*pitch;
      let joint=(1.-smoothstep(.002-footprint.x,.005+footprint.x,gap))*min(1.,.008/footprint.x);
      let fine=1.-smoothstep(.005,.052,footprint.x);
      let grain=(skyNoise(in.uv*vec2f(5.,126.))-.5)*fine;
      let lip=(1.-smoothstep(.001-footprint.y,.004+footprint.y,abs(in.uv.y+.048)))*min(1.,.005/footprint.y);
      s.albedo=in.color.rgb*(1.+.14*grain-.64*joint-.27*lip);
      s.metalness=.67-.48*joint;
      s.roughness=clamp(.265+.14*grain+.24*joint,.19,.68);
    }
    if(f.x==79.){
      let join=abs(fract(in.uv.x*8.+.5)-.5);
      let px=max(.001,footprint.x*8.);
      let tab=(1.-smoothstep(.025-px,.025+px,join))*min(1.,.059/px);
      let occlusion=smoothstep(-.005,.049,in.uv.y);
      s.albedo=in.color.rgb*(.43+.57*occlusion)*(1.-.36*tab);
      s.metalness=.47;
      s.roughness=.31+.18*tab;
    }
    if(f.x==78.){
      // Folded cover plates run on the same half-floor datum as the
      // insulated glass. Model the inset joint and the rolled bright lip.
      let px=max(footprint,vec2f(.0005));
      let halfH=.5*f.w;
      let local=fract(in.uv.y/halfH+.5)*halfH-.5*halfH;
      let edge=.5*f.z-abs(in.uv.x-.5*f.z);
      let bend=(1.-smoothstep(.019-px.x,.039+px.x,edge))*min(1.,.054/px.x);
      let seat=(1.-smoothstep(.041-px.y,.061+px.y,abs(local)))*min(1.,.105/px.y);
      let lip=(1.-smoothstep(.013-px.y,.021+px.y,abs(local-.076)))*min(1.,.038/px.y);
      let glaze=select(.0,1.,f.z>.41);
      let cover=mix(vec3f(.296,.305,.337),vec3f(.305,.269,.264),glaze);
      s.albedo=cover*(1.-.45*bend-.69*seat+.34*lip);
      let axis=vec3f(-in.N.z,0.,in.N.x);
      s.normal=normalize(in.N+axis*(sign(in.uv.x-.5*f.z)*bend*.74)+vec3f(0.,.41*lip,0.));
      s.roughness=.288+.16*seat-.07*bend;
      s.metalness=.53-.23*seat;
    }
    if(f.x==67. || f.x==68.){
      let joint=abs(fract(in.uv.y/3.6+.5)-.5)*3.6;
      let cut=(1.-smoothstep(.012-footprint.y,.012+footprint.y,joint))*min(1.,.024/footprint.y);
      s.albedo=in.color.rgb*(1.-.58*cut);
      s.roughness=.27+.16*cut;
      s.metalness=.56;
      if(f.x==68.){
        let dist=abs(in.uv.y-1.37);
        let strip=(1.-smoothstep(.045-footprint.y,.045+footprint.y,dist))*min(1.,.09/footprint.y);
        s.emissive=vec3f(1.,.78,.51)*strip*(.13+1.75*frame.night);
      }
    }
  } else {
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
    // Only inferred glazed elevations. Preserve surveyed openings, ground
    // floors, the opaque roof enclosures and small-building window layouts.
    let tower = officeWall && finish > 3.5 && windowLayout < .5 && in.uv.y >= 1.;
    // One coating and framing system per building, stable under camera
    // motion and shared by both the surveyed and footprint geometries.
    let elevation=fract(buildingSeed*.323607+variant*.217);
    let silver=elevation<.23;
    let champagne=elevation>.78;
    let bronzeTrim=select(vec3f(.109,.126,.142),vec3f(.324,.237,.156),champagne);
    let anodic=select(bronzeTrim,vec3f(.53,.556,.548),silver);
    let bayNumber = floor(in.uv.x);
    let bayGroup = floor((bayNumber+variant)/3.);
    // One fit-out per occupied suite. The same partition grid controls
    // the ceiling, the shades and the colour of the light behind them.
    var suiteTone=.5;
    if(officeWall && (distant<1. || frame.night>.0)){
      suiteTone=skyHash(vec2f(bayGroup,floor(in.uv.y))+buildingSeed*.039);
    }
    let sectionTone = fract(sin(bayGroup*73.15+buildingSeed)*4827.4);
    let closeBlock = 1.0-smoothstep(.09,.55,max(footprint.x,footprint.y));
    if (officeWall && !tower && !lobby && plain<.5 && in.uv.y>=1. && finish<3.5){
      // Load-bearing piers and horizontal window strips in opaque office floors.
      let pierSpacing=select(3.,4.,variant>3.);
      let centrePier=fract((in.uv.x+variant)/pierSpacing+.5)-.5;
      let shadow=(1.-smoothstep(.05-footprint.x,.23+footprint.x,abs(centrePier)*pierSpacing));
      let sill=select(.23,.245+.023*(variant%4.),windowLayout>2.5);
      // Deep spandrels and piers use a single finish for the whole elevation.
      // Vary the structural rhythm between buildings instead of every pane.
      let flute=1.-smoothstep(.083,.132+footprint.x,abs(centrePier)*pierSpacing);
      let columnFace=smoothstep(.024,.066+footprint.x,abs(centrePier)*pierSpacing);
      let cladding=mix(select(vec3f(.117,.121,.13),vec3f(.43,.414,.376),variant>3.),anodic,.43);
      let ribbon=1.-smoothstep(.27-footprint.y,.34+footprint.y,abs(q.y-.54));
      let rail=select(.05,.77,variant==1.||variant==4.||variant==7.);
      paint=mix(paint,cladding*.52,ribbon*rail*closeBlock);
      // Keep the cladding family across the spandrel. A restrained return
      // and a thin backer replace an almost black stripe through each floor.
      let jambTone=mix(paint,cladding,.19+.16*columnFace);
      paint=mix(paint,jambTone*(.92+.16*columnFace),flute*closeBlock);
      // A paired service window keeps its pier. Expanding both
      // leaves to the dimensions of an office ribbon merges the pair.
      if(windowLayout<.5||windowLayout>2.5){
        height=select(.318,sill,windowLayout>2.5);
        width=select(.324+.026*(variant%3.),.46,windowLayout>2.5);
      }
      centre.y=.544;
      let jointM=min(q.y,1.-q.y)*f.w;
      let pxM=footprint.y*f.w;
      let rebate=(1.-smoothstep(.004-pxM,.009+pxM,jointM))*min(1.,.013/pxM);
      paint*=1.-closeBlock*(.056*shadow+.37*rebate);
    }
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
        let cladding=mix(in.color.rgb,baseStone,.57)*(1.+.86*mineralValue);
        let belt=mix(anodised,cladding,.65*column)*(1.+.43*mineralValue);
        paint=mix(cladding,belt,fascia);
        paint=mix(paint,vec3f(.59,.57,.515),metalStrip*closeBlock);
        rough=mix(.51,.32,fascia);metal=.27*fascia;
      }
    }
    // Unitised curtain walls. Tie the module to the measured storey and the
    // same bay rhythm on every floor. The primary grid spans several panes.
    var pier = 0.;
    var metalFinish = vec3f(0.);
    var cassette = 0.;
    if (tower) {
      let bayPeriod = curtainPanes;
      let groupU = fract((in.uv.x+curtainOffset)/bayPeriod);
      let edgeM = min(groupU,1.-groupU)*bayPeriod*f.z;
      let span = footprint*f.zw;
      let vertical = variant==1. || variant==4. || variant==6.;
      let bronze = variant==2. || variant==5.;
      let graphite = variant==0. || variant==7.;
      let fin = select(select(.058,.104,bronze),.165,vertical);
      let lip = edgeM-fin;
      pier = (1.-smoothstep(-span.x,span.x,lip))*min(1.,2.*fin/span.x)*closeBlock;
      metalFinish = select(vec3f(.36,.39,.405),vec3f(.083,.107,.119),graphite);
      metalFinish = select(metalFinish,vec3f(.34,.234,.148),bronze);
      metalFinish=mix(metalFinish,anodic,.6);
      // The back-painted spandrel masks the slab edge. Keep the sill and
      // header asymmetrical and filter seams in metres, even on oblique walls.
      let sillM = select(select(.38,.65,bronze),.235,vertical);
      let headM = select(.37,.24,graphite);
      width=.481;
      centre.y=.5+.5*(sillM-headM)/f.w;
      height=.5-.5*(sillM+headM)/f.w;
      let h = q.y*f.w;
      let seamDist = min(h,f.w-h);
      let cap = (1.-smoothstep(.045-span.y,.045+span.y,seamDist))*min(1.,.09/span.y);
      let seal = (1.-smoothstep(.012-span.y,.012+span.y,seamDist))*min(1.,.024/span.y);
      let steps = min(abs(h-sillM),abs(h-f.w+headM));
      let flange = (1.-smoothstep(.061-span.y,.061+span.y,steps))*min(1.,.122/span.y);
      let column = min(q.x,1.-q.x)*f.z;
      let joint = (1.-smoothstep(.034-span.x,.034+span.x,column))*min(1.,.068/span.x);
      let skin = select(vec3f(.075,.128,.153),vec3f(.22,.216,.197),bronze);
      let backing = mix(skin,in.color.rgb,select(.24,.54,vertical))*(.83+.27*sectionTone);
      let rail = max(max(cap,flange),joint);
      let anchor=abs(q.x-.5)*f.z;
      let capLine=(1.-smoothstep(.012-span.y,.027+span.y,abs(h-sillM+.096)))*min(1.,.06/span.y);
      let recess=(1.-smoothstep(.012,.21+span.y,abs(h-sillM+.038)))*step(h,sillM);
      let grain=1.+mineralValue*(.56+.37*rail);
      let shadow=1.-closeBlock*(.44*recess+.32*capLine+.13*smoothstep(.25*f.z,.5*f.z,anchor));
      paint = mix(backing,metalFinish,rail*closeBlock)*(1.-.78*seal*closeBlock)*grain*shadow;
      rough = mix(.225,.35,rail);
      metal = .14+.46*rail;
      cassette = (1.-rail)*closeBlock;
    }
    // Inferred apartment elevations: keep the same structural stacks from
    // floor to floor. Windowless faces and registered roof rooms are excluded.
    // Ventilated spandrel modules over the opaque edge of the slab.
    // Group them across bays without drawing over windows or street signs.
    if(officeWall && !lobby && plain<.5 && in.uv.y>=1. && windowLayout<.5){
      let dy=footprint.y*f.w;
      let dx=footprint.x*f.z;
      let h=q.y*f.w;
      let modH=(centre.y-height)*f.w;
      let course=1.-smoothstep(modH-dy,modH+dy,h);
      let level=floor(in.uv.y);
      let coursePeriod=4.+floor(3.*elevation);
      let continuous=(level+variant)%coursePeriod==0. || level==1.;
      let paired=fract((bayNumber+variant+.5)/5.)<.4;
      let strength=select(select(.067,.38,paired),.93,continuous);
      let flush=clamp(course*strength*(1.-smoothstep(.14,.66,dy)),0.,1.);
      let alloyFinish=select(anodic,metalFinish,tower);
      let span=abs(q.x-.5)*f.z;
      let blade=.5+.5*cos(h*76.624)*(1.-smoothstep(.017,.058,dy));
      let edge=1.-smoothstep(.016-dx,.044+dx,f.z*.5-span);
      let head=1.-smoothstep(.027-dy,.081+dy,abs(h-modH+.048));
      let returnLip=clamp(max(edge,head),0.,1.);
      let fins=alloyFinish*(.39+.65*blade);
      let cap=mix(fins,alloyFinish*1.41,returnLip);
      let strip=select(alloyFinish*(.86+.41*sectionTone),cap,continuous);
      paint=mix(paint,strip,flush);
      rough=mix(rough,.36,flush);
      metal=mix(metal,.53,flush);
    }
    let house = kind > .5 && kind < 1.5 && plain < .5;
    let entrance = entryFace && house && bayNumber==entryBay && in.uv.y>=0. && in.uv.y<1.;
    if(entrance){ openings=0.; }
    let housing = kind < 0.5 && plain < 0.5 && windowLayout < 0.5 && finish < 3.5;
    // Group multiple vertical stacks as one dwelling. Bay counts are
    // constant through the building, never changed by the view or LOD.
    let dwelling=select(4.,select(5.,6.,enamel>.81),enamel>.49);
    // Floor modulo keeps the dwelling rhythm on both sides of UV zero.
    let stack=(bayNumber+variant)-floor((bayNumber+variant)/dwelling)*dwelling;
    let loggia = housing && (stack < 0.5 || stack > dwelling-1.5 || (dwelling>5.5 && stack==1.));
    let utility = housing && stack == floor(dwelling*.5);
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
      let band = mix(vec3f(.51,.54,.55),accent,.74);
      paint *= mix(vec3f(1.0),band,0.86*reveal);
      if(finish<.5){
        let pier=1.-smoothstep(.034-footprint.x,.058+footprint.x,min(q.x,1.-q.x));
        let wing=select(.0,1.,utility);
        let podium=1.-smoothstep(2.93-footprint.y,3.1+footprint.y,in.uv.y);
        let cap=(1.-smoothstep(.051-footprint.y,.084+footprint.y,abs(in.uv.y-3.1)))*min(1.,.155/footprint.y);
        paint*=mix(vec3f(1.),accent,max(wing*stackFade*(.78+.18*pier),podium*.66));
        paint*=1.+.23*cap-.15*pier*stackFade;
        if(utility && enamel>.26 && q.y<.39 && in.uv.y>=1.){
          // Weatherproof aluminium louvres below the utility-room sill.
          let span=footprint*f.zw;
          let slot=abs((q-vec2f(.5,.194))*f.zw);
          let cut=1.-smoothstep(vec2f(.57,.318)-span,vec2f(.57,.318)+span,slot);
          let inner=1.-smoothstep(vec2f(.52,.27)-span,vec2f(.52,.27)+span,slot);
          let ribs=(fract(q.y*f.w/.065)-.5)*(1.-smoothstep(.013,.044,span.y));
          let fins=mix(vec3f(.36,.38,.37),vec3f(.119,.132,.141)*(.88+ribs),inner.x*inner.y);
          let panel=cut.x*cut.y*stackFade*(1.-smoothstep(.21,.53,span.y));
          paint=mix(paint,fins,panel);
          metal=mix(metal,.51,panel);
        }
      }
      paint *= mix(vec3f(1.0),vec3f(0.54,0.56,0.57),base);
      let lip = 1.0-smoothstep(0.028-footprint.y,0.028+footprint.y,abs(q.y-0.06));
      paint *= 1.0 + 0.67*lip*reveal*(1.0-distant);
      if (loggia && wallDetail>.01){
        // Each stacked balcony has a slab edge, a recessed underside
        // and a drop of accumulated grime beside the outer pier.
        let h=(q.y-.06)*f.w;
        let span=footprint*f.zw;
        let end=(.5-abs(q.x-.5))*f.z;
        let bevel=(1.-smoothstep(.016-span.y,.021+span.y,abs(h-.064)))*min(1.,.044/span.y);
        let underside=1.-smoothstep(.037-span.y,.068+span.y,abs(h+.079));
        let dirt=(1.-smoothstep(.05,.26+span.x,end))*smoothstep(.55,.95,q.y);
        let projection=smoothstep(.018,.095+span.x,end)*reveal*wallDetail;
        paint*=1.+(.39*bevel-.54*underside-.27*dirt)*projection;
        rough=mix(rough,.51,bevel*projection);
      }
    }
    // Set the opening in metres, so a deep commercial floor, a narrow
    // masonry return and a domestic wall do not scale the same window.
    // Hold the sill datum fixed as the clear height changes.
    if((house||shop||officeWall)&&!lobby&&!tower&&finish<3.5&&plain<.5&&!entrance){
      let pair=windowLayout>1.5&&windowLayout<2.5;
      let ribbon=windowLayout>2.5&&windowLayout<3.5;
      let brick=finish>.5&&finish<1.5;
      let sillM=select(select(.815,.905,house),.98,pair||brick);
      let headM=select(select(.39,.51,brick),.24,ribbon);
      let hM=clamp(f.w-sillM-headM,1.05,select(2.41,1.78,house||brick));
      let centreM=(sillM+.5*hM)/f.w;
      if((house||shop)&&!ribbon){
        height=mix(height,.5*hM/f.w,.76);
        centre.y=mix(centre.y,centreM,.76);
      }
      let halfPier=select(select(.194,.325,brick),.15,pair);
      let halfBay=select(.5,.224,pair);
      width=clamp(width,.06,max(.065,halfBay-halfPier/max(f.z,1.)));
      if(brick&&!pair){width=min(width,.77/max(f.z,1.));}
      if(shop && !ribbon && wallDetail>.01){
        let edgeM=abs(q.x-centre.x)*f.z-width*f.z;
        let rise=(q.y-centre.y-height)*f.w;
        let over=1.-smoothstep(.105-wallPixel.x,.128+wallPixel.x,edgeM);
        let capBand=over*(1.-smoothstep(.055-wallPixel.y,.072+wallPixel.y,abs(rise-.074)));
        let lip=over*(1.-smoothstep(.007-wallPixel.y,.015+wallPixel.y,abs(rise-.133)))*min(1.,.024/wallPixel.y);
        let contact=over*(1.-smoothstep(.006,.065+wallPixel.y,abs(rise-.009)));
        let lintel=select(paint*.79,paint*vec3f(.825,.666,.58),brick);
        paint=mix(paint,lintel,wallDetail*capBand)*(1.+wallDetail*(.41*lip-.45*contact));
        rough=mix(rough,.58,capBand*wallDetail);
      }
    }
    let edge = abs(q - centre);
    if (house && wallDetail > .0) {
      // Stone splash course at grade, a sill projecting past both jambs,
      // and runoff concentrated beneath the ends of the sill.
      let heightM = in.uv.y*f.w;
      let plinth = .42+.08*(variant%4.);
      let toe = 1.-smoothstep(plinth-wallPixel.y,plinth+wallPixel.y,heightM);
      let stain = skyNoise(wallM*vec2f(2.3,.56)+variant);
      let splash = 1.-smoothstep(.06,.85+.35*stain,heightM);
      let stone = mix(vec3f(.095,.104,.108),vec3f(.254,.222,.195),stain);
      paint = mix(paint,stone,.82*toe*wallDetail)*(1.-.31*splash*wallDetail);
      let y = (centre.y-height-q.y)*f.w;
      let x = (edge.x-width)*f.z;
      let px = footprint*f.zw;
      let across = 1.-smoothstep(.087-px.x,.087+px.x,x);
      let lip = (1.-smoothstep(.042-px.y,.042+px.y,abs(y-.042)))*min(1.,.084/px.y);
      let streak = (1.-smoothstep(.015,.146,abs(x-.035)))*(1.-smoothstep(.07,.51,y))*step(.0,y);
      let lintel = abs((q.y-centre.y-height)*f.w-.084);
      let soldier = (1.-smoothstep(.083-px.y,.083+px.y,lintel))*min(1.,.166/px.y);
      let head = select(.0,soldier,finish>.5 && finish<1.5);
      if (head > .0) {
        // Upright soldier bricks over the lintel use their own mortar
        // spacing, with the same area average at grazing angles.
        let u = wallM.x/.068;
        let aa = wallPixel.x/.068;
        let joint = abs(fract(u)-.5);
        let sharp = 1.-smoothstep(.16,.65,aa);
        let cut = mix(.14,smoothstep(.43-.5*aa,.43+.5*aa,joint),sharp);
        let kiln = skyHash(vec2f(floor(u),floor(in.uv.y))+variant)-.5;
        let upright = mix(in.color.rgb*(.92+.4*sharp*kiln),vec3f(.24,.22,.19),cut);
        paint = mix(paint,upright,head*across*openings*wallDetail);
      }
      let mask = across*openings*wallDetail;
      paint *= 1.-mask*(.23*streak*stain+.22*head);
      paint = mix(paint,mix(stone,vec3f(.46,.45,.41),.58),lip*mask);
      rough = mix(rough,.57,lip*mask);
      // Contact along the outer reveal and beneath the projecting sill.
      // All distances are measured on the facade, not in screen space.
      let inset=(vec2f(width,height)-edge)*f.zw;
      let outside=max(-inset.x,-inset.y);
      let surround=(1.-smoothstep(.042-max(px.x,px.y),.071+max(px.x,px.y),outside))
        *smoothstep(-.013,.012,outside)*openings*wallDetail;
      let caulk=(1.-smoothstep(.004,.016+max(px.x,px.y),abs(outside-.013)))
        *min(1.,.018/max(px.x,px.y));
      let shade=smoothstep(.07,.098+px.y,y)*(1.-smoothstep(.082,.205+px.y,y));
      paint*=1.-.32*shade*mask;
      let returnTint=mix(paint,vec3f(.316,.307,.284),.28)*(1.-.57*caulk);
      paint=mix(paint,returnTint,surround);
      // The sill nose catches light above its drip channel. A folded
      // head flashing has a narrow return and two runoff trails down
      // the jambs. Exclude the entrance and opaque service walls.
      let headM=(q.y-centre.y-height)*f.w;
      let glint=(1.-smoothstep(.008-px.y,.015+px.y,abs(y-.017)))*min(1.,.024/px.y);
      let drip=(1.-smoothstep(.006-px.y,.012+px.y,abs(y-.068)))*min(1.,.019/px.y);
      let flash=(1.-smoothstep(.022-px.y,.029+px.y,abs(headM-.032)))*min(1.,.055/px.y);
      let track=(1.-smoothstep(.009,.076+px.x,abs(x-.058)))*smoothstep(-.72,.0,headM)
        *(1.-smoothstep(.0,.06,headM))*stain;
      let aluminium=mix(vec3f(.174,.179,.184),vec3f(.444,.421,.37),sectionTone);
      paint=mix(paint,aluminium,mask*flash)*(1.+mask*(.54*glint-.56*drip-.39*track));
      metal=mix(metal,.47,mask*flash);
      rough=mix(rough,.32,mask*flash);
      // A dressed stone base has separate coping and bedding joints.
      if(toe>.001){
        let d=abs(fract((wallM.x+variant)*.96)-.5)/.96;
        let bed=1.-smoothstep(.003-px.x,.009+px.x,d);
        let cove=1.-smoothstep(.011-px.y,.022+px.y,abs(heightM-plinth+.038));
        let block=skyHash(vec2f(floor((wallM.x+variant)*.96+.5),variant));
        let mineral=skyNoise(wallM*vec2f(8.2,18.6)+block*6.);
        let edge=(1.-smoothstep(.006-px.y,.011+px.y,abs(heightM-plinth+.011)))*min(1.,.017/px.y);
        let stoneDetail=toe*wallDetail*(1.-smoothstep(.036,.143,max(px.x,px.y)));
        let grain=(mineral-.5)*.44+(block-.5)*.32;
        paint*=1.+(grain+.46*edge)*stoneDetail;
        paint*=1.-(.46*bed*min(1.,.013/px.x)+.36*cove*min(1.,.032/px.y))*toe*wallDetail;
        rough=mix(rough,.64-.17*grain,stoneDetail);
      }
    }
    let box = (1.0 - smoothstep(width - footprint.x, width + footprint.x, edge.x)) * (1.0 - smoothstep(height - footprint.y, height + footprint.y, edge.y)) * openings;
    let frameWidth = select(0.012, 0.022, finish < 3.5);
    let inner = (1.0 - smoothstep(width - frameWidth - footprint.x, width - frameWidth + footprint.x, edge.x)) * (1.0 - smoothstep(height - frameWidth - footprint.y, height - frameWidth + footprint.y, edge.y)) * openings;
    let split = select(0.5, 0.333, variant % 3.0 > 1.5);
    let splitAt = select(split, centre.x + (split - 0.5) * width * 2.0, windowLayout > 0.5);
    // Integrate the finite width of a glazing bar. A single edge
    // smoothstep made it half opaque even after it shrank below a pixel.
    let mullion = 1.-(1.-smoothstep(.008-footprint.x,.008+footprint.x,abs(q.x-splitAt)))*min(1.,.016/footprint.x);
    var pane = inner * mullion;
    var pocket = 0.0;
    var paneShade = 1.0;
    var revealNormal = in.N;
    var revealLight = 1.;
    var paneUV = q;
    var brushed = 0.;
    var edgeSlope = vec2f(0.);
    var gasket = 0.;
    var interiorLight = vec3f(1.0);
    var transmission = 1.;
    var skyFacing = 0.0;
    var officeLight = 0.;
    var roomBounce = vec3f(0.);
    var blindOffset = 0.;
    let solidWall = clamp(1.0 - plain, 0.0, 1.0);
    let resolved = (1.0 - smoothstep(0.055, 0.23, max(footprint.x, footprint.y))) * solidWall;
    if (resolved * box > 0.0) {
      let U = normalize(grad + vec3f(1e-8));
      let V = normalize(vec3f(0.0, 1.0, 1e-8) - in.N * in.N.y);
      let eye = normalize(frame.cameraPos - in.P);
      skyFacing = smoothstep(-0.09,0.32,reflect(-eye,in.N).y);
      let depth = select(select(select(select(.135,.19,house), .385, loggia), 0.045, finish > 3.5), .315, lobby) * resolved / max(f.zw, vec2f(0.5));
      paneUV -= vec2f(dot(eye,U), dot(eye,V)) * depth / max(dot(eye,in.N), 0.16);
      let aperture = vec2f(width,height);
      let edgeBack = aperture - abs(paneUV - centre);
      let clear = smoothstep(-footprint, footprint, edgeBack);
      // A folded return, metallic land and an EPDM gasket at the pane.
      // All three follow the actual ray intersection behind the opening.
      if(!tower){
        let span=footprint*f.zw;
        let rim=edgeBack*f.zw;
        let inset=(frameWidth-edgeBack)*f.zw;
        let axis=select(0.,1.,inset.y>inset.x);
        let px=mix(span.x,span.y,axis);
        let into=max(inset.x,inset.y);
        let front=min(rim.x,rim.y);
        let cut=1.-smoothstep(.003-px,.006+px,abs(into-.004));
        gasket=cut*min(1.,.009/px)*resolved;
        let radius=max(.0001,min(front,into-.009));
        // The centre mullion is separated from the outer die. Clamping
        // negative distances to zero used to bevel the entire crossbar.
        let land=smoothstep(-px,.003+px,into)*smoothstep(-px,.003+px,front);
        let intensity=(1.-smoothstep(.002-px,.008+px,radius))*min(1.,.011/px)*resolved*land;
        let slope=select(-1.,1.,front<into-.009);
        edgeSlope=sign(paneUV-centre)*vec2f(1.-axis,axis)*intensity*slope;
        let linear=mix(wallM.y,wallM.x,axis);
        brushed=(skyNoise(vec2f(linear*4.,into*192.))-.5)*(1.-smoothstep(.005,.023,px));
      }
      let inside = smoothstep(-footprint, footprint, edgeBack - frameWidth);
      var bar = 1.-(1.-smoothstep(.008-footprint.x,.008+footprint.x,abs(paneUV.x-splitAt)))*min(1.,.016/footprint.x);
      if (tower) {
        // Fixed panes alternate with a top-hung vent. The vent follows the
        // glass plane rather than floating at the front of the reveal.
        let ventBay = fract((bayNumber+variant)/3.)<.25;
        let distM = abs((paneUV.y-centre.y-height)*f.w+.48);
        let px = footprint.y*f.w;
        let vent = (1.-smoothstep(.027-px,.027+px,distM))*min(1.,.054/px);
        bar = select(1.,1.-vent,ventBay);
      }
      if (house && windowLayout < 1.5) {
        // A narrow transom behind the outer masonry reveal.
        let crossbar = abs((paneUV.y-centre.y-height*.54)*f.w);
        let px = footprint.y*f.w;
        bar *= 1.-(1.-smoothstep(.025-px,.025+px,crossbar))*min(1.,.05/px);
      }
      if (lobby) {
        let upper = abs(paneUV.y - .585);
        let transom = smoothstep(.013-footprint.y,.013+footprint.y,upper);
        let doorSeam = abs(abs(paneUV.x-.5)-.24);
        let uprights = smoothstep(.012-footprint.x,.012+footprint.x,doorSeam);
        bar = transom*select(bar,uprights,sectionTone>.38);
      }
      if (loggia) {
        let sideBar = abs(abs(paneUV.x - centre.x)-width*0.52);
        bar = 1.-(1.-smoothstep(.013-footprint.x,.013+footprint.x,sideBar))*min(1.,.026/footprint.x);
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
      // At oblique angles the view ray hits a jamb or sill before
      // reaching the glass. Shade that surface in its actual direction.
      if (pocket > .001) {
        let rayStep = paneUV-q;
        let reach = (aperture-sign(rayStep)*(q-centre))/max(abs(rayStep),vec2f(.00001));
        let jamb = smoothstep(-.09,.09,reach.y-reach.x);
        let side = -sign(rayStep.x)*U;
        let horizontal = -sign(rayStep.y)*V;
        revealNormal = normalize(in.N*.19+mix(horizontal,side,jamb));
        let inset = clamp(min(reach.x,reach.y),0.,1.);
        revealLight = (.89-.42*inset)*(.8+.2*revealNormal.y);
      }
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
        // Blinds hang inside the reveal. A low sun and an oblique view
        // should not move the blind with the exterior mullion.
        blindOffset=clamp(rayIn.y*.115,-.36,.36)*resolved;
        var extent = max(aperture*f.zw + vec2f(0.35,0.44), vec2f(0.6));
        var origin = local;
        // Opaque office buildings with punched openings have the same
        // continuous floor behind the wall as a glazed tower. Do not
        // terminate the room at each mullion or light a flat side panel.
        let suiteInterior=officeWall && in.uv.y>=0. && plain<.5;
        if (suiteInterior) {
          // The office spans three bays, with partitions only at the ends.
          // Place the lowered ceiling and the floor relative to the slab.
          let column = fract((bayNumber+variant+.5)/3.)*3.-1.5;
          origin = vec2f(local.x+column*f.z,(paneUV.y-.46)*f.w);
          extent = vec2f(1.5*f.z,.425*f.w);
        }
        let sideT = (extent - sign(rayIn)*origin) / max(abs(rayIn),vec2f(0.001));
        let roomDepth = select(clamp(f.z*1.1,2.1,4.5),4.8,suiteInterior);
        let travel = min(roomDepth,min(sideT.x,sideT.y));
        let hit = origin + travel*rayIn;
        let corner = abs(hit)/extent;
        let soft = 0.05 + 1.5*max(footprint.x,footprint.y);
        let edges = smoothstep(vec2f(1.0-soft),vec2f(1.0+soft),corner);
        let hitsSide = 1.0-smoothstep(roomDepth-soft,roomDepth+soft,min(sideT.x,sideT.y));
        let horizontal = select(vec3f(1.1,1.08,1.02),vec3f(0.46,0.38,0.31),rayIn.y<0.0);
        let walls = mix(vec3f(0.81,0.85,0.89),horizontal,smoothstep(-soft,soft,sideT.x-sideT.y));
        let ambient = mix(vec3f(0.52,0.57,0.62),walls,hitsSide) * (1.0 - 0.37 * edges.x*edges.y);
        interiorLight = mix(vec3f(1.0),ambient,resolved);
        // The furnished set lives on the back wall of the ray-intersected
        // room. Jambs, ceiling, shutters and glass stay in front of it.
        let roomPx=max(footprint.x*f.z,footprint.y*f.w)*(1.+.36*travel);
        let furnished=mat.kitLevel*resolved*(1.-hitsSide)*(1.-smoothstep(.076,.285,roomPx));
        if(furnished>.002){
          var wallUV=.5+.5*hit/extent;
          let seed=skyHash(vec2f(floor(in.uv.y)+buildingSeed,select(bayNumber,bayGroup,suiteInterior||lobby)));
          if(suiteInterior||lobby){
            // One furnished suite per three-bay office. The blinds, furniture
            // and floor align across mullions instead of restarting each pane.
            let zoom=.75+.24*seed;
            wallUV.x=wallUV.x*zoom+(1.-zoom)*fract(seed*73.);
            wallUV.y=wallUV.y*(.88+.12*seed)+.047;
          }
          if(seed>.5){wallUV.x=1.-wallUV.x;}
          let patchUV=clamp(vec2f(wallUV.x,1.-wallUV.y),vec2f(.04),vec2f(.96));
          let level=clamp(log2(max(1.,roomPx*320.)),0.,6.);
          let room=textureSampleLevel(facadeKitMap,smpLinearClamp,patchUV*.5+vec2f(select(0.,.5,business),.5),level).rgb;
          let kelvin=mix(vec3f(1.14,.93,.749),vec3f(.813,.978,1.114),seed);
          let furnishing=(room*room*1.97+.056)*kelvin;
          interiorLight=mix(interiorLight,furnishing,furnished*(.83+.16*seed));
        }
        if (suiteInterior) {
          // Light trays sit on the ceiling. Desks and partitions occupy
          // the back wall. Filter with the ray footprint at the hit depth.
          let blur = min(.6,max(footprint.x*f.z,footprint.y*f.w)*(1.+.42*travel));
          let sharp = (1.-smoothstep(.15,.6,blur))*resolved;
          let ceiling = hitsSide*smoothstep(-soft,soft,sideT.x-sideT.y)*step(.0,rayIn.y);
          // Fit-out is shared by a whole suite. Square panels and long
          // battens sit in the same ceiling grid, behind the glass.
          let modular=suiteTone>.57;
          let pitch=select(vec2f(2.4,1.8),vec2f(1.8,1.8),modular);
          let size=select(vec2f(.62,.13),vec2f(.295),modular);
          let grid=abs(fract(vec2f(hit.x,travel)/pitch+vec2f(.5,.04))-.5)*pitch;
          let tray=1.-smoothstep(size-blur,size+blur,grid);
          let desk = 1.-smoothstep(-.79-blur,-.79+blur,hit.y);
          let divide = 1.-smoothstep(.052-blur,.052+blur,abs(abs(hit.x)-.82));
          let partitionMask = (1.-hitsSide)*max(desk,divide);
          let baySwitch=smoothstep(.21,.49,suiteTone);
          // A recessed partition and a row of desks have a different
          // parallax from the rear wall. Clip at whichever wall is nearer.
          let deskDepth=1.38+suiteTone*.86;
          let work=origin+rayIn*deskDepth;
          let u=abs(fract(work.x/1.62+.5)-.5)*1.62;
          let v=work.y+extent.y;
          let screen=1.-smoothstep(vec2f(.296,.18)-blur,vec2f(.296,.18)+blur,vec2f(u,abs(v-1.07)));
          let counter=1.-smoothstep(.052-blur,.052+blur,abs(v-.754));
          let divider=1.-smoothstep(.06-blur,.06+blur,abs(u-.73));
          let visible=sharp*smoothstep(deskDepth-blur,deskDepth+blur,travel);
          let workMask=max(max(screen.x*screen.y,counter),divider*(1.-smoothstep(1.1,1.3,v)))*visible;
          let tint=mix(vec3f(1.,.76,.49),vec3f(.72,.89,1.),suiteTone);
          roomBounce=tint*(.008+.027*baySwitch)*sharp*(.6+.4*ceiling)*(1.-.92*workMask);
          interiorLight*=1.-.69*workMask;
          transmission*=1.-.87*workMask;
          officeLight = tray.x*tray.y*ceiling*sharp*(.18+.82*baySwitch);
          let beam=1.-smoothstep(.054,.125+blur,abs(abs(hit.x)-extent.x+.16));
          interiorLight*=1.-.34*beam*sharp*ceiling;
          interiorLight *= 1.+.37*ceiling*sharp-.53*partitionMask*sharp;
          // A partition seen at grazing incidence used to be a solid
          // emissive rectangle. Evaluate the jamb, sill and floor joint
          // at the ray hit, so they move behind the outer frame.
          let onSide=hitsSide*(1.-smoothstep(-soft,soft,sideT.x-sideT.y))*sharp;
          let elevationM=hit.y+extent.y;
          let crown=extent.y-hit.y;
          let reachM=travel-(.94+.87*suiteTone);
          let sideFrame=vec2f(abs(reachM)-.85,abs(elevationM-1.49)-.67);
          let panel=1.-smoothstep(-blur,.012+blur,max(sideFrame.x,sideFrame.y));
          let rim=1.-smoothstep(.012-blur,.034+blur,abs(max(sideFrame.x,sideFrame.y)));
          let stile=1.-smoothstep(.012-blur,.026+blur,abs(reachM));
          let glassStrip=1.-smoothstep(.023-blur,.063+blur,abs(elevationM-1.24));
          let sideGlazing=mix(vec3f(.16,.231,.285),vec3f(.38,.46,.48),glassStrip);
          let edgeDark=(1.-smoothstep(.013,.26+blur,crown))*.31+
                       (1.-smoothstep(.037,.37+blur,elevationM))*.66;
          let wallGlow=.43+.37*smoothstep(.45,2.35,elevationM)+.21*cos(3.15*travel+suiteTone);
          let wallShade=mix(vec3f(wallGlow),sideGlazing,panel)*(1.-.7*max(rim,stile*panel))*(1.-edgeDark);
          interiorLight*=mix(vec3f(1.),wallShade,onSide);
          let cove=(1.-smoothstep(.012,.039+blur,abs(crown-.185)))*min(1.,.049/max(blur,.001));
          officeLight+=.34*onSide*cove*baySwitch;
          let taskGlow=exp(-1.7*abs(v-1.14))*screen.x*visible;
          roomBounce+=vec3f(.004,.012,.018)*taskGlow*(1.-frame.night);
          transmission*=1.-.14*onSide*(1.-panel);

        }else if(house){
          // A second plane behind the outer sash. Folding curtains live
          // in room coordinates, so their gap slides behind the fixed frame.
          let depthM=.29+.16*sectionTone;
          let curtainX=origin.x+rayIn.x*depthM;
          let px=max(footprint.x*f.z,.001);
          let seed=skyHash(floor(in.uv)+buildingSeed*.032);
          let fabric=smoothstep(.06+.81*seed-px,.08+.81*seed+px,abs(curtainX));
          let folds=cos(curtainX*44.4+seed*5.)*(1.-smoothstep(.024,.069,px));
          let sheer=mix(vec3f(.91,.782,.655),vec3f(.775,.89,.973),sectionTone);
          let screen=fabric*resolved*smoothstep(depthM,depthM+.055,travel);
          interiorLight=mix(interiorLight,sheer*(1.68+.31*folds),screen*.74);
          // Transmitted light falls off towards the floor. Dense folds
          // absorb more of it, unlike the room-facing diffuse reflection.
          // Door opening on the back wall, with sunlit fabric in front.
          let blur=min(.48,max(px,footprint.y*f.w)*(1.+.46*travel));
          let door=abs(vec2f(hit.x-(seed-.5)*1.36,hit.y+extent.y-1.04));
          let back=1.-smoothstep(vec2f(.435,1.04)-blur,vec2f(.435,1.04)+blur,door);
          let opening=back.x*back.y*(1.-hitsSide);
          let shade=mix(.54,1.,smoothstep(-1.2,.6,hit.y))*(1.-.83*opening);
          let daylight=mix(vec3f(.96,.758,.54),vec3f(.691,.836,.947),seed);
          roomBounce=mix(daylight*.069*shade,sheer*(.091+.037*folds),screen)*resolved;
          transmission*=mix(1.,.46+.16*folds,screen);
          transmission*=mix(1.,.58+.54*smoothstep(-1.2,1.1,hit.y),resolved);
        }
      }
    }
    // Far off, each axis box-filtered over the pixel's footprint (the exact share of the pixel the
    // windows cover across, and up): a row of windows stays a row as long as the floors are wider
    // than a pixel, and only an axis that is truly below a pixel averages out. (A single average
    // for both axes turned every tower beyond a few hundred metres into one flat grey.)
    var area = pane;
    if (distant > 0.) {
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
    area = clamp(fx, 0.0, 1.0) * clamp(fy, 0.0, 1.0) * 0.91 * spaced;
    }
    let glazing = mix(pane, area, distant) * clamp(1.0 - plain, 0.0, 1.0);
    let frameMask = (box - pane) * (1.0 - distant) * clamp(1.0 - plain, 0.0, 1.0);
    var framePaint = select(vec3f(0.54, 0.55, 0.54), vec3f(0.16, 0.18, 0.19), variant % 2.0 > 0.5);
    if (tower) { framePaint=metalFinish*.84; }
    if (business) { framePaint=mix(framePaint,anodic,select(.38,.81,lobby)); }
    let trim = clamp(frameMask - pocket, 0.0, 1.0);
    if(officeWall && !tower && !lobby && plain<.5 && finish<3.5 && in.uv.y>=1.){
      let metric=footprint*f.zw;
      let dist=(centre.y-height-q.y)*f.w;
      let face=max(.16,dot(in.N,frame.sunDir));
      let shadeLength=clamp(.125*max(0.,frame.sunDir.y)/face,.02,.37);
      let below=smoothstep(-metric.y,.012+metric.y,dist);
      let occlusion=below*(1.-smoothstep(.065,.17+metric.y,dist));
      let shadow=below*(1.-smoothstep(shadeLength+.038-metric.y,shadeLength+.07+metric.y,dist))*step(1.5,windowLayout);
      var wash=0.;
      if(below>.001 && dist<.47+metric.y){
        let flow=skyNoise(vec2f(wallM.x*6.8,wallM.y*.55)+buildingSeed*.013);
        wash=below*(1.-smoothstep(.07,.47+metric.y,dist))*smoothstep(.46,.83,flow);
      }
      paint*=1.-closeBlock*(.24*occlusion+.19*shadow*smoothstep(.05,.33,face)+.115*wash);
      rough=clamp(rough+.16*wash*closeBlock,.19,.95);
      // A folded sill pan ends just outside each jamb. Its turned
      // edge, recessed drip and end dam resolve independently in metres.
      let lipPx=max(metric.x,metric.y);
      if(dist>-.02-metric.y && dist<.18+metric.y && lipPx<.145){
        let over=(edge.x-width)*f.z;
        let cap=1.-smoothstep(.054-metric.x,.067+metric.x,over);
        let nose=1.-smoothstep(.034-metric.y,.043+metric.y,abs(dist-.041));
        let hem=1.-smoothstep(.007-metric.y,.012+metric.y,abs(dist-.062));
        let dam=1.-smoothstep(.006-metric.x,.012+metric.x,abs(over-.039));
        let band=cap*nose*openings*(1.-smoothstep(.036,.145,lipPx));
        let glint=1.-smoothstep(.0,.037+metric.y,dist);
        let aluminium=mix(anodic,vec3f(.49,.49,.46),.23+.42*glint);
        paint=mix(paint,aluminium*(1.-.49*hem-.33*dam),band);
        metal=mix(metal,.63,band);
        rough=mix(rough,.29,band);
      }
    }
    // Project the upper storey's sill along the actual solar vector.
    // The same calculation covers the wall just above the next lintel,
    // so the shadow does not restart at a storey boundary. A narrow
    // sill casts a finite shadow rather than a stripe across the wall.
    if(!tower && !loggia && !lobby && !entrance && windowLayout<1.5 &&
       finish<3.5 && closeBlock>.001 && in.uv.y>=0.){
      let metric=max(footprint*f.zw,vec2f(.001));
      let normalSun=dot(in.N,frame.sunDir);
      let sunRise=frame.sunDir.y;
      let sillLevel=centre.y-height;
      let below=fract(sillLevel-q.y)*f.w;
      let overhang=select(.142,.21,business);
      let direct=smoothstep(.0,.22,normalSun)*smoothstep(.0,.14,sunRise);
      let shadowHeight=min(.72,overhang*max(.0,sunRise)/max(.12,normalSun));
      if(below<.8+metric.y){
        let tangent=normalize(grad+vec3f(1e-8));
        let crossLight=dot(tangent,frame.sunDir);
        let x=(q.x-centre.x)*f.z;
        let end=width*f.z+.084;
        let trace=abs(x+below*crossLight/max(.14,sunRise))-end;
        let penumbra=metric+.017+below*.034;
        let taper=1.-smoothstep(-penumbra.x,penumbra.x,trace);
        let castMask=1.-smoothstep(shadowHeight-penumbra.y,shadowHeight+penumbra.y,below);
        let cavity=(1.-smoothstep(.014,.29+metric.y,below))*
          (1.-smoothstep(.0,.12+metric.x,abs(x)-end));
        let strength=closeBlock*openings*(1.-smoothstep(.21,.78,metric.y));
        let shade=strength*(.38*taper*castMask*direct+select(.21,.07,officeWall)*cavity);
        paint*=vec3f(1.)-shade*vec3f(1.,.92,.79);
      }
    }
    paint = mix(paint * mix(1.,revealLight,pocket), framePaint * paneShade, trim);
    s.normal = normalize(mix(s.normal,revealNormal,pocket));
    let frameAxis=normalize(grad+vec3f(1e-8));
    let edgeNormal=frameAxis*edgeSlope.x+vec3f(0.,edgeSlope.y,0.);
    s.normal=normalize(s.normal+edgeNormal*.76*trim);
    paint*=1.+trim*(.16*brushed+.27*length(edgeSlope)-.75*gasket);
    rough=mix(rough,clamp(.275+.12*brushed+.34*gasket,.2,.71),trim);
    metal=mix(metal,.58*(1.-gasket),trim);
    var glass = mix(vec3f(0.035, 0.065, 0.085), vec3f(0.09, 0.14, 0.18), variant / 7.0);
    if (business) {
      let tint = select(vec3f(.068,.143,.158),vec3f(.104,.146,.192),variant>3.);
      let smoke=select(vec3f(.123,.112,.099),vec3f(.063,.086,.099),variant>4.);
      let paneTint=select(tint,smoke,variant==0.||variant==3.||variant==6.);
      glass=mix(glass,paneTint,select(.78,.43,lobby));
    }
    if (tower) {
      // Neutral silver, blue-green and warm low-emissivity coatings.
      let tint = select(vec3f(.053,.102,.137),vec3f(.055,.133,.133),variant==1. || variant==6.);
      glass = select(tint,vec3f(.139,.122,.104),variant==2. || variant==5.);
    }
    if(housing){
      let lowE=mix(vec3f(.061,.106,.127),vec3f(.072,.139,.139),enamel);
      glass=mix(glass,lowE,select(.24,.76,loggia));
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
      var blindDown = select(0.0, 0.25 + 0.6 * fract(life * 7.31), life > 0.58 && !lobby);
      var blindColour = select(vec3f(0.42, 0.39, 0.33), vec3f(0.30, 0.31, 0.32), tone > 0.6);
      if(officeWall && !lobby){
        // A motorised bank shares its drop. Manually adjusted shades
        // differ by at most a few centimetres across adjacent windows.
        let sun=smoothstep(.02,.65,dot(in.N,frame.sunDir))*smoothstep(.0,.23,frame.sunDir.y);
        // Avoid saturating a whole sun-facing elevation. A second,
        // static setting retains the difference between offices even
        // when direct sun has closed several banks at once.
        let setting=fract(suiteTone*11.37+sectionTone);
        let drop=smoothstep(.32,.99,suiteTone+.13*sun)*(.54+.46*setting);
        let slack=select(0.,(life-.5)*.056,elevation>.42);
        blindDown=drop*(.96+slack);
        blindColour=mix(vec3f(.29,.318,.329),vec3f(.51,.455,.36),.78*elevation+.22*suiteTone);
      }
      let paneTop = centre.y + height;
      let blindEdge = paneTop - blindDown * 2.0 * height - blindOffset/max(f.w,.5);
      let blind = smoothstep(blindEdge - footprint.y, blindEdge + footprint.y, paneUV.y) * smoothstep(0.,.035,blindDown) * nearBy;
      // Folded blinds behind the pane, band-limited in storey coordinates.
      let slats = 1.0 - smoothstep(0.18,0.55,footprint.y*f.w*12.0);
      let fold = 1.0 + 0.13*cos((paneUV.y-blindEdge)*f.w*75.398)*slats;
      let hemM=(paneUV.y-blindEdge)*f.w;
      let aa=footprint.y*f.w;
      let rail=(1.-smoothstep(.015-aa,.015+aa,abs(hemM-.018)))*min(1.,.03/aa);
      let cloth=blindColour*fold*(1.-.64*rail);
      glass = mix(glass, cloth, blind * 0.55);
      roomBounce*=1.-.91*blind;
      officeLight*=1.-.95*blind;
      transmission*=mix(1.,.28*fold,blind);
      // Blinds modify the transmitted room, never the exterior coating.
      // Slightly bowed panes break the perfectly mirrored reflection of a
      // whole tower. Suppress the perturbation before a bay becomes subpixel.
      // The displacement slope vanishes towards each clamped corner.
      // Curtain walls already have a separate flex term below.
      let uvGlass=clamp((paneUV-centre)/max(vec2f(width,height),vec2f(.01)),vec2f(-1.),vec2f(1.));
      let sag=uvGlass*(1.-uvGlass.yx*uvGlass.yx)*select(.003+.004*tone,0.,tower);
      let slope=(sag+vec2f(tone-.5,life-.5)*.003)*(.83-.62*smoothstep(.016,.07,max(footprint.x,footprint.y)));
      s.normal=normalize(s.normal+vec3f(-in.N.z*slope.x,slope.y,in.N.x*slope.x)*glazing*resolved);
      if (resolved > 0.0 && glazing > 0.0 && !tower) {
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
        transmission*=mix(1.,.45+.19*folds,textile);
        let viewDir = normalize(frame.cameraPos-in.P);
        let grazing = 1.0-clamp(dot(viewDir,s.normal),0.0,1.0);
        let reflected = reflect(-viewDir,s.normal);
        let skyWeight = smoothstep(-0.22,0.19,reflected.y);
        let cool = mix(vec3f(.045,.066,.071),vec3f(.22,.36,.48),skyWeight);
        glass = mix(glass,cool,(0.12+0.46*grazing*grazing)*resolved);
        glassSpec *= 1.0+0.55*grazing*resolved;
      }
      glass *= paneShade;
      if(house && resolved>.01 && glazing>.001){
        // Broad reflected skylight and the second spacer of a sealed
        // double-glazed unit remain in front of the transmitted interior.
        let span=footprint*f.zw;
        let dist=(vec2f(width,height)-abs(paneUV-centre)-vec2f(frameWidth))*f.zw;
        let edgeDist=min(dist.x,dist.y);
        let px=min(.11,max(span.x,span.y));
        let spacer=(1.-smoothstep(.005-px,.005+px,abs(edgeDist-.023)))*min(1.,.01/px);
        let daylight=smoothstep(.01,.26,frame.sunDir.y);
        let sky=mix(vec3f(.048,.055,.047),vec3f(.212,.275,.347),skyFacing);
        glass=mix(glass,sky,daylight*resolved*.18);
        glass=mix(glass,vec3f(.315,.3,.278),spacer*resolved);
        glassSpec*=1.+.36*resolved;
        s.envIntensity*=1.+.47*daylight*resolved;
      }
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
        // Keep the glass polished behind a resolved, matte rubber seal.
        let polish=select(.097,.074,officeWall)+.021*tone;
        glassRough=mix(glassRough,mix(polish,.36,rubber),resolved);
        glassSpec=mix(glassSpec,select(1.95,2.83,officeWall)+.43*sectionTone,resolved)*(1.-.83*rubber);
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
    if (tower) {
      // Use the live environment probe already bound to the material.
      // Modulate the indirect term only, keeping direct highlights stable.
      let coat = glazing*(1.-pier);
      s.envIntensity *= 1.+(1.-frame.night)*(.96*coat+.31*cassette*(1.-glazing));
      glassRough = mix(glassRough,.099,closeBlock*.58);
      // Reflect the same sky as the view. A shallow ceramic frit band
      // screens the floor edge behind each pane. Outer glass remains glossy.
      let v=normalize(frame.cameraPos-in.P);
      let facing=clamp(dot(v,in.N),0.,1.);
      let sky=clamp(reflect(-v,s.normal).y*.83+.48,0.,1.);
      let day=smoothstep(.025,.31,frame.sunDir.y)*(1.-frame.night);
      let edgeY=(paneUV.y-centre.y+height)*f.w;
      let px=footprint.y*f.w;
      let frit=(1.-smoothstep(.078-px,.16+px,edgeY))*resolved;
      let coatTint=mix(vec3f(.085,.128,.15),vec3f(.23,.34,.405),sky);
      let transmission=day*coat*resolved;
      glass=mix(glass,glass*.84+coatTint*(.15+.17*(1.-facing)),transmission);
      // Insulating units bow slightly between their fixed edges. Pane
      // normals perturb the live probe and specular light together.
      let anch=(q-centre)/vec2f(max(width,.01),max(height,.01));
      let strain=clamp(1.-anch*anch,vec2f(0.),vec2f(1.));
      // As panes become small, integrate the shallow bow instead of
      // projecting a full-strength bend into a few distant pixels.
      let bow=(.0018+.0028*sectionTone)*(1.-smoothstep(.013,.068,max(footprint.x,footprint.y)));
      let flex=vec2f(anch.x*strain.y,anch.y*strain.x)*bow;
      let tangent=vec3f(-in.N.z,0.,in.N.x);
      s.normal=normalize(s.normal+(tangent*flex.x+vec3f(0.,flex.y,0.))*coat*closeBlock);
      let edgeShade=smoothstep(.69,.99,max(abs(anch.x),abs(anch.y)));
      let spec=select(vec3f(.76,.96,1.12),vec3f(1.04,1.02,.916),variant==5.||variant==2.);
      let coatColour=spec*(1.+day*(.1*mineralValue-.16*edgeShade));
      glass*=mix(vec3f(1.),coatColour,coat*closeBlock);
      glass=mix(glass,metalFinish*.46,frit*.52);
      s.envIntensity *= 1.+transmission*(.26+.24*(1.-facing));
      glassSpec *= 1.+.17*transmission;
      // Keep daylight from the room visible in the shade of other towers.
      // Exterior reflections still come from the actual environment probe.
    }
    if(officeWall && !lobby && glazing>.001){
      // Bronze solar-control glass, marine green, or silver reflective
      // glazing. Tint the transmitted light, retaining reflected neighbours.
      let skycoat=select(vec3f(.74,1.12,.98),vec3f(.85,.99,1.12),elevation>.45);
      let smoked=select(skycoat,vec3f(1.28,1.035,.797),champagne);
      let mineral=select(smoked,vec3f(1.17,1.138,1.065),silver);
      let zone=fract((floor(in.uv.y)+variant)*.587+elevation);
      let coatFade=(1.-frame.night)*(.84+.135*resolved);
      let angleTint=clamp(.65+.35*abs(dot(in.N,normalize(frame.cameraPos-in.P))),0.,1.);
      glass*=mix(vec3f(1.),mineral*(.925+.15*zone),coatFade*angleTint);
      s.envIntensity*=mix(1.,select(select(.9,1.08,champagne),1.31,silver),coatFade);
    }
    if(officeWall && !tower && !lobby && glazing>.001){
      let day=smoothstep(.03,.32,frame.sunDir.y)*(1.-frame.night);
      let specular=glazing*day*(.83+.41*sectionTone);
      glassRough=mix(glassRough,.107,.54*resolved);
      s.envIntensity*=1.+1.26*specular;
      glassSpec*=1.+.38*specular;
    }
    // Exterior safety rails sit in front of the recessed glass. Work
    // in metres on the outer wall, before the perspective offset into
    // the room. Integrate thin bars as their spacing falls below a pixel.
    var railing = 0.0;
    var guardNormal=in.N;
    var guardTone=1.;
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
      let run=abs(fract((u+.48)/.96)-.5)*.96;
      let posts=(1.-smoothstep(.018-pixel.x,.022+pixel.x,run))*min(1.,.042/pixel.x);
      let lower=(1.-smoothstep(.014-pixel.y,.02+pixel.y,abs(y-.115)))*min(1.,.034/pixel.y);
      let shoe=(1.-smoothstep(.043,.057+pixel.x,run))*(1.-smoothstep(.09,.122+pixel.y,y))*min(1.,.084/pixel.x);
      // The frameless variant retains its top rail and panel clips.
      let laminated=enamel>.68;
      let balusters=select(max(max(lower,shoe),max(screen,posts)*fence),max(shoe,posts*fence*.61),laminated);
      if(laminated){
        let guard=box*fence*resolved;
        let tint=mix(vec3f(.069,.145,.145),vec3f(.183,.248,.274),enamel);
        glass=mix(glass,tint,.39*guard);
        glassSpec+=.42*guard;
        glassRough=mix(glassRough,.082,guard);
      }
      railing = clamp(max(cap,balusters)*box*resolved,0.0,1.0);
      // Round the handrail and pickets in wall space. The highlight
      // travels across each tube with the sun. Suppress subpixel normals.
      let U=normalize(grad+vec3f(1e-8));
      let V=vec3f(0.,1.,0.);
      let rodX=(fract(u/.129+.5)-.5)*.129;
      let postX=(fract((u+.48)/.96)-.5)*.96;
      let across=select(rodX/.008,postX/.022,posts>.15);
      let tubeX=clamp(across,-.96,.96)*(1.-smoothstep(.005,.027,pixel.x));
      let tubeY=clamp((y-.97)/.026,-.96,.96)*(1.-smoothstep(.015,.068,pixel.y));
      let upright=in.N*sqrt(max(.001,1.-tubeX*tubeX))+U*tubeX;
      let hand=in.N*sqrt(max(.001,1.-tubeY*tubeY))+V*tubeY;
      guardNormal=normalize(mix(mix(in.N,upright,fence*(1.-shoe)),hand,cap));
      guardTone=1.-.32*shoe-.17*posts*(1.-cap)+.18*tubeY*cap;
      let baseContact=1.-smoothstep(.024,.155+pixel.y,y);
      glass*=1.-.35*baseContact*resolved;
      let gapM=.19;
      let sunFacing=max(.08,dot(frame.sunDir,in.N));
      let shadowY=y+gapM*frame.sunDir.y/sunFacing;
      let shadowX=u+gapM*dot(frame.sunDir,U)/sunFacing;
      let pen=max(.008,.012+pixel.x);
      let castRail=1.-smoothstep(.014,.032+pixel.y,abs(shadowY-.97));
      let castBar=1.-smoothstep(.003,pen,abs(fract(shadowX/.129+.5)-.5)*.129);
      let mask=select(castBar*fence,0.,laminated);
      glass*=1.-.25*max(castRail,mask)*resolved*smoothstep(.08,.37,sunFacing)*(1.-smoothstep(.016,.052,pixel.x));
      // Occlusion is on the inner pane, offset from the rail itself.
      let shade=(1.-smoothstep(.031,.089+pixel.y,abs(y-.89)))*min(1.,.12/pixel.y);
      glass*=1.-.38*shade*resolved;
    }
    s.normal = normalize(s.normal - bump*(1.0-glazing)*(1.0-trim));
    // Keep the room visible head-on. At grazing angles more energy
    // leaves via the reflected probe and less through the interior.
    let nv=clamp(abs(dot(normalize(frame.cameraPos-in.P),s.normal)),0.,1.);
    let grazingGlass=pow(1.-nv,5.);
    let outside=glazing*resolved*(1.-pier)*(1.-railing);
    // The darker spacer and the edge seal are behind the outer pane.
    // The low-iron edge has a longer optical path at oblique angles.
    // Use the signed dimensions of this opening, not whole-storey UVs.
    if(outside>.001 && !lobby){
      let size=vec2f(max(.01,width),max(.01,height));
      let edge=size-abs(q-centre);
      let spacer=1.-smoothstep(-footprint,size*.042+footprint,edge-size*.035);
      let band=max(spacer.x,spacer.y)*outside;
      let thickness=clamp(.29+.71*(1.-nv),0.,1.);
      let tint=mix(vec3f(.79,.90,.94),vec3f(.48,.82,.79),thickness);
      let rollOff=smoothstep(.04,.35,frame.sunDir.y)*(1.-frame.night);
      let lower=1.-smoothstep(.008,.079+footprint.y,q.y-centre.y+height);
      var film=lower*outside*rollOff;
      if(film>0.){
        let residue=terrainNoise(vec2f(wallM.x*4.26,wallM.y*.44)+vec2f(variant,.1));
        film*=smoothstep(.26,.79,residue);
      }
      glass*=mix(vec3f(1.),tint,band);
      glass+=vec3f(.014,.015,.014)*film;
      glassRough=clamp(glassRough+.054*band+.122*film,.035,.88);
      // A slight change in reflected direction adjacent to the seal.
      // Keep neighbouring panes aligned and the outer frame undisturbed.
      let edgeSlope=sign(q-centre)*spacer;
      let deflection=vec3f(-in.N.z,0.,in.N.x)*edgeSlope.x+vec3f(0.,edgeSlope.y,0.);
      s.normal=normalize(s.normal-deflection*(.0038*band*closeBlock));
    }
    let transmittance=1.-outside*(.095+.81*grazingGlass);
    glass*=transmittance;
    // The shared lighting scales both F0 and F90 with intensity.
    // Limit the combined environment gain towards grazing incidence.
    let gain=max(1.,glassSpec*s.envIntensity);
    let fr=.04+.96*grazingGlass;
    let capped=min(1.,.96/(gain*fr));
    glassSpec*=mix(1.,capped,outside);
    s.albedo = mix(paint, glass, glazing);
    s.roughness = mix(rough, glassRough, glazing);
    s.metalness = mix(metal, 0.0, glazing);
    s.specularIntensity = mix(0.6, glassSpec, glazing);
    let railFinish = select(vec3f(0.45,0.47,0.48),vec3f(0.15,0.17,0.18),variant>4.5);
    s.albedo = mix(s.albedo,railFinish*guardTone,railing);
    s.normal=normalize(mix(s.normal,guardNormal,railing));
    if(loggia && railing>.001){
      let y=(q.y-centre.y+height)*f.w;
      let gleam=(1.-smoothstep(.005,.016+footprint.y*f.w,abs(y-.982)))*min(1.,.022/(footprint.y*f.w));
      s.albedo*=1.+.87*gleam*railing;
    }
    s.roughness = mix(s.roughness,.34,railing);
    s.metalness = mix(s.metalness,.53,railing);
    // Continuous blue solar-control units, two horizontal rows per
    // storey. Keep the probe continuous across the slab cover. The
    // horizontal pressure cap and vertical silicone joint differ in width.
    var bandTransmission=1.;
    if(tower && f.x>=30. && f.x<32.){
      let px=max(vec2f(.0001),footprint*f.zw);
      let seamM=min(q.x,1.-q.x)*f.z;
      let rowM=(fract(in.uv.y*2.+.5)-.5)*.5*f.w;
      let railWidth=select(.048,.081,abs(q.y-.5)>.25);
      let rail=(1.-smoothstep(railWidth-px.y,railWidth+px.y,abs(rowM)))*min(1.,2.*railWidth/px.y);
      let seal=(1.-smoothstep(.016-px.x,.016+px.x,seamM))*min(1.,.032/px.x);
      let bead=(1.-smoothstep(.009-px.y,.009+px.y,abs(rowM-railWidth+.014)))*min(1.,.018/px.y);
      let joint=max(rail,seal);
      let daylight=smoothstep(.02,.29,frame.sunDir.y)*(1.-frame.night);
      let reflected=reflect(normalize(in.P-frame.cameraPos),in.N);
      let sky=smoothstep(-.18,.53,reflected.y);
      let backing=mix(vec3f(.011,.041,.075),vec3f(.048,.134,.259),sky);
      let unit=backing*(.966+.068*sectionTone)*transmittance;
      let strip=vec3f(.029,.047,.071)+vec3f(.15,.18,.218)*bead;
      let vision=unit+glass*glazing*mix(.46,.132,daylight);
      s.albedo=mix(vision,strip,joint);
      // Pressure bows each sealed insulating unit between its own four
      // restraints, not between the floor and the ceiling. Differentiate
      // a shallow (1-x²)(1-y²) patch in metres. Keep the shared aluminium
      // cap planar and fade the slope as the pane becomes subpixel.
      let cell=vec2f(2.*q.x-1.,fract(in.uv.y*2.)*2.-1.);
      let flexM=.00112+.00086*sectionTone;
      let slope=cell*(1.-cell.yx*cell.yx)*4.*flexM/vec2f(f.z,.5*f.w);
      let axis=vec3f(-in.N.z,0.,in.N.x);
      let roll=(1.-joint)*(1.-smoothstep(.018,.106,max(footprint.x,2.*footprint.y)));
      s.normal=normalize(in.N+(axis*slope.x+vec3f(0.,slope.y,0.))*roll);
      s.roughness=mix(.067+.019*sectionTone,.315,joint);
      s.metalness=.48*rail;
      s.specularIntensity=mix(min(1.57,.96/(fr*3.25)),.72,joint);
      s.envIntensity=mix(1.17+2.08*daylight,1.,max(joint,pier));
      metalFinish=vec3f(.164,.19,.223);
      bandTransmission=(1.-joint)*(1.-.56*daylight);
      // The central register of the shorter return has dark recessed
      // ventilation screens with individual slats and projecting ledges.
      if(f.x==31. && in.uv.y>=2.){
        let reach=(curtainPanes*.5-abs(in.uv.x-1.5*curtainPanes))*f.z;
        let local=fract((in.uv.y-2.)/1.5)*1.5*f.w;
        let signedY=min(local,.43*f.w-local);
        let opening=smoothstep(-px.x,px.x,reach)*smoothstep(-px.y,px.y,signedY);
        let louvre=fract(local/.157);
        let ridges=(1.-smoothstep(.04,.125,px.y))*(smoothstep(.32,.86,louvre)-.41);
        let reveal=smoothstep(.01,.34+px.y,min(reach,signedY));
        let postM=abs(fract(in.uv.x/3.+.5)-.5)*3.*f.z;
        let post=(1.-smoothstep(.031-px.x,.031+px.x,postM))*min(1.,.062/px.x);
        let anodised=vec3f(.026,.04,.055)*(.29+.71*reveal)*(1.+.94*ridges);
        let screen=mix(anodised,vec3f(.069,.084,.096),post);
        s.albedo=mix(s.albedo,screen,opening);
        s.roughness=mix(s.roughness,.53,opening);
        s.specularIntensity*=1.-.81*opening;
        s.envIntensity=mix(s.envIntensity,.67,opening);
        bandTransmission*=1.-opening;
      }
    }
    if (pier > .001) {
      // Brushed projecting fin, with a lit return facing the real sun.
      let bayPeriod=curtainPanes;
      let side=sign(.5-fract((in.uv.x+curtainOffset)/bayPeriod));
      let U=normalize(grad+vec3f(1e-8))*side;
      let bevel=4.*pier*(1.-pier)*resolved;
      let shine=clamp(dot(U,frame.sunDir),0.,1.);
      s.albedo=mix(s.albedo,metalFinish*(.78+.42*shine*bevel),pier);
      s.normal=normalize(mix(s.normal,normalize(in.N+U*bevel*.78),pier));
      s.roughness=mix(s.roughness,.31,pier);
      s.metalness=mix(s.metalness,.52,pier);
      s.specularIntensity=mix(s.specularIntensity,.79,pier);
    }
    if(house && trim>.001 && resolved>.01){
      // Twin tracks on the moving sash and a shadow at the rubber seal.
      let px=footprint*f.zw;
      let dist=(vec2f(width,height)-abs(paneUV-centre))*f.zw;
      let outer=min(dist.x,dist.y);
      let post=abs((paneUV.x-splitAt)*f.z);
      let sill=(paneUV.y-centre.y+height)*f.w;
      let depth=min(outer,post+.017);
      let a=max(px.x,px.y);
      let lip=(1.-smoothstep(.004-a,.009+a,abs(depth-.016)))*min(1.,.012/a);
      let channel=(1.-smoothstep(.005-a,.011+a,abs(depth-.036)))*min(1.,.016/a);
      let drain=(1.-smoothstep(.015,.034+px.x,abs(dist.x-.104)))
        *(1.-smoothstep(.004,.01+px.y,abs(sill-.025)))*min(1.,.014/px.y);
      let edgeTone=clamp(.94+.54*lip-.68*channel-.81*drain,.085,1.52);
      s.albedo*=mix(1.,edgeTone,trim*resolved);
      s.roughness=mix(s.roughness,.245+.27*channel,trim*resolved);
    }
    // Small cam latch on the meeting stile of a sliding sash. Clip the
    // hardware to the recessed pane, leaving the reveal in front.
    var latch = 0.;
    if(house && !entrance && box*resolved>.01){
      let p=vec2f(paneUV.x-splitAt,paneUV.y-centre.y)*f.zw;
      let px=footprint*f.zw;
      let close=resolved*(1.-smoothstep(.014,.046,max(px.x,px.y)))*box*(1.-pocket);
      let mount=1.-smoothstep(vec2f(.027,.066)-px,vec2f(.027,.066)+px,abs(p));
      let grip=1.-smoothstep(vec2f(.011,.079)-px,vec2f(.011,.079)+px,abs(p-vec2f(.043,-.045)));
      let link=1.-smoothstep(vec2f(.032,.014)-px,vec2f(.032,.014)+px,abs(p-vec2f(.021,.021)));
      let lever=max(link.x*link.y,grip.x*grip.y);
      let shine=1.-smoothstep(.002,.007+px.x,abs(p.x-.039));
      latch=max(mount.x*mount.y,lever)*close;
      let shade=1.-smoothstep(vec2f(.018,.091),vec2f(.048,.118),abs(p-vec2f(.051,-.06)));
      s.albedo*=1.-.49*shade.x*shade.y*close;
      s.albedo=mix(s.albedo,vec3f(.068,.073,.081)+lever*(.31+.43*shine),latch);
      s.roughness=mix(s.roughness,.29,latch);
      s.metalness=mix(s.metalness,.61,latch);
    }
    s.alpha = 1.0;
    // Stable per-building, floor and room variation: no frame-dependent flicker,
    // repeated eight-building light map, extra lights, textures or draw calls.
    s.emissive = vec3f(0.);
    if (entrance && wallDetail>0.) {
      // One physical-scale entry, in the existing wall pass. The view ray
      // moves the recessed leaf behind the fixed masonry and reveal.
      let span=footprint*f.zw;
      let u=(q.x-.5)*f.z;
      let h=q.y*f.w;
      let at=vec2f(u,h-1.29);
      let side=normalize(vec3f(-in.N.z,.0001,in.N.x));
      let view=normalize(frame.cameraPos-in.P);
      let reach=.107/max(.21,dot(view,in.N));
      let innerP=at-vec2f(dot(view,side),view.y)*reach;
      let boxS=vec2f(.641,1.172)-abs(at);
      let outline=smoothstep(-span,span,boxS);
      let opening=outline.x*outline.y;
      let inset=vec2f(.563,1.097)-abs(innerP);
      let back=smoothstep(-span,span,inset);
      let deep=back.x*back.y;
      let finishTint=select(vec3f(.075,.095,.111),vec3f(.161,.082,.044),variant<3.);
      let strip=1.-smoothstep(.008-span.y,.008+span.y,
         abs(fract((innerP.y+.18)*3.8)-.5)/3.8);
      let longGrain=terrainNoise(innerP*vec2f(7.1,27.6)+variant);
      let fibre=terrainNoise(innerP*vec2f(4.7,77.4)+longGrain*.53);
      // Cut grain curves around knots in individual timber boards.
      // Filter the annual rings before they become narrower than a pixel.
      let timber=1.-smoothstep(.0035,.013,max(span.y,span.x*.36));
      var rings=0.;
      if(variant<3. && timber>.001 && deep*opening>.001){
        let plank=(innerP.y+.18)*3.8;
        let joint=skyHash(vec2f(floor(plank+.5),buildingSeed));
        let knot=vec2f((innerP.x-(joint-.5)*1.76)*.32,
                       (fract(plank+.5)-.5)/3.8+(joint-.5)*.115);
        let r=length(knot);
        let swirl=(1.-smoothstep(.012,.079,r))*.018;
        let phase=innerP.y+swirl+longGrain*.019+.003*fibre;
        rings=(.132*cos(phase*336.+joint*14.)+.073*cos(phase*195.)
             -.31*(1.-smoothstep(.006,.023,r)))*timber;
      }
      let stain=(rings+.22*(longGrain-.5)+.23*(fibre-.5))*select(.21,1.,variant<3.)*micro;
      let enamel=finishTint*(.89+.13*variant/7.+stain-.34*strip*min(1.,.022/span.y));
      let transom=smoothstep(.72-span.y,.72+span.y,innerP.y);
      let slot=abs(innerP-vec2f(-.295,.133))-vec2f(.116,.47);
      let paneMask=1.-smoothstep(-span,span,slot);
      // A gasket around the glazed inset and a mullion in the fanlight.
      // Filter the narrow parts independently of the broad pane coverage.
      let detail=1.-smoothstep(.012,.057,max(span.x,span.y));
      let lip=1.-smoothstep(.023-span,.023+span,slot);
      let gasket=max(0.,lip.x*lip.y-paneMask.x*paneMask.y)*detail;
      let mullion=(1.-smoothstep(.016-span.x,.016+span.x,abs(innerP.x)))*transom*detail;
      let frost=max(transom,paneMask.x*paneMask.y)*(1.-mullion);
      let reflected=reflect(-view,in.N);
      let skyBand=smoothstep(-.32,.26,reflected.y);
      let glassLight=mix(vec3f(.043,.069,.075),vec3f(.197,.248,.279),skyBand);
      // Fluted glazing with a bevel inside the gasket. Its bright side
      // changes with the view while the grooves stay fixed to the pane.
      let reed=cos(innerP.x*317.+fibre*.73)*(1.-smoothstep(.004,.014,span.x));
      let bevelGlass=1.-smoothstep(.002,.013+max(span.x,span.y),abs(max(slot.x,slot.y)+.009));
      let glancing=pow(1.-clamp(dot(view,in.N),0.,1.),3.);
      let glazingTint=glassLight*(1.+detail*(.18*(fibre-.5)+.14*innerP.y+.165*reed+
            bevelGlass*(.46+.24*sign(innerP.x+.295)))+.93*glancing);
      let rail=1.-smoothstep(.028-span.y,.028+span.y,abs(innerP.y-.722));
      let handle=abs(innerP-vec2f(.404,-.067))-vec2f(.024,.218);
      let grip=1.-smoothstep(-span,span,handle);
      let latch=grip.x*grip.y*min(1.,.054/span.x);
      let shoe=1.-smoothstep(-.99-span.y,-.99+span.y,innerP.y);
      let steel=max(max(latch,shoe),rail*min(1.,.07/span.y));
      let edgeMask=1.-smoothstep(vec2f(.053)-span,vec2f(.053)+span,boxS);
      let jamb=max(edgeMask.x,edgeMask.y);
      let framePaint=mix(vec3f(.044,.053,.056),vec3f(.34,.345,.33),variant/7.);
      let bevel=1.-smoothstep(.004,.013+span.x,abs(boxS.x-.043));
      let surround=mix(framePaint*.37,framePaint,jamb)+vec3f(.115)*bevel*detail;
      let backing=abs(innerP-vec2f(.406,-.043))-vec2f(.055,.281);
      let plate=1.-smoothstep(-span,span,backing);
      let lock=plate.x*plate.y*micro;
      let castOffset=abs(innerP-vec2f(.387,-.081))-vec2f(.029,.219);
      let handleShade=1.-smoothstep(-span-.012,span+.012,castOffset);
      let trimLeaf=mix(enamel,vec3f(.025,.025,.026),lock*.89)*(1.-.37*handleShade.x*handleShade.y);
      let sheen=1.-smoothstep(.003,.017+span.x,abs(innerP.x-.414));
      let cylinder=clamp((innerP.x-.404)/.024,-1.,1.);
      let brushed=vec3f(.34,.353,.346)*(1.-.61*latch*cylinder*cylinder*detail)
        +vec3f(.41,.403,.38)*sheen*latch;
      let framed=mix(trimLeaf,framePaint*.55,max(mullion,gasket));
      let contact=smoothstep(0.,.085,min(inset.x,inset.y));
      let door=mix(mix(framed,glazingTint,frost),brushed,steel)*(.62+.38*contact);
      // The lower folded sheet catches a thin highlight above the
      // gasket. Keep both in the recessed leaf's plane at oblique angles.
      let kickY=innerP.y+1.097;
      let kick=smoothstep(.033-span.y,.045+span.y,kickY)*
        (1.-smoothstep(.13-span.y,.144+span.y,kickY));
      let glint=1.-smoothstep(.002,.009+span.y,abs(kickY-.133));
      let sheet=mix(vec3f(.131,.128,.119),vec3f(.263,.286,.29),.45+.43*longGrain);
      let base=mix(door,sheet*(.81+.42*contact),kick)+vec3f(.22)*glint*min(1.,.012/span.y);
      let reveal=mix(surround,base,deep*(1.-jamb));
      let head=1.-smoothstep(2.22,2.48,h);
      // Recess shadow on the adjacent masonry follows the fixed opening,
      // not the parallax of the leaf. No overlapping geometry at grazing angles.
      let margin=max(-boxS.x,-boxS.y);
      let ambient=(1.-smoothstep(.0,.092+span.x,margin))*detail;
      // A few narrow timber joints in the recessed leaf, held in the
      // same plane as the handle. Glazed and brushed areas stay clear.
      let board=(innerP.y+.18)*3.8;
      let offset=fract(board)-.5;
      let tint=skyHash(vec2f(floor(board+.5),buildingSeed))-.5;
      let groove=1.-smoothstep(.009,.026+span.y,abs(offset/3.8));
      let leaf=deep*(1.-jamb)*(1.-frost)*(1.-steel)*(1.-lock)*detail*opening;
      let wood=select(.14,1.,variant<3.);
      let bevelLight=(.156*sign(offset)*groove+.24*tint)*wood;
      s.albedo*=1.-.24*ambient;
      let mask=opening*wallDetail;
      s.albedo=mix(s.albedo,reveal*(.76+.24*head),mask);
      s.albedo*=1.+leaf*(.29*wood+bevelLight);
      let day=smoothstep(.014,.26,frame.sunDir.y)*(1.-frame.night);
      let transmitted=day*deep*mask*(1.-jamb)*(1.-steel);
      s.emissive+=transmitted*(.077*leaf*enamel+.161*frost*glassLight);
      let underHood=(1.-smoothstep(.0,.65+span.y,2.465-h))*step(h,2.465)
        *(1.-smoothstep(.69,.93+span.x,abs(u)));
      let jambOcclusion=(1.-smoothstep(.042,.162+span.x,abs(abs(u)-.649)))
        *smoothstep(.12,.28,h)*(1.-smoothstep(2.42,2.52,h));
      s.albedo*=1.-(.28*underHood+.274*jambOcclusion)*wallDetail;
      s.roughness=mix(s.roughness,.51-.31*frost-.08*steel-.29*rings*leaf,mask);
      s.metalness=mix(s.metalness,.16+.43*max(jamb,steel),mask);
      s.specularIntensity=mix(s.specularIntensity,.73+.48*frost,mask);
      s.emissive+=mat.emissive*vec3f(.066,.041,.021)*frost*mask*deep*(1.-jamb)*(1.-steel);
      // Fit a small brushed call panel only where the measured bay has
      // enough clear wall. Hardware is a material detail, not a light source.
      if (f.z>=1.99 && detail>0. && abs(u-.818)<.176 && abs(h-1.39)<.245) {
        let p=vec2f(u-.818,h-1.39);
        let rim=abs(p)-vec2f(.079,.139);
        let face=1.-smoothstep(-span,span,rim);
        let pad=face.x*face.y;
        let body=1.-smoothstep(-span-.015,span+.015,abs(p+vec2f(.014,.023))-vec2f(.083,.142));
        let lens=1.-smoothstep(.018-span.x,.018+span.x,length(p-vec2f(0.,.067)));
        let key=1.-smoothstep(.027-span.x,.027+span.x,length(p+vec2f(0.,.079)));
        let bezel=1.-smoothstep(-.019-span,-.019+span,rim);
        let center=bezel.x*bezel.y;
        let alloy=mix(vec3f(.38,.382,.357),vec3f(.037,.048,.052),center);
        let panel=mix(alloy*(1.-.84*lens),vec3f(.51,.494,.443),key);
        s.albedo=mix(s.albedo*(1.-.42*detail*body.x*body.y),panel,pad*detail);
        s.metalness=mix(s.metalness,.57-.37*center,pad*detail);
        s.roughness=mix(s.roughness,.32,pad*detail);
      }
    }
    // Evaluate the spill across the signed facade, including the adjacent
    // bay. A local fract(uv) would cut the cone at a visible straight edge.
    if(entryFace && house && frame.night>.001 && wallDetail>0.){
      let d=vec2f((in.uv.x-entryBay-.5)*f.z+.79,in.uv.y*f.w-1.72);
      let plume=d*vec2f(1.,.58);
      let r2=dot(plume,plume);
      let cone=1.-smoothstep(.08,.32,abs(d.x)-.46*abs(d.y));
      let spread=(.014+.019*cone)*(1.-smoothstep(.14,.55,r2))/(.026+r2);
      s.emissive+=vec3f(1.,.592,.27)*frame.night*spread*wallDetail*s.albedo;
    }
    // Adjacent ground and sky fill the recessed panes in daytime shade.
    // Use the finished glass (including blinds and seals) for the bounce.
    if(house && resolved>.001){
      let daylight=smoothstep(.015,.31,frame.sunDir.y)*(1.-frame.night);
      let bounced=mix(s.albedo*vec3f(.089,.077,.061),
        glass*vec3f(.32,.31,.295)+vec3f(.014,.022,.031)*skyFacing+roomBounce*paneShade,glazing);
      s.emissive+=daylight*resolved*bounced;
    }
    if (officeWall && glazing>.001 && resolved>.001) {
      let daylight=smoothstep(.025,.28,frame.sunDir.y)*(1.-frame.night);
      let spill=select(.053,.105,lobby);
      s.emissive=glazing*resolved*(1.-pier)*daylight*
        (glass*spill+roomBounce*paneShade+vec3f(1.,.92,.78)*officeLight*.085);
    }
    if (!entrance && glazing > 0. && any(mat.emissive != vec3f(0.0))) {
    let cell = floor(in.uv);
    let building = fract(sin(buildingSeed * 1.71 + 3.7) * 43758.5453);
    let room = fract(sin(dot(cell, vec2f(12.9898, 78.233)) + buildingSeed) * 43758.5453);
    let floorLight = fract(sin(cell.y * 17.71 + buildingSeed * 2.3) * 15731.743);
    let suite = fract(sin(dot(floor(cell / vec2f(3.0, 2.0)), vec2f(39.73, 11.13)) + buildingSeed) * 27531.49);
    let office = select(0.0, 1.0, kind > 2.5);
    let occupancy = clamp(0.22 + building * 0.32 + office * 0.14 + (floorLight - 0.5) * 0.28 + (suite - 0.5) * 0.3, 0.12, 0.88);
    let zone = select(room,fract(sin(dot(vec2f(bayGroup,cell.y),vec2f(31.17,57.03))+buildingSeed)*43758.54),officeWall);
    let occupied = mix(select(0.0, 1.0, zone < occupancy), occupancy, distant);
    let temperature = select(fract(building * 2.7 + suite * 0.22 + room * 0.16),
        mix(.29,.98,mix(suiteTone,.5,distant)),officeWall && !lobby);
    let warm = mix(vec3f(1.0, 0.51, 0.22), vec3f(1.0, 0.82, 0.58), smoothstep(0.0, 0.55, temperature));
    let tint = mix(warm, vec3f(0.70, 0.84, 1.0), smoothstep(0.55, 1.0, temperature));
    let brightness = (0.24 + building * 0.60 + office * 0.42) * (0.55 + floorLight * 0.50 + room * 0.38);
    var light = mat.emissive * tint * glazing * occupied * brightness * interiorLight * (1.0-railing);
    if (officeWall) {
      // The reflected light remains on the outside. Keep the ceiling
      // fixtures brighter than the transmitted light of the room.
      light *= (1.-pier)*(.105+.63*officeLight)*transmission;
    }
    if(house){
      light*=mix(1.,(.112+.139*suite)*transmission,resolved);
    }
    s.emissive += light;
    }
    s.emissive*=(1.-latch)*transmittance*bandTransmission;
    // Vertical rain wets glass and leaves trails in porous cladding.
    // Coordinates are fixed to the building and band-limited in metres.
    if(frame.debug.y>.001 && resolved>.001){
      let metre=vec2f(wallM.x,in.uv.y*f.w);
      let span=max(wallPixel.x,wallPixel.y);
      let nearRain=frame.debug.y*resolved*(1.-smoothstep(.029,.18,span));
      if(nearRain>.001){
        let wash=skyNoise(metre*vec2f(2.8,.51)+variant);
        let stream=skyNoise(metre*vec2f(31.,1.66)+wash*.7);
        let flow=smoothstep(.48,.79,stream)*(1.-smoothstep(.011,.066,span));
        let wet=nearRain*clamp(.16+.68*wash+.44*flow,0.,1.);
        s.albedo*=1.-wet*(.31-.17*glazing);
        s.roughness=mix(s.roughness,select(.275,.12,glazing>.5),wet);
        s.specularIntensity+=wet*(.23+.38*glazing);
        if(glazing*nearRain>.001 && span<.023){
          let cell=metre*vec2f(57.,35.);
          let seed=skyHash(floor(cell));
          let d=fract(cell)-.5-(fract(seed*vec2f(13.,97.))-.5)*.43;
          let drop=(1.-smoothstep(.082,.225+span*15.,length(d)))*step(.54,seed)
             *(1.-smoothstep(.003,.023,span))*glazing*nearRain;
          s.normal=normalize(s.normal+drop*(normalize(grad+vec3f(1e-8))*d.x+vec3f(0.,d.y,0.))*2.3);
          s.albedo+=vec3f(.13,.165,.20)*drop*smoothstep(.02,.18,d.y);
        }
      }
    }
    // An upward-facing sill exists within this material, not in the
    // mesh normals used by the roof snow pass. Keep glass and doors clear.
    if(frame.debug.z>.001 && resolved>.001 && !entrance && openings>.01 && !tower){
      let sx=(edge.x-width)*f.z;
      let sy=(q.y-centre.y+height)*f.w;
      let px=footprint*f.zw;
      let ledge=(1.-smoothstep(.024-px.x,.093+px.x,sx))*(1.-glazing);
      let drift=skyNoise(wallM*vec2f(5.7,.5)+buildingSeed*.003);
      let layer=.024+.082*drift;
      let lip=(1.-smoothstep(layer-px.y,layer+px.y,abs(sy+.018)))*min(1.,2.*layer/px.y);
      let bank=frame.debug.z*ledge*lip*resolved;
      s.albedo=mix(s.albedo,vec3f(.82,.86,.91)*(.81+.22*drift),bank);
      s.normal=normalize(mix(s.normal,vec3f(0.,1.,0.),bank*.73));
      s.roughness=mix(s.roughness,.88,bank);
      s.metalness*=1.-bank;
      s.emissive*=1.-bank;
    }
  }
}`;
