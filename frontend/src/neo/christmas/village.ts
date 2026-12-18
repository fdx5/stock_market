import { penguin, rink, sleigh } from "./characters";

const { sin, cos, PI, random } = Math;
const W = 1672, H = 941;
type Pen = CanvasRenderingContext2D;
function halo(color: string) {
  const buffer = document.createElement("canvas");
  buffer.width = buffer.height = 128;
  const c = buffer.getContext("2d")!;
  const g = c.createRadialGradient(64,64,0,64,64,64);
  for (const [stop, a] of [[0,1],[.08,.8],[.24,.36],[.55,.13],[1,0]]) g.addColorStop(stop, "rgba(" + color + "," + a + ")");
  c.fillStyle = g;
  c.fillRect(0,0,128,128);
  return buffer;
}

function sparkle(c: Pen, x: number, y: number, size: number) {
  c.fillStyle = "#fff9ce";
  c.beginPath();
  c.moveTo(x, y-size);
  c.quadraticCurveTo(x+1,y-1,x+size*.8,y);
  c.quadraticCurveTo(x+1,y+1,x,y+size);
  c.quadraticCurveTo(x-1,y+1,x-size*.8,y);
  c.quadraticCurveTo(x-1,y-1,x,y-size);
  c.fill();
}

// Sample the bright bulbs once so the light pulses line up with the painted garlands.
function bulbs(img: HTMLImageElement) {
  const sample = document.createElement("canvas");
  sample.width = W;
  sample.height = 577;
  const ctx = sample.getContext("2d")!;
  ctx.drawImage(img,0,0);
  const pixels = ctx.getImageData(0,0,W,577).data;
  const points = [];
  for (let row = 90; row < 564; row += 13) {
    for (let col = 0; col < W - 16; col += 13) {
      const tree = Math.abs(col - 1076) < (row - 56) * .43 && row < 530;
      if (!tree && (row < 235 || random() < .69)) continue;
      for (let n = 0; n < 40; n++) {
        const x = col + Math.floor(random()*13), y = row + Math.floor(random()*13);
        const i = 4 * (y * W + x);
        if (pixels[i] > 245 && pixels[i+1] > 181 && pixels[i+2] < 219) {
          points.push({x, y, phase: random()*6.28, speed: .7+random()*1.7});
          break;
        }
      }
    }
  }
  return points;
}

export function animateVillage(canvas: HTMLCanvasElement, img: HTMLImageElement, still: boolean, full: boolean) {
  const c = canvas.getContext("2d")!;
  const warm = halo("255,174,56"), mist = halo("164,203,255"), ice = halo("226,249,255");
  const lamps = bulbs(img);
  const flakes = Array.from({length: full ? 660 : 395}, () => ({
    x: random() * W, y: random() * H, d: random()**2, f: random()*6.28,
  }));
  let frame = 0, last = 0, time = 0, launch = -9.6;
  let visitor = 24, spectacle = 52;
  const wishes: {x: number; y: number; at: number}[] = [];
  function light(x: number, y: number, r: number, a: number, brush = warm) {
    c.globalAlpha = a;
    c.drawImage(brush, x-r, y-r, r*2, r*2);
  }

  function sky(t: number) {
    c.globalCompositeOperation = "lighter";
    light(1482,78,145,.26+.11*sin(t*.65),ice);
    for (let i=0; i<75; i++) {
      const x=175+(i*391.76)%1360, y=12+(i*83.9)%193;
      const pulse=(1+sin(t*(.8+i%4*.4)+i))*.5;
      c.globalAlpha=.86*pulse;
      sparkle(c,x,y,1+pulse*(i%7===0?6:2));
    }
    // Thin, shifting curtains of auroral light.
    for (let i=0; i<2; i++) {
      const g = c.createLinearGradient(0,0,0,216);
      g.addColorStop(0,"#00808000"); g.addColorStop(.48,"#0bfdcd"); g.addColorStop(1,"#1479ff00");
      c.fillStyle=g;
      for (let x=675; x<1430; x+=3) {
        if (Math.abs(x-1075)<58) continue;
        const y=166-(x-675)*.16 + 17*sin(x*.018 + t*.52+i*2) + 12*sin(x*.033+t*.32);
        c.globalAlpha=.065*(1+sin(x*.24+i+t*.5))*(1+sin(x*.02-t*.65))*.5;
        c.fillRect(x,y-112,3,114);
      }
    }
    const u=(t%19)/2.1;
    if (u<1) {
      const x=1030-u*465, y=12+u*188;
      c.globalAlpha=sin(PI*u);
      const g=c.createLinearGradient(x,y,x+115,y-46);
      g.addColorStop(0,"#ffffea"); g.addColorStop(1,"#75c2ff00");
      c.fillStyle=g; c.beginPath(); c.moveTo(x,y); c.lineTo(x+115,y-46); c.lineTo(x+2,y+2); c.fill();
      sparkle(c,x,y,7);
    }
    for (const [x,y] of [[203,335],[324,388],[566,392],[1510,229],[1341,323],[1310,320],[696,398]]) {
      for (let j=0; j<9; j++) {
        const f=((t*.135+j/9+x)%1);
        light(x+f*(35+12*sin(f*8+t*.8)),y-f*119,10+f*36,.14*(1-f),mist);
      }
    }
  }

  function village(t: number) {
    for (const {x,y,phase,speed} of lamps) {
      const b=(.5+.5*sin(t*speed+phase+y*.022))**4;
      if (b<.04) continue;
      light(x,y,8+17*b,b*.73);
      if (b>.91 && phase>4) sparkle(c,x,y,7*b);
    }
    for (const [x,y] of [[95,329],[245,492],[350,521],[453,514],[628,510],[1400,474],[1492,469],[1274,390]]) {
      light(x,y,84+.8*sin(t*9+x),.23+.10*sin(t*2.8+x)+.05*cos(7*t+y));
    }
    // Ripples in the torch and tree reflections.
    for (let i=0;i<130;i++) {
      const x=[264,377,636,976,1050,1112,1225,1377][i%8]+30*sin(i*345);
      const y=604+((i*87.1)%205);
      c.globalAlpha=.34*(.5+.5*sin(i+t*2.4));
      c.drawImage(warm,x+sin(t+i)*7-31,y,62,4);
    }
    light(1077,56,113+16*sin(t*1.8),.6+.28*sin(t*1.8));
    sparkle(c,1077,56,22+12*sin(t*1.8));
    c.globalCompositeOperation="source-over";
    c.globalAlpha=1;
    // The snowman's eyes close briefly as the sleigh passes.
    if (t%7.3<.19 && t>1) {
      for (const [x,y] of [[1487,591],[1526,598]]) {
        c.fillStyle="#eee5ec"; c.beginPath(); c.arc(x,y,8,0,PI*2); c.fill();
        c.beginPath(); c.arc(x,y-3,6,.18*PI,.87*PI); c.strokeStyle="#382039"; c.lineWidth=2.6; c.stroke();
      }
    }
  }

  function santa(t: number) {
    const age=(t-launch)%48;
    if (age>21) return;
    const x=age*103-270;
    const climb = Math.max(0, Math.min(1, (x-563)/483));
    const y=230+14*sin(age*.72)-158*climb*climb*(3-2*climb);
    c.globalCompositeOperation="lighter";
    for(let j=0;j<88;j++){
      const d=(j*7.87+t*94)%287;
      c.globalAlpha=(1-d/287)*.9;
      sparkle(c,x-36-d,y+20+sin(j*29+t)*d*.105+5*cos(j+t),1.4+(j%6));
    }
    c.globalCompositeOperation="source-over"; c.globalAlpha=1;
    sleigh(c,t,x,y);
  }

  function fireworks(t: number) {
    if (t < spectacle) return;
    const age = (t-spectacle) % 132;
    if (age > 10) return;
    c.globalCompositeOperation = "lighter";
    for (let n=0; n<5; n++) {
      const seconds = age - n*1.5;
      if (seconds < 0 || seconds > 3.6) continue;
      const x = [762,1280,907,647,1381][n], y = [153,114,94,106,128][n];
      const brush = [warm, mist, ice, warm, warm][n];
      if (seconds < .8) {
        const h = y + (1-seconds/.8)**2 * 284;
        light(x,h,24,.9,brush);
        sparkle(c,x,h,9);
        continue;
      }
      const u = (seconds-.8)/2.8;
      for (let i=0; i<85; i++) {
        const a=i*2.4;
        const r=(i%3===0?58:104)*(1-(1-u)**4);
        const px=x+r*cos(a), py=y+r*sin(a)+100*u*u;
        light(px,py,9,(1-u)*.85,brush);
        sparkle(c,px,py,(1-u)*(4+2*sin(i+t*14)));
      }
    }
    c.globalCompositeOperation = "source-over";
    c.globalAlpha = 1;
  }

  function draw(now: number) {
    time += last ? Math.min((now-last)*.001,.08) : 0;
    last=now;
    const t=time;
    c.clearRect(0,0,W,H);
    c.lineCap="round"; c.lineJoin="round";
    sky(t); village(t); fireworks(t); santa(t);
    if (t >= visitor) penguin(c,t-visitor);
    rink(c,t);
    for (const {x,y,d,f} of flakes) {
      const px=(x+W+16*sin(t*.56+f)+t*(3+11*d))%W;
      const py=(y+t*(16+61*d))%H;
      const r=.65+d*2.65;
      c.globalAlpha=.38+.5*d+.09*sin(t+f);
      if (d>.94) c.drawImage(ice,px-12,py-12,24,24);
      c.fillStyle="#f5fdff"; c.beginPath(); c.arc(px,py,r,0,2*PI); c.fill();
    }
    for (const w of wishes) {
      const u=(t-w.at)/2.3;
      if (u>1) continue;
      for(let j=0; j<54; j++) {
        const a=j*2.4, r=(25+j*2.9)*Math.sqrt(u);
        const x=w.x+r*cos(a), y=w.y+r*sin(a)+u*u*70;
        light(x,y,18,.75*(1-u));
        sparkle(c,x,y,(4+j%9)*(1-u));
      }
    }
    c.globalAlpha=1;
    if (!still && !document.hidden) frame=requestAnimationFrame(draw);
  }
  function refresh() {
    cancelAnimationFrame(frame);
    canvas.width=Math.round(canvas.clientWidth*devicePixelRatio);
    canvas.height=Math.round(canvas.clientHeight*devicePixelRatio);
    c.setTransform(canvas.width/W,0,0,canvas.height/H,0,0);
    last=0;
    if (!document.hidden) draw(performance.now());
  }
  const size=new ResizeObserver(refresh);
  size.observe(canvas);
  document.addEventListener("visibilitychange",refresh);
  return {
    wish(x: number,y: number) {
      if (still) return;
      if (Math.hypot(x-1077,y-56)<90) launch=time-9.3;
      if (y>489 && y<573 && x>883 && x<1260) spectacle=time;
      if (x>1420 && y>490) visitor=time;
      if (wishes.length===5) wishes.shift();
      wishes.push({x,y,at:time});
    },
    dispose() {
      cancelAnimationFrame(frame);
      size.disconnect();
      document.removeEventListener("visibilitychange",refresh);
    },
  };
}
