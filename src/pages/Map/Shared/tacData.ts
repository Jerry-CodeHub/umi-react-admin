/**
 * 跟踪区（TAC / LAC）汇总：运营商规划网络的基本单位，一个跟踪区内的小区共用寻呼区域。
 * 把两万多个小区收成几百个跟踪区，总览页按它们讲「哪家在哪里部署了多少、5G 占几成」。
 * 跟踪区范围画成小区位置的凸包：OpenCelliD 的位置是众包估算，个别小区会被估到几十公里外，
 * 先剔掉离中位中心超过 3 倍中位距离的点再求凸包，免得一个离群点把整片区域拉成长条。
 */
import { isStale, operatorOf, plmnOf, radioOf, type CellDataset, type OperatorKey, type Radio } from './cellData';
import { mercatorX, mercatorY } from './hexbin';

export interface TrackingArea {
  key: string;
  plmn: string;
  operator: OperatorKey;
  area: number;
  cells: number[];
  byRadio: Record<Radio, number>;
  stale: number;
  /** 最近一次有小区被测到（Unix 天数） */
  lastSeen: number;
  /** Web Mercator 米坐标的凸包（闭合环） */
  hull: [number, number][];
  /** 凸包面积（平方公里，已按纬度做墨卡托面积修正） */
  areaKm2: number;
  center: [number, number];
}

const cross = (o: [number, number], a: [number, number], b: [number, number]) =>
  (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);

/** Andrew 单调链凸包；返回闭合环（首尾相同），点数少于 3 时返回原点集闭合 */
export const convexHull = (points: [number, number][]): [number, number][] => {
  const pts = [...points].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  if (pts.length < 3) return pts.length ? [...pts, pts[0]] : [];
  const lower: [number, number][] = [];
  for (const p of pts) {
    while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], p) <= 0) lower.pop();
    lower.push(p);
  }
  const upper: [number, number][] = [];
  for (let k = pts.length - 1; k >= 0; k -= 1) {
    const p = pts[k];
    while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], p) <= 0) upper.pop();
    upper.push(p);
  }
  const hull = lower.slice(0, -1).concat(upper.slice(0, -1));
  return [...hull, hull[0]];
};

export const ringArea = (ring: [number, number][]) => {
  let sum = 0;
  for (let k = 0; k < ring.length - 1; k += 1) sum += ring[k][0] * ring[k + 1][1] - ring[k + 1][0] * ring[k][1];
  return Math.abs(sum) / 2;
};

const median = (values: number[]) => {
  const s = [...values].sort((a, b) => a - b);
  return s.length ? s[Math.floor(s.length / 2)] : 0;
};

export const buildTrackingAreas = (ds: CellDataset, minCells = 1): TrackingArea[] => {
  const groups = new Map<string, number[]>();
  for (let i = 0; i < ds.count; i += 1) {
    const key = `${plmnOf(ds, i)}-${ds.area[i]}`;
    let list = groups.get(key);
    if (!list) groups.set(key, (list = []));
    list.push(i);
  }
  const out: TrackingArea[] = [];
  for (const [key, cells] of groups) {
    if (cells.length < minCells) continue;
    const first = cells[0];
    const byRadio: Record<Radio, number> = { NR: 0, LTE: 0, UMTS: 0, GSM: 0, CDMA: 0 };
    let stale = 0;
    let lastSeen = 0;
    for (const i of cells) {
      byRadio[radioOf(ds, i)] += 1;
      if (isStale(ds, i)) stale += 1;
      if (ds.updated[i] > lastSeen) lastSeen = ds.updated[i];
    }
    const mx = median(cells.map((i) => ds.lon[i]));
    const my = median(cells.map((i) => ds.lat[i]));
    const dist = cells.map((i) => Math.hypot((ds.lon[i] - mx) * Math.cos((my * Math.PI) / 180), ds.lat[i] - my));
    const limit = Math.max(3 * median(dist), 0.01);
    const kept = cells.filter((_, k) => dist[k] <= limit);
    const pts = kept.map((i) => [mercatorX(ds.lon[i]), mercatorY(ds.lat[i])] as [number, number]);
    const hull = convexHull(pts);
    const scale = Math.cos((my * Math.PI) / 180) ** 2;
    out.push({
      key,
      plmn: plmnOf(ds, first),
      operator: operatorOf(ds, first),
      area: ds.area[first],
      cells,
      byRadio,
      stale,
      lastSeen,
      hull,
      areaKm2: (ringArea(hull) * scale) / 1e6,
      center: [mx, my],
    });
  }
  return out.sort((a, b) => b.cells.length - a.cells.length);
};
