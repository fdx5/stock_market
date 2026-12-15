/** The site's only music catalogue. IDs are the owner's approved YouTube uploads. */
export interface BgmTrack {
  id: string;
  title: string;
  channel: string;
  /** Decorative fallback settings; the normal meter reads measured envelopes. */
  bpm: number;
  energy: number;
  bass: number;
  bright: number;
}

export const BGM_TRACKS: readonly BgmTrack[] = [
  { id: "syGyHZYsob0", title: "Best Trance 2026 · Uplifting, Vocal & Melodic Trance Mix", channel: "Trance Nova", bpm: 138, energy: 0.85, bass: 0.82, bright: 0.72 },
  { id: "TZgFg0Ok7W0", title: "Deep work music · Minimalist ambient beats", channel: "Aurora Work", bpm: 72, energy: 0.45, bass: 0.5, bright: 0.48 },
  { id: "i4H4rSk30IE", title: "AFTER MIDNIGHT · Dark Electronic Music", channel: "SoundFlow Lab", bpm: 100, energy: 0.68, bass: 0.78, bright: 0.52 },
  { id: "uX6jCay0c6I", title: "CEO Mode · Deep Work Music", channel: "Deep Idle Room", bpm: 90, energy: 0.55, bass: 0.62, bright: 0.5 },
  { id: "2moWP_PSooE", title: "DARK CYBERPUNK · Atmospheric Electronic", channel: "Atmospheric Electronic", bpm: 100, energy: 0.66, bass: 0.78, bright: 0.5 },
  { id: "bcmTHIqefMk", title: "DARK SIGNAL · SoundFlow Lab", channel: "SoundFlow Lab", bpm: 100, energy: 0.7, bass: 0.8, bright: 0.55 },
  { id: "zXGb3k-A1Vo", title: "NIGHT PROTOCOL · SoundFlow Lab", channel: "SoundFlow Lab", bpm: 100, energy: 0.68, bass: 0.78, bright: 0.52 },
  { id: "-lbbHQbZNKg", title: "Lights · Sappheiros", channel: "Audio Library", bpm: 100, energy: 0.66, bass: 0.72, bright: 0.5 },
  { id: "pF2tXC1pXNo", title: "Chill · sakura Hz", channel: "Audio Library", bpm: 80, energy: 0.48, bass: 0.55, bright: 0.4 },
  { id: "DUWRbl3eVi0", title: "Dawn · Sappheiros", channel: "Sappheiros", bpm: 90, energy: 0.62, bass: 0.7, bright: 0.48 },
  { id: "6WQjgHuUDWU", title: "Lost Within · A Himitsu", channel: "A Himitsu", bpm: 100, energy: 0.7, bass: 0.78, bright: 0.6 },
  { id: "vP4jqXzphvc", title: "Way Home · Tokyo Music Walker", channel: "Tokyo Music Walker", bpm: 90, energy: 0.5, bass: 0.55, bright: 0.48 },
  { id: "uYjUI_zeeJk", title: "White Petals · Keys of Moon", channel: "BreakingCopyright", bpm: 70, energy: 0.35, bass: 0.25, bright: 0.65 },
  { id: "TrNDRrDXQdo", title: "Nocturne · Nomyn", channel: "Audio Library", bpm: 80, energy: 0.48, bass: 0.6, bright: 0.45 },
  { id: "8PqN8kexaT0", title: "Breath of the Galaxy", channel: "TJ World", bpm: 72, energy: 0.42, bass: 0.5, bright: 0.6 },
  { id: "TMXlHacZSh0", title: "Interstellar Drift", channel: "TJ World", bpm: 76, energy: 0.5, bass: 0.55, bright: 0.62 },
  { id: "7dn32JVyB6s", title: "Map in Grey", channel: "TJ World", bpm: 68, energy: 0.38, bass: 0.35, bright: 0.5 },
  { id: "DzYp5uqixz0", title: "Embrace · Sappheiros", channel: "BreakingCopyright", bpm: 90, energy: 0.58, bass: 0.65, bright: 0.52 },
  { id: "DHNZeIy4kjs", title: "Lost Within · A Himitsu", channel: "Audio Library", bpm: 100, energy: 0.7, bass: 0.78, bright: 0.6 },
  { id: "twTHMnVM9L4", title: "Inception · Angel Lover", channel: "Angel Lover", bpm: 90, energy: 0.6, bass: 0.62, bright: 0.55 },
  { id: "LhMyAYil3N8", title: "Deep Focus Music · ZEN Mode Flow", channel: "Power Hour Focus", bpm: 70, energy: 0.4, bass: 0.45, bright: 0.5 },
];

export const BGM_SESSION_KEY = "kospimap.bgm.session.v3";
/** The opener of every new visit: DARK SIGNAL · SoundFlow Lab (owner's request, 12-04/12-05). */
export const BGM_OPENER_ID = "bcmTHIqefMk";
/** Sky Rail always opens with Best Trance 2026 (owner's request, 12-15). */
export const SKY_RAIL_BGM_ID = "syGyHZYsob0";
type StorageAccess = Pick<Storage, "getItem" | "setItem">;

/** A new visit always opens with DARK SIGNAL (BGM_OPENER_ID); every other song follows in
 * random order, and each finished lap is shuffled again. Route changes keep the current song.
 * Storage holds only the public ID of the song last heard in this tab: a reload in the same
 * tab is not a new visit, so it shuffles freely and never opens by repeating that song. */
export function createBgmSession(storage?: StorageAccess, random: () => number = Math.random) {
  const order = BGM_TRACKS.map(track => track.id);
  let cursor = 0;
  const shuffle = (last: string | null) => {
    for (let i = order.length - 1; i > 0; i--) {
      const j = Math.floor(random() * (i + 1));
      [order[i], order[j]] = [order[j], order[i]];
    }
    if (order[0] === last) {
      const j = 1 + Math.floor(random() * (order.length - 1));
      [order[0], order[j]] = [order[j], order[0]];
    }
  };
  const persist = () => {
    try { storage?.setItem(BGM_SESSION_KEY, order[cursor]); }
    catch { /* Private mode/quota: navigation still shares this module's session. */ }
  };
  let last: string | null = null;
  try { last = storage?.getItem(BGM_SESSION_KEY) ?? null; } catch { /* Blocked storage. */ }
  shuffle(last);
  if (last === null) {
    const opener = order.indexOf(BGM_OPENER_ID);
    if (opener > 0) [order[0], order[opener]] = [order[opener], order[0]];
  }
  persist();
  return {
    get track(): BgmTrack { return BGM_TRACKS.find(track => track.id === order[cursor])!; },
    get position() { return cursor + 1; },
    get total() { return order.length; },
    /** Make a track the current one without dropping any other from this lap
     * (resuming a song across a full page load). */
    seek(id: string) {
      const index = order.indexOf(id);
      if (index < 0) return;
      [order[cursor], order[index]] = [order[index], order[cursor]];
      persist();
    },
    advance(step: number) {
      const target = cursor + step;
      if (step > 0 && target >= order.length) {
        shuffle(order[cursor]);
        cursor = 0;
      } else cursor = (target % order.length + order.length) % order.length;
      persist();
    },
  };
}

let storage: StorageAccess | undefined;
try { storage = window.sessionStorage; } catch { /* Storage access can throw. */ }
export const bgmSession = createBgmSession(storage);
