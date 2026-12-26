/* Autopilot state is always shown on the HUD. The short chime is
 * opt-in through the drone sound control. Never queue OS speech. */
let ctx: AudioContext | null = null;
let chimeOutput: GainNode | null = null;
function audio() {
  const AC = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!AC) return null;
  ctx ??= new AC();
  if (ctx.state === "suspended") void ctx.resume().catch(() => {});
  return ctx;
}

/** One soft bell-like tone: a sine and its octave, a quick attack and a ringing decay. */
function tone(c: AudioContext, out: AudioNode, at: number, freq: number, length: number, level: number) {
  for (const [mult, part] of [[1, 1], [2, .28], [3, .08]] as const) {
    const o = c.createOscillator(), g = c.createGain();
    o.type = "sine";
    o.frequency.setValueAtTime(freq * mult, at);
    g.gain.setValueAtTime(0, at);
    g.gain.linearRampToValueAtTime(level * part, at + .012);
    g.gain.exponentialRampToValueAtTime(.0001, at + length);
    o.connect(g).connect(out); o.start(at); o.stop(at + length + .05);
  }
}

function chime() {
  const c = audio(); if (!c) return;
  const out = c.createGain(); out.gain.value = .5; out.connect(c.destination);
  chimeOutput = out;
  const t = c.currentTime + .02;
  // engaged: two clear rising notes (E6 → A6), the second held
  tone(c, out, t, 1318.5, .35, .32);
  tone(c, out, t + .16, 1760, .7, .3);
}

/** Stop any ringing tail, including on manual takeover and unmount. */
export function stopAutopilotChime() {
  chimeOutput?.disconnect();
  chimeOutput = null;
}

export function autopilotCallout(on: boolean, muted: boolean) {
  stopAutopilotChime();
  if (on && !muted) chime();
}
