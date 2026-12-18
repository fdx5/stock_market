// The source's description lists the first start time for each song.
// Keep one YouTube player for the full mix, including the later reprises.
export const videoId = "XEUjTGfuCdA";
export const mixLength = 3 * 3600 + 8 * 60 + 37;
export const chapters = [
  [0, "My Christmas Wish"],
  [204, "Silver Christmas"],
  [368, "Wrapped in Winter"],
  [529, "Christmas With You"],
  [706, "Christmas Is Calling"],
  [884, "Under the Christmas Lights"],
  [1076, "Silver on the Rooftops"],
  [1180, "Just What I Wanted"],
  [1330, "All Through December"],
  [1528, "Yours and Mine This Christmas"],
  [1670, "Christmas Looks Like You"],
  [1807, "December Keeps Us Close"],
  [2002, "Save Me a Place"],
  [2185, "December With You"],
  [2368, "Need Some Help"],
  [2529, "Our First Christmas"],
  [2658, "When the Snow Begins"],
] as const;

export function chapterAt(seconds: number) {
  const next = chapters.findIndex(([at]) => at > seconds);
  return (next < 0 ? chapters.length : next) - 1;
}

export function duration(s: number) {
  const h = Math.floor(s / 3600), m = Math.floor(s / 60) % 60;
  return (h ? h + ":" + String(m).padStart(2, "0") : m) + ":" + String(Math.floor(s % 60)).padStart(2, "0");
}
