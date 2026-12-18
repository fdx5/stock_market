// Public YouTube metadata (seconds). Performances by Kevin MacLeod, CC BY 4.0.
// Each ISRC links the recording to its attribution on Incompetech.
const catalog = [
  ["RfMFGDFrjOw", 102, "징글벨", "Jingle Bells", "1100187"],
  ["RgDCNjUip8s", 265, "아름답게 장식하세", "Deck the Halls B", "1100368"],
  ["sUn3_L20M1E", 140, "즐거운 성탄절 보내세요", "We Wish You a Merry Christmas", "1100369"],
  ["D5G159TKMCU", 133, "고요한 밤 거룩한 밤", "Silent Night", "1100075"],
  ["WC3MAq9sCRM", 146, "천사들의 노래가", "Angels We Have Heard on High", "1100329"],
  ["TLOyFRwVacg", 107, "오 베들레헴 작은 골", "Oh, Little Town of Bethlehem", "1100307"],
  ["BtNRPJnwVNw", 266, "그 맑고 환한 밤중에", "It Came Upon a Midnight Clear", "1100191"],
  ["h3puGZp6DhA", 141, "이 아기는 누구일까", "What Child Is This", "1100012"],
  ["hSzFgzbGf8c", 195, "예수, 인간 소망의 기쁨", "Jesu, Joy of Man's Desiring", "1100189"],
  ["OwB0UzDseOA", 140, "참 반가운 성도여", "Adeste Fideles Waltz", "2100021"],
  ["BgJe1-YHSp4", 249, "아름답게 장식하세", "Deck the Halls A", "1100263"],
  ["TKqfv9PjTzQ", 244, "오 거룩한 밤", "Oh Holy Night", "1100127"],
  ["GOn2yBEb_oA", 106, "사탕 요정의 춤", "Dance of the Sugar Plum Fairies", "1100270"],
  ["f_1E_zdKrW4", 69, "지붕 위에서", "Up on a Housetop", "1100365"],
  ["HURpJ3MnTZ4", 142, "징글벨 · 고요한 밤", "Jingle Bells (Calm)", "1100188"],
  ["D8qICZc70e0", 51, "오 크리스마스트리", "Oh, Christmas Tree", "1100366"],
  ["mORihDYjO6E", 142, "징글벨 · 합주", "Jingle Bells 7", "1100889"],
] as const;

// Three movements. Reprise the familiar melodies with different neighbours.
const order = [
  0, 2, 15, 1, 4, 12, 14, 5, 9, 7, 10, 13, 16, 8, 6, 11, 3,
  12, 13, 10, 0, 9, 4, 6, 14, 15, 8, 2, 16, 1, 5, 7, 3, 11,
  9, 1, 7, 14, 4, 5, 10, 8, 2, 6, 3,
];
export const carols = order.map(i => {
  const [id, seconds, ko, en, code] = catalog[i];
  return { id, seconds, ko, en, source: "https://incompetech.com/music/royalty-free/index.html?isrc=USUAN" + code };
});
export const totalSeconds = carols.reduce((sum, song) => sum + song.seconds, 0);
export const duration = (s: number) => Math.floor(s / 60) + ":" + String(s % 60).padStart(2, "0");
