// Seven "tide signals" hidden through the lounge and the observatory. Walking up to one
// lights it; finding all of them wakes the oculus. Positions are world metres at floor level.
export type TideSignal = {
  id: string;
  x: number; z: number; floor: number;
  ko: [string, string];
  en: [string, string];
};

export const TIDE_SIGNALS: TideSignal[] = [
  { id: "apse", x: -42.0, z: -3.0, floor: 0,
    ko: ["곡면 유리 끝", "곶의 끝을 감싸는 유리 벽. 바다와 숲이 한 화면에 이어집니다."],
    en: ["The glass apse", "The curved glazing wraps the tip of the headland: sea and forest in one sweep."] },
  { id: "court", x: -26.92, z: 0, floor: -0.935,
    ko: ["선큰 코트", "다섯 단 아래 쿼차이트 메달리온. 오큘러스의 달빛이 이곳으로 떨어집니다."],
    en: ["The sunken court", "Five treads down to the quartzite medallion, where the oculus pours its moonlight."] },
  { id: "forest", x: -34.0, z: 6.1, floor: 0,
    ko: ["숲의 창", "갈래 기둥 사이로 해안 숲이 보입니다. 기둥은 오큘러스 가장자리까지 지붕을 받칩니다."],
    en: ["The forest bay", "Between the forked piers the coastal woods; each pier carries the roof to the oculus rim."] },
  { id: "portal", x: -13.2, z: 0.4, floor: 0,
    ko: ["석조 포털", "예전 서쪽 창이 두 홀을 잇는 아치가 되었습니다."],
    en: ["The stone portal", "The former west window is now the arch joining the two halls."] },
  { id: "gallery", x: -8.4, z: 3.4, floor: 0,
    ko: ["후면 갤러리", "책장 알코브와 수련 그림이 걸린 조용한 벽."],
    en: ["The rear gallery", "The book alcove and the water-lily wall."] },
  { id: "sea", x: 3.0, z: -6.3, floor: 0,
    ko: ["바다 창", "투명 LED 너머로 방파제에 부서지는 파도."],
    en: ["The sea window", "Beyond the transparent LED, surf breaking on the reef."] },
  { id: "east", x: 10.0, z: -0.8, floor: 0,
    ko: ["동쪽 라운지", "벽면 조명이 청동과 가죽 위로 흐르는 라운지의 끝."],
    en: ["The east lounge", "The far end, where the wall washes run over bronze and leather."] },
];

export const TIDE_STORE = "wz-tide-signals";
export type TideEvent = { found: string[]; latest?: TideSignal; complete: boolean };

export function readFound(): string[] {
  try {
    const raw = JSON.parse(localStorage.getItem(TIDE_STORE) || "[]");
    return Array.isArray(raw) ? raw.filter(id => TIDE_SIGNALS.some(s => s.id === id)) : [];
  } catch {
    return [];
  }
}

export function saveFound(found: string[]) {
  try { localStorage.setItem(TIDE_STORE, JSON.stringify(found)); } catch { /* private mode */ }
}
