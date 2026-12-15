/**
 * 范围统计用的纯函数：圆 / 矩形 / 多边形三种范围，判定哪些小区落在里面，算面积和地址栏编码。
 * 洛杉矶盆地尺度（百公里内）用局部等距投影就够准：面积误差远小于 OpenCelliD 位置本身的误差。
 */
import { haversineKm } from './aisData';
import { plmnOf, radioOf, type CellDataset } from './cellData';
import { nodeOf } from './driveData';

export type LonLat = [number, number];

export type AreaShape =
  | { kind: 'circle'; center: LonLat; radiusKm: number }
  | { kind: 'box'; west: number; south: number; east: number; north: number }
  | { kind: 'polygon'; ring: LonLat[] };

const rad = (d: number) => (d * Math.PI) / 180;

export const lonLatKm = (a: LonLat, b: LonLat) => haversineKm(a[0], a[1], b[0], b[1]);

export const pathKm = (points: readonly LonLat[]) =>
  points.reduce((sum, p, i) => (i === 0 ? 0 : sum + lonLatKm(points[i - 1], p)), 0);

/** 射线法；经纬平面判定，盆地尺度足够 */
export const pointInRing = (lon: number, lat: number, ring: readonly LonLat[]) => {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i, i += 1) {
    const [xi, yi] = ring[i];
    const [xj, yj] = ring[j];
    if (yi > lat !== yj > lat && lon < ((xj - xi) * (lat - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
};

export const shapeBounds = (shape: AreaShape): [number, number, number, number] => {
  if (shape.kind === 'box') return [shape.west, shape.south, shape.east, shape.north];
  if (shape.kind === 'circle') {
    const dLat = shape.radiusKm / 111.32;
    const dLon = dLat / Math.cos(rad(shape.center[1]));
    return [shape.center[0] - dLon, shape.center[1] - dLat, shape.center[0] + dLon, shape.center[1] + dLat];
  }
  const lons = shape.ring.map((p) => p[0]);
  const lats = shape.ring.map((p) => p[1]);
  return [Math.min(...lons), Math.min(...lats), Math.max(...lons), Math.max(...lats)];
};

export const shapeCenter = (shape: AreaShape): LonLat => {
  if (shape.kind === 'circle') return shape.center;
  const [w, s, e, n] = shapeBounds(shape);
  return [(w + e) / 2, (s + n) / 2];
};

export const contains = (shape: AreaShape, lon: number, lat: number) => {
  if (shape.kind === 'circle') return lonLatKm(shape.center, [lon, lat]) <= shape.radiusKm;
  if (shape.kind === 'box') return lon >= shape.west && lon <= shape.east && lat >= shape.south && lat <= shape.north;
  return pointInRing(lon, lat, shape.ring);
};

/** 范围内的小区下标（先用外接矩形粗筛，再精判） */
export const cellsInShape = (ds: CellDataset, shape: AreaShape) => {
  const [w, s, e, n] = shapeBounds(shape);
  const out: number[] = [];
  for (let i = 0; i < ds.count; i += 1) {
    const lon = ds.lon[i];
    const lat = ds.lat[i];
    if (lon < w || lon > e || lat < s || lat > n) continue;
    if (contains(shape, lon, lat)) out.push(i);
  }
  return out;
};

/** 面积（平方公里）：以范围中心做局部等距投影后用鞋带公式 */
export const shapeAreaKm2 = (shape: AreaShape) => {
  if (shape.kind === 'circle') return Math.PI * shape.radiusKm ** 2;
  const ring: LonLat[] =
    shape.kind === 'box'
      ? [
          [shape.west, shape.south],
          [shape.east, shape.south],
          [shape.east, shape.north],
          [shape.west, shape.north],
        ]
      : shape.ring;
  const [, lat0] = shapeCenter(shape);
  const kx = 111.32 * Math.cos(rad(lat0));
  const ky = 110.574;
  let twice = 0;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i, i += 1) {
    twice += ring[j][0] * kx * (ring[i][1] * ky) - ring[i][0] * kx * (ring[j][1] * ky);
  }
  return Math.abs(twice) / 2;
};

/** 圆周 / 多边形 / 矩形的外环（闭合前的顶点序列），给地图画边界用 */
export const shapeRing = (shape: AreaShape, steps = 96): LonLat[] => {
  if (shape.kind === 'polygon') return shape.ring;
  if (shape.kind === 'box')
    return [
      [shape.west, shape.south],
      [shape.east, shape.south],
      [shape.east, shape.north],
      [shape.west, shape.north],
    ];
  const dLat = shape.radiusKm / 110.574;
  const dLon = shape.radiusKm / (111.32 * Math.cos(rad(shape.center[1])));
  return Array.from({ length: steps }, (_, k) => {
    const a = (k / steps) * 2 * Math.PI;
    return [shape.center[0] + dLon * Math.sin(a), shape.center[1] + dLat * Math.cos(a)] as LonLat;
  });
};

const r5 = (v: number) => Number(v.toFixed(5));

/** 地址栏编码：c:lon,lat,km / b:w,s,e,n / p:lon,lat;lon,lat;… */
export const encodeShape = (shape: AreaShape) => {
  if (shape.kind === 'circle')
    return `c:${r5(shape.center[0])},${r5(shape.center[1])},${Number(shape.radiusKm.toFixed(3))}`;
  if (shape.kind === 'box') return `b:${[shape.west, shape.south, shape.east, shape.north].map(r5).join(',')}`;
  return `p:${shape.ring.map((p) => `${r5(p[0])},${r5(p[1])}`).join(';')}`;
};

const finite = (values: number[]) => values.length > 0 && values.every(Number.isFinite);

export const decodeShape = (text: string | null | undefined): AreaShape | undefined => {
  if (!text) return undefined;
  const [kind, body = ''] = text.split(':');
  if (kind === 'c') {
    const v = body.split(',').map(Number);
    if (v.length === 3 && finite(v) && v[2] > 0 && v[2] <= 50)
      return { kind: 'circle', center: [v[0], v[1]], radiusKm: v[2] };
  }
  if (kind === 'b') {
    const v = body.split(',').map(Number);
    if (v.length === 4 && finite(v) && v[0] < v[2] && v[1] < v[3])
      return { kind: 'box', west: v[0], south: v[1], east: v[2], north: v[3] };
  }
  if (kind === 'p') {
    const ring = body.split(';').map((pair) => pair.split(',').map(Number) as LonLat);
    if (ring.length >= 3 && ring.length <= 200 && ring.every((p) => p.length === 2 && finite(p)))
      return { kind: 'polygon', ring };
  }
  return undefined;
};

/**
 * 基站柱：范围内每个基站（运营商 + eNB / gNB 号）一根。OpenCelliD 给的是每个小区各自的估算位置，
 * 同一基站的几个扇区散在几处；像 CellMapper 那样按基站号并起来，位置取各扇区按样本数加权的平均。
 */
export interface NodeColumn {
  key: string;
  node: number;
  lon: number;
  lat: number;
  cells: number[];
  /** 运营商下标（ds.operators） */
  op: number;
  nr: boolean;
}

export const nodesOf = (ds: CellDataset, indices: readonly number[]): NodeColumn[] => {
  const groups = new Map<string, NodeColumn & { weight: number }>();
  for (const i of indices) {
    const nr = radioOf(ds, i) === 'NR';
    const node = nodeOf(ds, i);
    const key = `${plmnOf(ds, i)}-${nr ? 'g' : 'e'}${node}`;
    const w = Math.max(1, ds.samples[i]);
    const g = groups.get(key);
    if (!g)
      groups.set(key, { key, node, lon: ds.lon[i] * w, lat: ds.lat[i] * w, weight: w, cells: [i], op: ds.op[i], nr });
    else {
      g.lon += ds.lon[i] * w;
      g.lat += ds.lat[i] * w;
      g.weight += w;
      g.cells.push(i);
    }
  }
  return [...groups.values()]
    .map(({ weight, ...g }) => ({ ...g, lon: g.lon / weight, lat: g.lat / weight }))
    .sort((a, b) => b.cells.length - a.cells.length || (a.key < b.key ? -1 : 1));
};
