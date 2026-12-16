/**
 * 全美基站密度（public/data/map/us-cell-grid.json，OpenCelliD CC BY-SA 4.0）与美国主要居民点
 * （public/data/map/us-places.json，Natural Earth，公有领域），两份都由 scripts/map-data/build.mjs 生成。
 *
 * 网格是 0.05° 的计数（约 5 公里），分 5G NR、LTE、2G/3G 三类。密度页再按 GeoHash 合并成更大的格子：
 * GeoHash 的格子边界固定，同一个编码在任何系统里都指同一块地，方便和别的数据对照。
 * 注意这是 OpenCelliD 众包测到的小区数，城市里用户多、上报多，数字同时反映「基站多」和「测的人多」。
 */
import { centerGeoHash, geohashBounds } from '@/utils/MapCompute/geoHash';

export interface UsGridMeta {
  source: string;
  license: string;
  attribution: string;
  sourceSha256: string;
  cellDeg: number;
  totalCells: number;
  droppedAnomalies: { lon: number; lat: number; cells: number }[];
}

interface RawGrid {
  meta: UsGridMeta;
  iy: number[];
  ix: number[];
  nr: number[];
  lte: number[];
  legacy: number[];
}

export interface UsGrid {
  meta: UsGridMeta;
  count: number;
  lon: Float64Array;
  lat: Float64Array;
  nr: Uint32Array;
  lte: Uint32Array;
  legacy: Uint32Array;
}

export interface Place {
  name: string;
  zh: string;
  state: string;
  pop: number;
  lon: number;
  lat: number;
}

interface RawPlaces {
  meta: { source: string; license: string; attribution: string; count: number };
  states: string[];
  places: [string, string, number, number, number, number][];
}

/** 解码网格：iy 全程差分；ix 同一行内差分、换行时写原值 */
export const decodeUsGrid = (raw: RawGrid): UsGrid => {
  const n = raw.iy.length;
  const lon = new Float64Array(n);
  const lat = new Float64Array(n);
  const step = raw.meta.cellDeg;
  let iy = 0;
  let ix = 0;
  for (let i = 0; i < n; i += 1) {
    const dy = raw.iy[i];
    iy += dy;
    ix = i > 0 && dy === 0 ? ix + raw.ix[i] : raw.ix[i];
    lon[i] = ix * step;
    lat[i] = iy * step;
  }
  return {
    meta: raw.meta,
    count: n,
    lon,
    lat,
    nr: Uint32Array.from(raw.nr),
    lte: Uint32Array.from(raw.lte),
    legacy: Uint32Array.from(raw.legacy),
  };
};

export const decodePlaces = (raw: RawPlaces): Place[] =>
  raw.places.map(([name, zh, state, pop, lon, lat]) => ({ name, zh, state: raw.states[state], pop, lon, lat }));

const fetchJson = <T>(name: string): Promise<T> =>
  fetch(`${PUBLIC_PATH}data/map/${name}`).then((res) => {
    if (!res.ok) throw new Error(`${name}: HTTP ${res.status}`);
    return res.json() as Promise<T>;
  });

let pending: Promise<{ grid: UsGrid; places: Place[] }> | undefined;

/** 网格（约 190 KB gzip）和居民点一起取，整个会话只下载、解码一次；失败后允许重试 */
export const loadUsDensity = () => {
  pending ??= Promise.all([fetchJson<RawGrid>('us-cell-grid.json'), fetchJson<RawPlaces>('us-places.json')])
    .then(([grid, places]) => ({ grid: decodeUsGrid(grid), places: decodePlaces(places) }))
    .catch((error: unknown) => {
      pending = undefined;
      throw error;
    });
  return pending;
};

export interface HashCell {
  hash: string;
  west: number;
  south: number;
  east: number;
  north: number;
  lon: number;
  lat: number;
  nr: number;
  lte: number;
  legacy: number;
  total: number;
  /** 合并了多少个 0.05° 网格 */
  grids: number;
}

/** 按 GeoHash 精度合并网格；按小区总数降序 */
export const aggregateByGeohash = (grid: UsGrid, precision: number): HashCell[] => {
  const map = new Map<string, HashCell>();
  for (let i = 0; i < grid.count; i += 1) {
    const hash = centerGeoHash(grid.lat[i], grid.lon[i], precision);
    let cell = map.get(hash);
    if (!cell) {
      const b = geohashBounds(hash)!;
      cell = {
        hash,
        west: b.longitudeMin,
        south: b.latitudeMin,
        east: b.longitudeMax,
        north: b.latitudeMax,
        lon: (b.longitudeMin + b.longitudeMax) / 2,
        lat: (b.latitudeMin + b.latitudeMax) / 2,
        nr: 0,
        lte: 0,
        legacy: 0,
        total: 0,
        grids: 0,
      };
      map.set(hash, cell);
    }
    cell.nr += grid.nr[i];
    cell.lte += grid.lte[i];
    cell.legacy += grid.legacy[i];
    cell.grids += 1;
  }
  const cells = [...map.values()];
  cells.forEach((c) => {
    c.total = c.nr + c.lte + c.legacy;
  });
  return cells.sort((a, b) => b.total - a.total || (a.hash < b.hash ? -1 : 1));
};

/** 格子的大小（公里，东西 × 南北），按格子中心纬度换算 */
export const cellSizeKm = (cell: Pick<HashCell, 'west' | 'east' | 'south' | 'north' | 'lat'>) => [
  (cell.east - cell.west) * 111.32 * Math.cos((cell.lat * Math.PI) / 180),
  (cell.north - cell.south) * 110.57,
];

const distKm = (lon1: number, lat1: number, lon2: number, lat2: number) => {
  const k = Math.PI / 180;
  const a =
    Math.sin(((lat2 - lat1) * k) / 2) ** 2 +
    Math.cos(lat1 * k) * Math.cos(lat2 * k) * Math.sin(((lon2 - lon1) * k) / 2) ** 2;
  return 2 * 6371 * Math.asin(Math.sqrt(a));
};

/**
 * 给格子起名：格子里人口最多的居民点；格子里没有就找 maxKm 以内最近的一个，名字前标「近」。
 * places 已按人口降序。
 */
export const namePlace = (cell: HashCell, places: readonly Place[], maxKm = 60) => {
  const inside = places.find(
    (p) => p.lon >= cell.west && p.lon < cell.east && p.lat >= cell.south && p.lat < cell.north,
  );
  if (inside) return { place: inside, near: false, km: distKm(cell.lon, cell.lat, inside.lon, inside.lat) };
  let best: Place | undefined;
  let bestKm = maxKm;
  for (const p of places) {
    const km = distKm(cell.lon, cell.lat, p.lon, p.lat);
    if (km < bestKm) {
      best = p;
      bestKm = km;
    }
  }
  return best ? { place: best, near: true, km: bestKm } : undefined;
};

/** 格子里所有居民点（按人口降序） */
export const placesIn = (cell: HashCell, places: readonly Place[]) =>
  places.filter((p) => p.lon >= cell.west && p.lon < cell.east && p.lat >= cell.south && p.lat < cell.north);

export const nrShare = (cell: Pick<HashCell, 'nr' | 'total'>) => (cell.total ? cell.nr / cell.total : 0);
