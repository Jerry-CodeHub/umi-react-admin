/**
 * 六边形分箱（kepler.gl / deck.gl HexagonLayer 的做法）：小比例尺下两万多个点叠成一片，
 * 按六边形格子计数后，「哪里密」「哪里空」比散点清楚得多。
 * 在 Web Mercator 米坐标里分箱（与地图同一平面），尖顶六边形、轴向坐标 (q, r)。
 */

const R = 6378137;
export const mercatorX = (lon: number) => (R * lon * Math.PI) / 180;
export const mercatorY = (lat: number) => R * Math.log(Math.tan(Math.PI / 4 + (lat * Math.PI) / 360));

const SQRT3 = Math.sqrt(3);

export interface HexBin {
  q: number;
  r: number;
  count: number;
  /** 各类别的计数（下标由调用方定，如运营商下标） */
  byCategory: number[];
}

/** 浮点轴向坐标取整到最近的六边形（立方坐标取整） */
const hexRound = (fq: number, fr: number): [number, number] => {
  const fs = -fq - fr;
  let q = Math.round(fq);
  let r = Math.round(fr);
  const s = Math.round(fs);
  const dq = Math.abs(q - fq);
  const dr = Math.abs(r - fr);
  const ds = Math.abs(s - fs);
  if (dq > dr && dq > ds) q = -r - s;
  else if (dr > ds) r = -q - s;
  return [q, r];
};

export const pointToHex = (x: number, y: number, size: number) =>
  hexRound(((SQRT3 / 3) * x - y / 3) / size, ((2 / 3) * y) / size);

export const hexCenter = (q: number, r: number, size: number): [number, number] => [
  size * SQRT3 * (q + r / 2),
  size * 1.5 * r,
];

/** 六个顶点（闭合环，首尾相同），可直接作为 Polygon 的外环 */
export const hexRing = (q: number, r: number, size: number) => {
  const [cx, cy] = hexCenter(q, r, size);
  const ring: [number, number][] = [];
  for (let k = 0; k <= 6; k += 1) {
    const angle = (Math.PI / 180) * (60 * (k % 6) - 30);
    ring.push([cx + size * Math.cos(angle), cy + size * Math.sin(angle)]);
  }
  return ring;
};

export const binHexagons = (
  xs: ArrayLike<number>,
  ys: ArrayLike<number>,
  indices: readonly number[],
  category: ArrayLike<number>,
  categories: number,
  size: number,
) => {
  const bins = new Map<string, HexBin>();
  for (const i of indices) {
    const [q, r] = pointToHex(xs[i], ys[i], size);
    const key = `${q},${r}`;
    let bin = bins.get(key);
    if (!bin) {
      bin = { q, r, count: 0, byCategory: new Array<number>(categories).fill(0) };
      bins.set(key, bin);
    }
    bin.count += 1;
    bin.byCategory[category[i]] += 1;
  }
  return [...bins.values()];
};

/** 分位数断点：颜色按名次分档，少数特别密的格子不会把其余格子都压成最浅一档 */
export const quantileBreaks = (values: readonly number[], classes: number) => {
  if (values.length === 0) return [];
  const sorted = [...values].sort((a, b) => a - b);
  const breaks: number[] = [];
  for (let k = 1; k < classes; k += 1) {
    const v = sorted[Math.min(sorted.length - 1, Math.floor((k / classes) * sorted.length))];
    if (breaks.length === 0 || v > breaks[breaks.length - 1]) breaks.push(v);
  }
  return breaks;
};

export const classOf = (value: number, breaks: readonly number[]) => {
  let k = 0;
  while (k < breaks.length && value >= breaks[k]) k += 1;
  return k;
};

/** 按缩放级选格子边长（米）：屏幕上大约 14–28 像素宽 */
export const hexSizeForZoom = (zoom: number) => {
  if (zoom < 9) return 3200;
  if (zoom < 10) return 1600;
  if (zoom < 11) return 800;
  return 400;
};

/** 放大到这一级以上改画单个小区 */
export const POINT_ZOOM = 12;
