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
  ctx.drawImage(img,0,0,W,H);
  const pixels = ctx.getImageData(0,0,W,577).data;
  const points = [];
  for (let row = 90; row < 564; row += 13) {
    for (let col = 0; col < W - 16; col += 13) {
      const tree = Math.abs(col - 1231) < (row - 56) * .43 && row < 530;
      if (!tree && (row < 174 || row > 525 || random() < .34)) continue;
      for (let n = 0; n < 40; n++) {
        const x = col + Math.floor(random()*13), y = row + Math.floor(random()*13);
        const i = 4 * (y * W + x);
        if (pixels[i] > 245 && pixels[i+1] > 159 && pixels[i+2] < 219) {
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
  const steam = halo("255,226,188"), warm = halo("255,174,56"), mist = halo("164,203,255"), ice = halo("226,249,255");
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

  // Pin the larger twinkles to stars in the artwork, clear of the peaks.
  const stars = [
    [215,21],[239,9],[373,9],[495,48],[517,7],[548,19],[581,61],[605,33],
    [623,6],[630,76],[655,37],[681,6],[717,11],[757,72],[778,54],[801,12],
    [830,79],[902,10],[934,90],[962,7],[978,132],[1004,76],[1020,10],[1040,89],
    [1087,33],[1119,55],[1156,6],[1310,36],[1354,43],[1378,18],[1411,28],[1481,38],[1562,12],
  ].map(([x,y],i) => [x,y,i*2.39996]);
  function sky(t: number) {
    c.globalCompositeOperation = "lighter";
    // Keep the moon's painted surface visible and diffuse the glow past its rim.
    const moon = .5 + .5 * sin(.86*t);
    light(323,54,202+28*moon,.31+.21*moon,mist);
    c.save();
    c.beginPath();
    c.rect(0,0,W,H);
    c.arc(323,54,42,0,2*PI);
    c.clip("evenodd");
    light(323,54,116+17*moon,.68+.31*moon,ice);
    light(323,54,102,.57,steam);
    c.restore();
    for (const [x,y] of [[242,112],[317,217],[381,178],[642,176],[516,722]]) {
      light(x,y,94,.085+.08*moon,ice);
    }
    for (const [x,y,phase] of stars) {
      const pulse = (.5+.5*sin(t*(1.15+phase%1.7)+phase))**3;
      light(x,y,10+23*pulse,.24+.67*pulse,ice);
      c.globalAlpha=.44+.56*pulse;
      sparkle(c,x,y,2+(5+phase%6)*pulse);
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
    for (const [x,y] of [[601,391],[313,238],[654,400],[1079,394],[1614,310]]) {
      for (let j=0; j<9; j++) {
        const f=((t*.135+j/9+x)%1);
        light(x+f*(35+12*sin(f*8+t*.8)),y-f*119,10+f*36,.14*(1-f),mist);
      }
    }
  }

  // Gas mantles and candles flicker independently. The lights chase each other
  // along the scalloped canopy of the carousel.
  function windowLights(t: number) {
    for (const [x,y] of [[83,235],[149,265],[196,301],[270,518],[706,485],[985,487],[590,521],[458,228]]) {
      const shimmer = .46 + .12*sin(t*4+x) + .08*cos(t*9+y);
      light(x,y,67+sin(t+x)*8,shimmer);
      light(x+sin(t*4),y-3,18,shimmer,steam);
    }
    for (let i=0; i<30; i++) {
      const x=1352+10.5*i, y=415+11*cos(i*1.03);
      light(x,y,20,.1+.68*(.5+.5*sin(t*2.8-i*.36))**3);
    }
  }

  const villagers = [
    [116,571,1],[241,589,-1],[211,666,-1],[266,697,-1],[378,589,1],
    [413,586,1],[472,574,1],[530,545,1],[930,502,1],[1216,577,1],
    [1243,543,-1],[1364,549,1],[1450,571,1],[1483,571,-1],[1558,570,-1],
  ];
  function market(t: number) {
    for (const [x,y,dir] of villagers) {
      const u = (t/(3.1+x%8*.17)+x*.173)%1;
      if (u>.48) continue;
      for (let j=0; j<4; j++) {
        const f = (u-j*.026)*2.5;
        if (f<=0 || f>=1) continue;
        light(x+dir*(5+20*f)+j,y-14*f*f-j,4+13*f,.165*sin(f*PI),ice);
      }
    }
    // A rising phrase over the violin and carolers.
    for (let i=0;i<5;i++) {
      const u=(t*.28+i*.2)%1;
      const x=1374+24*i+9*sin(u*6+i), y=537-72*u;
      c.globalAlpha=.84*sin(u*PI);
      c.fillStyle="#fff6bf";
      c.beginPath();
      c.ellipse(x,y,3.6,2.3,-.5,0,2*PI);
      c.fill();
      c.strokeStyle="#fff6bf"; c.lineWidth=1.6;
      c.beginPath(); c.moveTo(x+3,y); c.lineTo(x+3,y-11); c.lineTo(x+7,y-7); c.stroke();
    }
  }

  function village(t: number) {
    market(t);
    windowLights(t);
    for (const {x,y,phase,speed} of lamps) {
      const b=(.5+.5*sin(t*speed+phase+y*.022))**4;
      if (b<.04) continue;
      light(x,y,8+17*b,b*.73);
      if (b>.91 && phase>4) sparkle(c,x,y,7*b);
    }
    for (const [x,y] of [[72,370],[285,423],[392,475],[459,478],[534,525],[791,433],[1601,385],[1467,495]]) {
      light(x,y,84+.8*sin(t*9+x),.23+.10*sin(t*2.8+x)+.05*cos(7*t+y));
    }
    // Ripples in the torch and tree reflections.
    for (let i=0;i<130;i++) {
      const x=[567,660,721,844,1027,1112,1225,1310][i%8]+30*sin(i*345);
      const y=642+((i*87.1)%205);
      c.globalAlpha=.34*(.5+.5*sin(i+t*2.4));
      c.drawImage(warm,x+sin(t+i)*7-31,y,62,4);
    }
    for (const [x,y] of [[1227,177],[1291,266],[1178,328],[1305,400],[1163,463],[1245,490],
      [240,251],[103,143],[709,553],[831,543],[948,551],[232,615],[1382,559],[1603,629]]) {
      light(x,y,35,.24+.2*sin(t*2+x));
    }
    light(1231,78,113+16*sin(t*1.8),.6+.28*sin(t*1.8));
    sparkle(c,1231,78,22+12*sin(t*1.8));
    c.globalCompositeOperation="source-over";
    c.globalAlpha=1;
  }

  function santa(t: number) {
    const age=(t-launch)%48;
    if (age>21) return;
    const x=age*103-270;
    const climb = Math.max(0, Math.min(1, (x-967)/373));
    const y=198+16*sin(age*.72)-121*climb*climb*(3-2*climb);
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
      if (Math.hypot(x-1231,y-78)<90) launch=time-9.3;
      if (y>516 && y<607 && x>1080 && x<1360) spectacle=time;
      if (x>1340 && y>603) visitor=time;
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
