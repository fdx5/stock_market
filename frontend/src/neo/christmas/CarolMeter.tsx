import { useEffect, useRef, type RefObject } from "react";
import type { YtPlayer } from "../../youtubePlayer";

// The YouTube iframe exposes a playback clock, not audio samples. This is
// decorative motion locked to that clock, never a microphone or capture API.
export default function CarolMeter({ player, running }: { player: RefObject<YtPlayer | undefined>; running: boolean }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = ref.current!;
    const c = canvas.getContext("2d")!;
    const bars = 26;
    let frame = 0, previous = 0;
    const { sin, cos } = Math;
    function paint(now: number) {
      if (running) frame = requestAnimationFrame(paint);
      if (previous && now - previous < 32) return;
      previous = now;
      const t = running ? player.current?.getCurrentTime?.() ?? 0 : 0;
      c.clearRect(0,0,156,48);
      const pulse = (.5 + .5 * cos(t * 10)) ** 5;
      for (let i=0; i<bars; i++) {
        const x = i * 6 + 1, f = i / (bars - 1);
        const wave = .45 + .19 * sin(t * 6 + i * .59) + .16 * cos(t * 11 - i * 1.78) + .10 * cos(t * 4 - i * .23);
        const power = wave * (.47 + .53 * sin(Math.PI*f)) + .3 * pulse * (1 - f);
        const h = 3 + Math.min(37, running ? 38 * power : 12 * (1 + sin(i * 1.32)) * .5);
        c.fillStyle = i % 5 === 0 ? "#fff3bd" : i % 3 === 1 ? "#ff9364" : "#ffc760";
        c.beginPath();
        c.roundRect(x, 24 - h/2, 3.8, h, 2);
        c.fill();
      }
    }
    function resize() {
      canvas.width = Math.max(156, Math.round(canvas.clientWidth * devicePixelRatio));
      canvas.height = Math.max(48, Math.round(canvas.clientHeight * devicePixelRatio));
      c.setTransform(canvas.width/156,0,0,canvas.height/48,0,0);
      cancelAnimationFrame(frame);
      previous = 0;
      paint(performance.now());
    }
    const observer = new ResizeObserver(resize);
    observer.observe(canvas);
    return () => { observer.disconnect(); cancelAnimationFrame(frame); };
  }, [player, running]);
  return <canvas ref={ref} className="cv-meter" aria-hidden="true" />;
}
