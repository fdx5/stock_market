import { BoxGeometry, BufferGeometry, CylinderGeometry, Float32BufferAttribute } from "three";

type Emit = (part: BufferGeometry, color: number, light?: number, specular?: number) => void;
type Frame = [x: number, bottom: number, top: number, halfWidth: number, roofWidth?: number];

// Loft bevelled cross sections from stern to bow. Keep the end caps split
// from the sides for clean normals along the transom and windscreens.
export function loft(frames: Frame[]) {
  const vertices: number[] = [], indices: number[] = [];
  for (const [x, lo, hi, w, top = w] of frames) {
    const bevel = Math.min((hi - lo) * .21, top * .25, w * .25);
    vertices.push(
      x, hi, bevel - top, x, hi, top - bevel,
      x, hi - bevel, top, x, lo + bevel, w,
      x, lo, w - bevel, x, lo, bevel - w,
      x, lo + bevel, -w, x, hi - bevel, -top,
    );
  }
  const last = (frames.length - 1) * 8;
  for (let row = 0; row < last; row += 8) {
    for (let i = 0; i < 8; i++) {
      const a = row + i, b = row + (i + 1) % 8;
      indices.push(a, b, a + 8, b, b + 8, a + 8);
    }
  }
  for (const row of [0, last]) {
    const o = vertices.length / 3;
    vertices.push(...vertices.slice(3 * row, 3 * row + 24));
    for (let i = 1; i < 7; i++) {
      if (row) indices.push(o, o + i, o + i + 1);
      else indices.push(o, o + i + 1, o + i);
    }
  }
  const result = new BufferGeometry();
  result.setAttribute("position", new Float32BufferAttribute(vertices, 3));
  result.setIndex(indices);
  result.computeVertexNormals();
  return result;
}

function panel(x: number, y: number, z: number, l: number, h: number, w: number) {
  return new BoxGeometry(l, h, w).translate(x, y, z);
}

// These profiles share the bridge's compressed scale. Each model is merged
// into its lane batch before rendering, including wheels and trim.
export function vehicle(paint: number, style: number, emit: Emit) {
  const estate = style === 1, van = style === 2;
  const rear = van ? -.415 : estate ? -.373 : -.345;
  const roof = van ? .339 : estate ? .289 : .263;
  const tail = van ? rear + .023 : estate ? -.292 : -.183;
  const body = 0x10151d;
  emit(loft([[rear,.056,.147,.115], [rear+.046,.04,.17,.137],
    [.175,.038,.165,.138], [.307,.045,.136,.131], [.351,.059,.117,.109]]), paint, 0, .46);
  emit(loft([[rear+.022,.137,.168,.112], [tail,.153,roof-.012,.128,.105],
    [.084,.151,roof-.012,.126,.104], [.205,.15,.162,.113]]), 0x142536, 0, .89);
  emit(loft([[tail-.008,roof-.02,roof-.008,.108], [tail+.037,roof-.016,roof,.111],
    [.083,roof-.02,roof-.006,.107]]), paint, 0, .54);
  for (const side of [-1, 1]) {
    emit(panel(-.062, (roof+.15)/2, side*.117, .016, roof-.161, .014), body);
    emit(panel(-.02,.157,side*.133,.456,.008,.009), 0xaab9bf, 0, .58);
    emit(panel(.342,.107,side*.079,.021,.026,.054), 0xffedcc, 1.32);
    emit(panel(rear-.003,.127,side*.089,.014,.034,.044), 0xff2712, 1.07);
    for (const x of [rear+.115,.224]) {
      emit(new CylinderGeometry(.053,.053,.034,9,1).rotateX(Math.PI/2)
        .translate(x,.054,side*.125), 0x0c1016);
      emit(new CylinderGeometry(.029,.029,.006,8,1).rotateX(Math.PI/2)
        .translate(x,.054,side*.143), 0x8e999f, 0, .4);
    }
  }
  emit(panel(.35,.081,0,.009,.036,.105), body);
  emit(panel(rear,.088,0,.013,.022,.067), 0xd3d5c7);
}

export function commuterBoat(emit: Emit) {
  const navy = 0x142739, white = 0xd4dfe4, alloy = 0x899da8;
  for (const side of [-1, 1]) {
    emit(loft([[-1.85,-.06,.28,.13],[-1.56,-.12,.32,.17],[1.22,-.12,.32,.17],
      [1.76,-.06,.36,.104],[2.11,.18,.38,.012]]).translate(0,0,side*.37),navy,0,.37);
    emit(panel(-.14,.263,side*.54,3.35,.04,.02),0x839cad,0,.58);
  }
  emit(loft([[-1.88,.22,.35,.49],[1.3,.24,.36,.54],[1.99,.33,.395,.345]]),white);
  emit(loft([[-1.44,.34,.69,.451],[.96,.34,.69,.46],[1.41,.35,.54,.398]]),white);
  emit(panel(-.19,.702,0,2.72,.05,1.02),alloy,0,.42);
  emit(panel(-.19,.737,0,2.69,.022,1.005),white);
  for (const side of [-1,1]) {
    for (let i=0; i<11; i++) {
      const x = -1.31+.214*i;
      emit(panel(x,.552,side*.454,.179,.155,.02),0x233747,0,.58);
      emit(panel(x,.563,side*.466,.146,.087,.008),0xffcc83,i%4===1?.082:.18);
    }
    for (let i=0;i<8;i++) emit(panel(-1.46+i*.248,.845,side*.46,.018,.205,.018),alloy);
    emit(panel(-.59,.94,side*.46,1.77,.024,.024),white);
    emit(panel(.75,.988,side*.373,.078,.055,.066),side>0?0x24ff7a:0xff2c15,1.72);
    emit(new CylinderGeometry(.078,.078,.032,12).rotateX(Math.PI/2)
      .translate(-1.24,.585,side*.495),0xe94822);
  }
  emit(loft([[.28,.736,1.02,.332],[.92,.736,1.02,.332],[1.16,.736,.79,.31]]),0x1d3547,0,.77);
  emit(panel(.67,1.03,0,.826,.049,.755),white);
  emit(panel(.46,1.265,0,.034,.45,.034),alloy);
  emit(panel(.46,1.39,0,.042,.042,.408),white);
  emit(panel(.46,1.5,0,.05,.057,.05),0xffefd6,1.64);
  emit(panel(-1.86,.365,0,.054,.048,.082),0xffe7c8,1.15);
}
