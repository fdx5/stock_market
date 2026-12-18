// Local coordinates in the figures are in storybook pixels, at the nearest point of the rink.
type Pen = CanvasRenderingContext2D;
const { sin, cos, PI } = Math;
const shapes = new Map<string, Path2D>();
function shape(path: string) {
  if (!shapes.has(path)) shapes.set(path, new Path2D(path));
  return shapes.get(path)!;
}
function fill(c: Pen, color: string, path: string) {
  c.fillStyle = color;
  c.fill(shape(path));
}
function oval(c: Pen, color: string, x: number, y: number, rx: number, ry = rx) {
  c.beginPath();
  c.ellipse(x, y, rx, ry, 0, 0, 2 * PI);
  c.fillStyle = color;
  c.fill();
}
function line(c: Pen, color: string, width: number, ...xy: number[]) {
  c.strokeStyle = color;
  c.lineWidth = width;
  c.beginPath();
  c.moveTo(xy[0], xy[1]);
  for (let i = 2; i < xy.length; i += 2) c.lineTo(xy[i], xy[i + 1]);
  c.stroke();
}
const trim = "#fff0cf", ink = "#251b37";
const coats = [
  ["#cd1931", "#8b1434", "#ff6750", "#ffe3a0", "#642636"],
  ["#0d8a87", "#14425b", "#68c5b9", "#fa5041", "#54283a"],
  ["#f59423", "#b13d1a", "#ffe478", "#108783", "#442336"],
  ["#524eb0", "#30225e", "#b8a7f9", "#f76661", "#ae491e"],
  ["#ed4668", "#a01b53", "#ff9d89", "#fff4d1", "#4b2631"],
];

function skater(c: Pen, t: number, id: number, turn: number) {
  const [coat, dark, light, scarf, hair] = coats[id];
  const kick = sin(t * 4.5), glide = cos(t * 2.25);
  const hip = -39 + 2.8 * kick * kick;
  const leg = (side: number) => {
    const push = Math.max(0, kick * side);
    const x = 4 - push * 32 + side * 3;
    const y = -5 - 14 * push ** 3;
    const knee = 8 - push * 18;
    const shade = side < 0 ? ink : "#353454";
    line(c, shade, 9, side * 3, hip, knee, hip * .55, x, y - 4);
    line(c, "#77709a", 1.4, knee + 3, hip * .55, x + 3, y - 6);
    c.save();
    c.translate(x, y);
    c.rotate(-push * .7);
    line(c, "#c7e8ff", 1.7, -5, 4, 11, 4, 14, 2);
    fill(c, "#452134", "M-5 -9H4L6 -4Q15 -3 12 2H-6Z");
    line(c, trim, 2.5, -5, -9, 4, -9);
    c.restore();
  };
  leg(-1);
  leg(1);
  c.save();
  c.translate(0, hip);
  c.rotate(.11 + .12 * glide + .09 * sin(t * 4.5));
  const arm = (side: number) => {
    const reach = side * (26 + 7 * glide);
    const y = -15 + side * kick * 6 - 7 * glide;
    line(c, side > 0 ? dark : coat, 10, side * 5, -21, reach * .6, -14, reach, y);
    line(c, trim, 4, reach - 2, y - 4, reach + 1, y + 4);
    oval(c, scarf, reach + 5 * side, y - 1, 5, 5.5);
    oval(c, scarf, reach + 3 * side, y - 5, 2.3);
  };
  arm(1);
  fill(c, dark, "M-12 -22Q0 -36 12 -21L18 5Q0 12 -20 4Z");
  fill(c, coat, "M-10 -23Q0 -31 11 -20L15 2Q4 7 -16 2Z");
  fill(c, light, "M9 -21L13 1L10 -1Z");
  for (let i = 0; i < 3; i++) oval(c, "#ffdb76", 6 + i, -16 + i * 7, 1.55);
  arm(-1);
  const flutter = sin(t * 7) * 4;
  line(c, scarf, 7, 0, -27, -16, -28, -28, -34 + flutter, -42, -31 - flutter);
  for (let i = -2; i <= 2; i += 2) line(c, scarf, 1, -42, -31 - flutter + i, -48, -33 - flutter + i * 2);
  c.translate(0, -42);
  oval(c, hair, -1, 1, 15, 15);
  oval(c, "#ffc799", 5, 1, 12, 13);
  oval(c, "#ffba84", 16, 3, 3, 2.3);
  oval(c, "#ef806a", 8, 6, 4, 2.8);
  oval(c, ink, 9 + turn * 2, 0, 1.55, 2.3);
  line(c, "#8e3435", 1.2, 11, 8, 13, 8, 15, 6);
  fill(c, hair, "M-12 -8Q-6 8 1 8L2 -1L8 -6L14 -8Z");
  oval(c, scarf, -5, 2, 5.5, 6);
  fill(c, coat, "M-19 -3Q-20 -23 -6 -24Q10 -25 16 -9Z");
  line(c, light, 2, -12, -11, -10, -16, -5, -13, -2, -18, 3, -15);
  line(c, trim, 6, -17, -4, -4, -8, 15, -9);
  oval(c, trim, -9, -25, 6, 5.5);
  line(c, scarf, 8, -10, 13, 2, 16, 12, 13);
  c.restore();
}

// A little visitor waddles out onto the ice, then slides on its belly.
export function penguin(c: Pen, t: number) {
  const age = t % 73;
  if (age > 12) return;
  const progress = Math.max(0, (age - 3) / 9);
  const slide = Math.min(1, progress * 14);
  const x = 1294 - Math.min(age, 3) * 39 - 820 * progress;
  const y = 633 + 65 * sin(age * PI / 12);
  const step = sin(11 * age);
  c.save();
  c.globalAlpha = Math.min(1, age * 2, (12 - age) * 2);
  c.translate(x, y);
  oval(c, "#18285945", 0, 0, 19, 3);
  c.translate(0, -16 - 3 * Math.abs(step) * (1 - slide));
  c.rotate(-1.39 * slide + step * (.15 - .11 * slide));
  for (const sign of [-1,1]) oval(c, "#ff9e24", sign * 7, 14 - step * sign * 3, 7, 3);
  oval(c, "#102046", 0, -4, 15, 20);
  oval(c, "#fff1d5", -4, -3, 10, 16);
  oval(c, "#102046", -2, -20, 14, 13);
  oval(c, "#fff1d5", -7, -19, 9, 8);
  oval(c, ink, -9, -21, 2, 2.5);
  fill(c, "#ff931f", "M-14 -20L-24 -16L-14 -14Z");
  oval(c, "#ffa29c", -5, -16, 3, 1.6);
  line(c, "#e32332", 6, -13, -11, 3, -9, 14, -12, 26, -10 + 4 * step);
  line(c, "#253961", 8, 8, -4, 17, 3 + step * 6);
  fill(c, "#c91631", "M-16 -25Q-7 -45 14 -35L19 -24Q10 -30 11 -22Z");
  line(c, trim, 4, -16, -26, 11, -23);
  oval(c, trim, 18, -24, 4);
  c.restore();
}

// Projected ellipses, staggered lanes, depth ordering and a short spray of ice at each push.
export function rink(c: Pen, t: number) {
  const people = [
    [455, 92, -.10, 1.05],
    [458, 93, -.34, .91],
    [417, 81, 2.35, .86],
    [485, 73, 4.31, .88],
    [389, 70, .93, .86],
  ].map(([rx, ry, phase, scale], id) => {
    const a = t * .198 + phase + .05 * sin(t * .8 + phase);
    return { x: 813 + rx * sin(a), y: 714 + ry * cos(a), turn: cos(a), scale: scale * (.85 + .17 * cos(a)), id };
  }).sort((a,b) => a.y - b.y);
  for (const { x, y, turn, scale, id } of people) {
    c.save();
    c.translate(x, y);
    oval(c, "#221e5736", 0, 0, scale * 34, scale * 5);
    c.scale(scale * (turn < 0 ? -1 : 1), scale);
    c.save();
    c.transform(1, 0, .12, -.66, 0, 2);
    c.globalAlpha = .19;
    skater(c, t + id, id, turn);
    c.restore();
    skater(c, t + id, id, turn);
    for (let j = 0; j < 10; j++) {
      const u = (t * 2 + j * .17) % 1;
      oval(c, "#ffffffa6", -6 - 32 * u, -2 - sin(u * PI) * (j % 5) * 1.4, 1.4 * (1 - u));
    }
    c.restore();
  }
}

function deer(c: Pen, phase: number, lead: boolean) {
  const brown = "#723525";
  for (let i = 0; i < 4; i++) {
    const d = i < 2 ? 1 : -1, k = sin(phase + (i % 2) * 1.3 + d);
    const hip = d * 11, knee = hip + d * (6 + 7 * k);
    line(c, i % 2 ? "#542137" : brown, 4, hip, 1, knee, 10 - 3 * k, knee - 5 + k * 7, 16 - 3 * k);
    oval(c, ink, knee - 5 + k * 7, 17 - 3 * k, 3, 2);
  }
  oval(c, trim, -18, -5, 6, 3);
  oval(c, "#ac5131", 0, 0, 18, 8.5);
  line(c, "#ac5131", 12, 11, 0, 16, -14);
  line(c, trim, 4, 17, 0, 20, -11);
  line(c, "#ed2831", 4, 9, -10, 22, -5);
  oval(c, "#ffdc5a", 19, -3, 2.6);
  for (const side of [-1, 1]) {
    const base = 16 + side * 3;
    line(c, "#ffce84", 1.6, base, -20, base - 6, -25, base - 7, -34);
    line(c, "#ffce84", 1.6, base - 6, -26, base - 14, -29, base - 16, -34);
    line(c, "#ffce84", 1.6, base - 7, -30, base - 3, -34);
  }
  oval(c, brown, 10, -19, 7, 3.5);
  oval(c, "#b6582d", 18, -16, 9, 8);
  oval(c, "#ffcb86", 25, -13, 7, 4.5);
  oval(c, ink, 21, -18, 1.6, 2);
  if (lead) { c.shadowBlur = 12; c.shadowColor = "#ff3a23"; }
  oval(c, lead ? "#ff4136" : ink, 31, -15, 3.5);
}

export function sleigh(c: Pen, t: number, x: number, y: number) {
  c.save();
  c.translate(x, y);
  c.rotate(-.07 + .06 * cos(t * .85));
  c.lineWidth = 1.6;
  c.strokeStyle = "#ffd456";
  for (let i = 0; i < 3; i++) {
    const phase = t * 6 - i;
    const dy = sin(phase) * 4;
    c.save();
    c.translate(82 + i * 64, dy);
    c.beginPath(); c.moveTo(-52, -5); c.quadraticCurveTo(-29, 12 - dy, 15, -8); c.stroke();
    deer(c, phase, i === 2);
    c.restore();
  }
  oval(c, "#aa592a", -24, -12, 19, 22);
  fill(c, "#ec1d28", "M-19 2Q-16 -28 7 -23Q20 -23 20 0ZM-27 -34Q-2 -61 16 -34Z");
  oval(c, trim, -27, -33, 4.5);
  oval(c, trim, 7, -21, 13, 14);
  oval(c, "#ffbd86", 8, -28, 10, 7);
  oval(c, "#ff8365", 17, -26, 4, 3);
  oval(c, ink, 12, -29, 1.4);
  line(c, trim, 5, -5, -33, 17, -35);
  line(c, "#ed2531", 8, -5, -16, -10, -21, -14 + 5 * cos(t * 6), -29);
  oval(c, "#136b50", -14 + 5 * cos(t * 6), -29, 5);
  const s = shape("M-45 -13Q-26 0 26 -4Q45 -18 44 -7Q42 13 20 13H-23Q-37 12 -45 -13Z");
  c.fillStyle = "#be1231"; c.fill(s); c.stroke(s);
  line(c, "#ffda79", 3, -24, 13, -20, 19, 22, 19, 26, 13);
  c.stroke(shape("M-38 20H30Q53 18 48 10Q44 5 42 11"));
  for (let i = -24; i < 32; i += 12) oval(c, "#ffe986", i, 5, 2);
  c.restore();
}
