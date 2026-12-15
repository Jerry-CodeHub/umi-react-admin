/**
 * 覆盖预测：用洛杉矶盆地真实基站的位置（OpenCelliD，按 eNB / gNB 并站）和路测页同一套传播模型，
 * 算出整片盆地每一格的最强信号（RSRP）、主服务站和重叠覆盖数，像 Atoll、Planet 这类规划工具的预测图。
 *
 * 模型：等效发射功率 − COST-231 Hata（中等城市与郊区、基站 30 m、终端 1.5 m）− 天线垂直方向图，
 * 不含阴影衰落、楼宇和地形，所以是「中值预测」，界面上标成模型估算。
 * 离最近的已知基站超过 GAP_KM 的格子算数据缺口：众包数据在那里太稀，不当作网络差。
 */
import type { CellDataset, OperatorKey } from './cellData';
import { CARRIER_MHZ, collectSitesIn, estimateRsrp, GAP_KM, RSRP_BINS, rsrpBin, type DriveSite } from './driveData';

export type CoverageRadio = 'LTE' | 'NR';

/** 洛杉矶盆地（与 la-cells.json 的范围一致） */
export const COVERAGE_BBOX: [number, number, number, number] = [-118.7, 33.6, -117.7, 34.4];
/** 格子约 280 米见方 */
export const STEP_LON = 0.003;
export const STEP_LAT = 0.0025;
/** 只算每个站 5 公里内的格子：更远的信号低于 -120 dBm，不影响谁最强 */
const REACH_KM = 5;
/** 和最强信号相差 6 dB 以内的站算「重叠」（导频污染的常用门限） */
export const OVERLAP_DB = 6;
/** 重叠只数够得着的信号 */
const OVERLAP_FLOOR_DBM = -110;

const KM_PER_DEG_LAT = 110.574;
const kmPerDegLon = (lat: number) => 111.32 * Math.cos((lat * Math.PI) / 180);

export interface CoverageGrid {
  cols: number;
  rows: number;
  west: number;
  south: number;
  east: number;
  north: number;
  /** 行优先，第 0 行在北 */
  best: Float32Array;
  /** 主服务站下标（sites），没有为 -1 */
  server: Int32Array;
  overlap: Uint8Array;
  /** 1 = 数据缺口 */
  gap: Uint8Array;
}

export interface CoverageResult {
  operator: OperatorKey;
  radio: CoverageRadio;
  sites: DriveSite[];
  grid: CoverageGrid;
  /** 各档面积占比（不含缺口），下标同 RSRP_BINS */
  binShare: number[];
  gapShare: number;
  meanRsrp: number;
  /** 不含缺口的格子里，有 2 个以上站在 6 dB 内的比例 */
  overlapShare: number;
  /** 一格的面积（平方公里，按中纬度） */
  cellKm2: number;
}

/** 距离 → RSRP 查表（10 米一档），5 公里内够用 */
const lutFor = (mhz: number) => {
  const lut = new Float32Array(REACH_KM * 100 + 2);
  for (let k = 0; k < lut.length; k += 1) lut[k] = estimateRsrp(k / 100, mhz);
  return lut;
};

export const computeCoverage = (cells: CellDataset, operator: OperatorKey, radio: CoverageRadio): CoverageResult => {
  const [west, south, east, north] = COVERAGE_BBOX;
  const cols = Math.round((east - west) / STEP_LON);
  const rows = Math.round((north - south) / STEP_LAT);
  const n = cols * rows;
  // 盆地边上的站也算进来：外扩一个 REACH_KM
  const padLat = REACH_KM / KM_PER_DEG_LAT;
  const padLon = REACH_KM / kmPerDegLon(south);
  const sites = collectSitesIn(cells, operator, radio, [west - padLon, south - padLat, east + padLon, north + padLat]);
  const lut = lutFor(CARRIER_MHZ[radio]);
  const best = new Float32Array(n).fill(-Infinity);
  const server = new Int32Array(n).fill(-1);
  const nearest = new Float32Array(n).fill(Infinity);
  const overlap = new Uint8Array(n);
  const gap = new Uint8Array(n);

  /** 对一个站覆盖范围里的每一格调用 visit(格子下标, 距离公里) */
  const forEachCell = (site: DriveSite, visit: (index: number, km: number) => void) => {
    const kx = kmPerDegLon(site.lat);
    const c0 = Math.max(0, Math.floor((site.lon - REACH_KM / kx - west) / STEP_LON));
    const c1 = Math.min(cols - 1, Math.ceil((site.lon + REACH_KM / kx - west) / STEP_LON));
    const r0 = Math.max(0, Math.floor((north - (site.lat + REACH_KM / KM_PER_DEG_LAT)) / STEP_LAT));
    const r1 = Math.min(rows - 1, Math.ceil((north - (site.lat - REACH_KM / KM_PER_DEG_LAT)) / STEP_LAT));
    for (let r = r0; r <= r1; r += 1) {
      const lat = north - (r + 0.5) * STEP_LAT;
      const dy = (lat - site.lat) * KM_PER_DEG_LAT;
      for (let c = c0; c <= c1; c += 1) {
        const dx = (west + (c + 0.5) * STEP_LON - site.lon) * kx;
        const km = Math.sqrt(dx * dx + dy * dy);
        if (km <= REACH_KM) visit(r * cols + c, km);
      }
    }
  };

  sites.forEach((site, s) => {
    forEachCell(site, (i, km) => {
      const rsrp = lut[Math.round(km * 100)];
      if (km < nearest[i]) nearest[i] = km;
      if (rsrp > best[i]) {
        best[i] = rsrp;
        server[i] = s;
      }
    });
  });
  sites.forEach((site) => {
    forEachCell(site, (i, km) => {
      const rsrp = lut[Math.round(km * 100)];
      if (rsrp >= OVERLAP_FLOOR_DBM && rsrp >= best[i] - OVERLAP_DB && overlap[i] < 255) overlap[i] += 1;
    });
  });

  const binCount = RSRP_BINS.map(() => 0);
  let covered = 0;
  let sum = 0;
  let overlapped = 0;
  for (let i = 0; i < n; i += 1) {
    if (nearest[i] > GAP_KM) {
      gap[i] = 1;
      continue;
    }
    covered += 1;
    sum += best[i];
    binCount[rsrpBin(best[i])] += 1;
    if (overlap[i] >= 2) overlapped += 1;
  }
  return {
    operator,
    radio,
    sites,
    grid: { cols, rows, west, south, east, north, best, server, overlap, gap },
    binShare: binCount.map((c) => (covered ? c / covered : 0)),
    gapShare: 1 - covered / n,
    meanRsrp: covered ? sum / covered : NaN,
    overlapShare: covered ? overlapped / covered : 0,
    cellKm2: STEP_LAT * KM_PER_DEG_LAT * STEP_LON * kmPerDegLon((south + north) / 2),
  };
};

export const gridIndexAt = (grid: CoverageGrid, lon: number, lat: number) => {
  if (lon < grid.west || lon >= grid.east || lat <= grid.south || lat > grid.north) return -1;
  const c = Math.floor((lon - grid.west) / STEP_LON);
  const r = Math.floor((grid.north - lat) / STEP_LAT);
  return r * grid.cols + c;
};

export interface PointReading {
  lon: number;
  lat: number;
  gap: boolean;
  best: number;
  overlap: number;
  /** 最强的几个站：下标（sites）、距离、RSRP */
  servers: { site: number; km: number; rsrp: number }[];
}

/** 某一点的读数：直接按站重算，比格子更准，也拿得到前几名 */
export const readPoint = (result: CoverageResult, lon: number, lat: number, top = 3): PointReading | undefined => {
  const i = gridIndexAt(result.grid, lon, lat);
  if (i < 0) return undefined;
  const mhz = CARRIER_MHZ[result.radio];
  const kx = kmPerDegLon(lat);
  const ranked = result.sites
    .map((site, s) => {
      const km = Math.hypot((site.lon - lon) * kx, (site.lat - lat) * KM_PER_DEG_LAT);
      return { site: s, km, rsrp: km <= REACH_KM ? estimateRsrp(km, mhz) : -Infinity };
    })
    .filter((x) => Number.isFinite(x.rsrp))
    .sort((a, b) => b.rsrp - a.rsrp);
  const best = ranked[0]?.rsrp ?? -Infinity;
  return {
    lon,
    lat,
    gap: result.grid.gap[i] === 1,
    best,
    overlap: ranked.filter((x) => x.rsrp >= OVERLAP_FLOOR_DBM && x.rsrp >= best - OVERLAP_DB).length,
    servers: ranked.slice(0, top),
  };
};
