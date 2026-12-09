/* 우주 갤러리 (/space, 2026-12-09) — NASA Roman Space Telescope first images.
   Every pixel comes from NASA/STScI: the Deep Zoom tiles that science.nasa.gov embeds
   (stsci-opo.org) and NASA's own image CDN. Nothing is stored or served by this site. */

export type SpaceImage = {
  key: string;
  name: string;
  ko: string;
  blurb: string;
  id: string;
  width: number;
  height: number;
  format: "jpg" | "png";
  focus?: string;
};

export const SPACE_SOURCE = "https://science.nasa.gov/mission/roman-space-telescope/first-images/";
export const SPACE_HERO = "https://assets.science.nasa.gov/dynamicimage/assets/science/missions/rst/science/first-images/Roman%20First%207.jpg?w=2400";
export const SPACE_TELESCOPE = "https://assets.science.nasa.gov/dynamicimage/assets/science/missions/rst/spacecraft-illustrations/Roman_BeautyPass2026-med.png?w=960";
export const SPACE_MISSION = "https://science.nasa.gov/mission/roman-space-telescope/";
const TILE_ROOT = "https://stsci-opo.org/STScI-";
export const TILE_SIZE = 256;
export const TILE_OVERLAP = 1;

export const SPACE_IMAGES: SpaceImage[] = [
  { key: "carina", name: "Carina Nebula Complex", ko: "용골자리 성운", id: "01M8T3MQVVB82KNJ2RBHKEM0ND", width: 45680, height: 28406, format: "jpg",
    blurb: "우리 은하 남쪽 하늘의 거대한 별 탄생 구역. 가스 기둥과 갓 태어난 별무리가 뒤섞여 있습니다." },
  { key: "lmc", name: "Large Magellanic Cloud Core", ko: "대마젤란은하 중심부", id: "01M84PD57MCHYM3B4JF4878WPS", width: 52205, height: 31171, format: "jpg",
    blurb: "우리 은하를 도는 이웃 은하. 셀 수 없이 많은 별이 모래알처럼 빽빽하게 펼쳐집니다." },
  { key: "fornax", name: "Ghostly Galaxy Fornax A", ko: "유령 은하 포르낙스 A", id: "01M89HW1PJ88FH3T7X9EATNR95", width: 30237, height: 19976, format: "png",
    blurb: "다른 은하를 삼키며 자란 거대 타원은하. 희미한 껍질과 먼지 띠가 유령처럼 남아 있습니다." },
  { key: "abell", name: "Abell 3128 Galaxy Cluster", ko: "은하단 Abell 3128", id: "01M8G3A09A2C9YBP30DJNDAQNK", width: 31000, height: 21000, format: "jpg",
    blurb: "수많은 은하가 모인 은하단. 확대할수록 배경의 더 먼 은하들이 색종이처럼 쏟아집니다." },
  { key: "milkyway", name: "Milky Way Core", ko: "우리 은하 중심", id: "01M8S7KHFSSGZG3Y26GBBRKDS8", width: 97501, height: 107819, format: "jpg",
    blurb: "초대질량 블랙홀이 있는 우리 은하의 심장부. 100억 화소가 넘는, 갤러리에서 가장 큰 이미지입니다." },
  { key: "orion", name: "Orion Nebula", ko: "오리온 성운", id: "01M8PTVR3M16AVNEX6S6D1HV45", width: 55320, height: 57844, format: "jpg",
    blurb: "맨눈으로도 보이는 가장 가까운 별 공장. 푸른 빛 속에서 새 별과 행성계가 만들어지고 있습니다." },
];

export const tileRoot = (image: SpaceImage) => `${TILE_ROOT}${image.id}/manifest_files/`;
export const maxLevel = (image: SpaceImage) => Math.ceil(Math.log2(Math.max(image.width, image.height)));

/** The deepest pyramid level whose whole image fits in `limit` pixels. */
export function previewLevel(image: SpaceImage, limit: number) {
  const top = maxLevel(image);
  for (let level = top; level >= 0; level--) {
    const scale = 2 ** (top - level);
    if (Math.max(Math.ceil(image.width / scale), Math.ceil(image.height / scale)) <= limit) return level;
  }
  return 0;
}

/** Tiles of one level, placed in that level's pixel space (overlap removed by position). */
export function previewTiles(image: SpaceImage, level: number) {
  const scale = 2 ** (maxLevel(image) - level);
  const width = Math.ceil(image.width / scale), height = Math.ceil(image.height / scale);
  const tiles: { href: string; x: number; y: number; w: number; h: number }[] = [];
  for (let ty = 0; ty * TILE_SIZE < height; ty++) {
    for (let tx = 0; tx * TILE_SIZE < width; tx++) {
      const x = tx * TILE_SIZE - (tx ? TILE_OVERLAP : 0), y = ty * TILE_SIZE - (ty ? TILE_OVERLAP : 0);
      const w = Math.min(width, (tx + 1) * TILE_SIZE + TILE_OVERLAP) - x;
      const h = Math.min(height, (ty + 1) * TILE_SIZE + TILE_OVERLAP) - y;
      tiles.push({ href: `${tileRoot(image)}${level}/${tx}_${ty}.${image.format}`, x, y, w, h });
    }
  }
  return { width, height, tiles };
}

/** An inline Deep Zoom source: no manifest request (stsci-opo.org sends no CORS header). */
export function tileSource(image: SpaceImage) {
  return {
    Image: {
      xmlns: "http://schemas.microsoft.com/deepzoom/2008",
      Url: tileRoot(image),
      Format: image.format,
      Overlap: String(TILE_OVERLAP),
      TileSize: String(TILE_SIZE),
      Size: { Width: String(image.width), Height: String(image.height) },
    },
  };
}

/** Pixel count in 억 (10^8): 45,680 × 28,406 → "13억 화소". */
export const pixelCount = (image: SpaceImage) => `${Math.round(image.width * image.height / 1e8)}억 화소`;
