const icons = {
  play: "M6 4Q6 2 8 3L21 11Q22 12 21 13L8 21Q6 22 6 20Z",
  pause: "M5 4H10V20H5ZM14 4H19V20H14Z",
  prev: "M4 4H6V20H4ZM20 4L7 12 20 20Z",
  next: "M18 4H20V20H18ZM4 4L17 12 4 20Z",
  list: "M3 5h17M3 11h10M3 17h7M18 17.5v-8l4 1.5m-4 6.5a2.7 2.2 0 1 1-5.4 0 2.7 2.2 0 1 1 5.4 0",
  back: "M20 12H4m7-7-7 7 7 7",
  close: "M5 5l14 14M19 5 5 19",
  expand: "M9 4H4v5M15 4h5v5M4 15v5h5M20 15v5h-5",
  shrink: "M4 9h5V4m6 0v5h5M9 20v-5H4m11 5v-5h5",
  snow: "M12 1v22M9 3l3 3 3-3M9 21l3-3 3 3M2.5 6.5l19 11M3 10l4-1-1-4M18 19l-1-4 4-1M2.5 17.5l19-11M6 19l1-4-4-1M21 10l-4-1 1-4",
  share: "M8 11l8-5M8 13l8 5M8 12a3 3 0 1 1-6 0 3 3 0 1 1 6 0M22 5a3 3 0 1 1-6 0 3 3 0 1 1 6 0M22 19a3 3 0 1 1-6 0 3 3 0 1 1 6 0",
  magic: "M11 3Q11 13 2 13Q11 13 11 22Q11 13 20 13Q11 13 11 3ZM19 1v6M16 4h6M4 3v4M2 5h4",
};
export function Icon({ name }: { name: keyof typeof icons }) {
  return <svg viewBox="0 0 24 24" width="22" height="22" fill={["prev","next","play","pause"].includes(name) ? "currentColor" : "none"} stroke="currentColor" strokeWidth="1.65" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={icons[name]} /></svg>;
}
