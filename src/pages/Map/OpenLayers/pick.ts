/**
 * 悬停 / 单击的屏幕拾取，不走 OpenLayers 的 forEachFeatureAtPixel。
 * forEachFeatureAtPixel 要把命中范围内的要素逐个画到一块小画布上再读像素；悬停时每帧都做一遍，
 * 再加上结果写进 React state 引起整页重渲染，是悬停开销的大头。
 * 这里直接用已经算好的墨卡托坐标：点用均匀网格索引找最近的一个，六边形用坐标反算所在格子，都是常数时间。
 */

/** 网格边长（米）：街区级（缩放 12 以上）一次查 3×3 格就够 */
export const GRID_CELL = 256;

export interface PointGrid {
  cell: number;
  buckets: Map<number, number[]>;
}

const key = (gx: number, gy: number) => (gx + 1e6) * 4e6 + (gy + 1e6);

export const buildPointGrid = (
  xs: ArrayLike<number>,
  ys: ArrayLike<number>,
  indices: readonly number[],
  cell = GRID_CELL,
): PointGrid => {
  const buckets = new Map<number, number[]>();
  for (const i of indices) {
    const k = key(Math.floor(xs[i] / cell), Math.floor(ys[i] / cell));
    const bucket = buckets.get(k);
    if (bucket) bucket.push(i);
    else buckets.set(k, [i]);
  }
  return { cell, buckets };
};

/**
 * 找 (x, y) 半径 tol（米）以内最近的点。prefer 为真的点优先（框选后高亮的点画在上面，拾取也先拾它们）。
 * 找不到返回 -1。
 */
export const nearestInGrid = (
  grid: PointGrid,
  xs: ArrayLike<number>,
  ys: ArrayLike<number>,
  x: number,
  y: number,
  tol: number,
  prefer?: (i: number) => boolean,
) => {
  const { cell, buckets } = grid;
  const gx0 = Math.floor((x - tol) / cell);
  const gx1 = Math.floor((x + tol) / cell);
  const gy0 = Math.floor((y - tol) / cell);
  const gy1 = Math.floor((y + tol) / cell);
  // 视野放得很大、容差盖住太多格子时不拾取（只在缩放 12 以上用，正常到不了）
  if ((gx1 - gx0 + 1) * (gy1 - gy0 + 1) > 400) return -1;
  const tol2 = tol * tol;
  let best = -1;
  let bestD = Infinity;
  let bestPreferred = false;
  for (let gx = gx0; gx <= gx1; gx += 1) {
    for (let gy = gy0; gy <= gy1; gy += 1) {
      const bucket = buckets.get(key(gx, gy));
      if (!bucket) continue;
      for (const i of bucket) {
        const dx = xs[i] - x;
        const dy = ys[i] - y;
        const d = dx * dx + dy * dy;
        if (d > tol2) continue;
        const preferred = prefer ? prefer(i) : false;
        if (preferred !== bestPreferred ? preferred : d < bestD) {
          best = i;
          bestD = d;
          bestPreferred = preferred;
        }
      }
    }
  }
  return best;
};

/** 单个小区的圆点半径（像素），和 styles.ts 的 pointStyle 一致 */
export const pointRadius = (zoom: number) => (zoom >= 15 ? 5 : zoom >= 13.5 ? 4 : 3);
