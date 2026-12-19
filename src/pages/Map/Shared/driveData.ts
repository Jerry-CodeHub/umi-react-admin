/**
 * 路测回放的数据与模型。
 *
 * 路线是真实道路：OSRM 按 OpenStreetMap 算出的洛杉矶港 → I-110 → 市中心驾车路线（public/data/map/la-drive.json，ODbL），
 * 车程按 OSRM 依道路等级和限速估算。小区是真实的 OpenCelliD 洛杉矶小区（la-cells.json）。
 *
 * 信号是模型算出来的，不是实测：车每走 1 秒取一个点，对附近同运营商、同制式的每个站址
 * 按 COST-231 Hata（中等城市与郊区修正、基站 30 m、车顶 1.5 m）加 3GPP 天线垂直方向图算参考信号强度（RSRP），
 * 再叠加沿路相关的阴影衰落（6 dB、50 m），然后按 A3 事件的思路（邻区比服务小区强 3 dB 且持续 2 秒）判定切换。
 * OpenCelliD 的位置本身是众包估算，所以界面上把结果标成「模型估算」。
 */
import { haversineKm } from './aisData';
import { operatorOf, radioOf, type CellDataset, type OperatorKey, type Radio } from './cellData';

export interface DriveMeta {
  title: string;
  source: string;
  license: string;
  attribution: string;
  sourceUrl?: string;
  sourceSha256?: string;
  distanceM: number;
  durationS: number;
}

export interface DriveRoad {
  /** 从折线第几个点开始 */
  from: number;
  name: string | null;
  ref: string | null;
}

interface RawDrive {
  meta: DriveMeta;
  lon: number[];
  lat: number[];
  t: number[];
  roads: DriveRoad[];
}

export interface DriveRoute {
  meta: DriveMeta;
  lon: Float64Array;
  lat: Float64Array;
  /** 到达各点的累计车程（秒） */
  t: Float64Array;
  /** 到各点的累计里程（公里） */
  km: Float64Array;
  roads: DriveRoad[];
  durationSec: number;
  distanceKm: number;
}

const undelta = (values: number[], scale: number) => {
  const out = new Float64Array(values.length);
  let acc = 0;
  for (let i = 0; i < values.length; i += 1) {
    acc += values[i];
    out[i] = acc / scale;
  }
  return out;
};

export const decodeDrive = (raw: RawDrive): DriveRoute => {
  const lon = undelta(raw.lon, 1e5);
  const lat = undelta(raw.lat, 1e5);
  const t = undelta(raw.t, 10);
  const km = new Float64Array(lon.length);
  for (let i = 1; i < lon.length; i += 1) km[i] = km[i - 1] + haversineKm(lon[i - 1], lat[i - 1], lon[i], lat[i]);
  return {
    meta: raw.meta,
    lon,
    lat,
    t,
    km,
    roads: raw.roads,
    durationSec: t[t.length - 1],
    distanceKm: km[km.length - 1],
  };
};

let pending: Promise<DriveRoute> | undefined;

export const loadDrive = () => {
  pending ??= fetch(`${PUBLIC_PATH}data/map/la-drive.json`)
    .then((res) => {
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return res.json() as Promise<RawDrive>;
    })
    .then(decodeDrive)
    .catch((error: unknown) => {
      pending = undefined;
      throw error;
    });
  return pending;
};

/** sec 秒时车在折线哪一段：返回段起点下标和段内比例 */
export const segmentAt = (route: DriveRoute, sec: number): { i: number; f: number } => {
  const { t } = route;
  if (sec <= 0) return { i: 0, f: 0 };
  if (sec >= route.durationSec) return { i: t.length - 2, f: 1 };
  let lo = 0;
  let hi = t.length - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (t[mid] <= sec) lo = mid;
    else hi = mid;
  }
  const span = t[lo + 1] - t[lo];
  return { i: lo, f: span > 0 ? (sec - t[lo]) / span : 0 };
};

/** 两点间的方位角（度，正北顺时针） */
export const bearing = (lon1: number, lat1: number, lon2: number, lat2: number) => {
  const rad = Math.PI / 180;
  const y = Math.sin((lon2 - lon1) * rad) * Math.cos(lat2 * rad);
  const x =
    Math.cos(lat1 * rad) * Math.sin(lat2 * rad) -
    Math.sin(lat1 * rad) * Math.cos(lat2 * rad) * Math.cos((lon2 - lon1) * rad);
  return ((Math.atan2(y, x) * 180) / Math.PI + 360) % 360;
};

export interface DrivePosition {
  lon: number;
  lat: number;
  km: number;
  /** km/h */
  speed: number;
  heading: number;
  /** 当前所在道路在 roads 里的下标 */
  road: number;
}

export const positionAt = (route: DriveRoute, sec: number): DrivePosition => {
  const { i, f } = segmentAt(route, sec);
  const { lon, lat, km, t } = route;
  const dt = t[i + 1] - t[i];
  let road = 0;
  while (road + 1 < route.roads.length && route.roads[road + 1].from <= i) road += 1;
  return {
    lon: lon[i] + (lon[i + 1] - lon[i]) * f,
    lat: lat[i] + (lat[i + 1] - lat[i]) * f,
    km: km[i] + (km[i + 1] - km[i]) * f,
    speed: dt > 0 ? ((km[i + 1] - km[i]) / dt) * 3600 : 0,
    heading: bearing(lon[i], lat[i], lon[i + 1], lat[i + 1]),
    road,
  };
};

/* ------------------------------ 传播模型 ------------------------------ */

/** 各制式按的载频（MHz）：LTE 取 PCS/AWS 的 1.9 GHz，NR 取 T-Mobile n41 的 2.5 GHz（超出 Hata 原定的 2 GHz，属外推） */
export const CARRIER_MHZ: Record<'LTE' | 'NR', number> = { LTE: 1900, NR: 2500 };
const BASE_HEIGHT_M = 30;
const MOBILE_HEIGHT_M = 1.5;
/**
 * 参考信号每个资源粒子的等效全向发射功率（dBm）：20 MHz 载波 46 dBm 总功率摊到 1200 个子载波约 15 dBm，
 * 加天线增益 17 dBi；射频单元装在天线旁，跳线损耗按 0 计。路测用车顶外置天线，不计车体损耗。
 */
export const EFFECTIVE_RS_DBM = 32;
/** 太近时 Hata 公式发散，按 50 米封底 */
const MIN_DISTANCE_KM = 0.05;

/** COST-231 Hata 路径损耗（dB）：中等城市与郊区修正（Cm = 0），高速路两侧开阔，不按大城市密集街区算 */
export const hataLossDb = (distanceKm: number, mhz: number) => {
  const d = Math.max(distanceKm, MIN_DISTANCE_KM);
  const hb = BASE_HEIGHT_M;
  const lf = Math.log10(mhz);
  const aHm = (1.1 * lf - 0.7) * MOBILE_HEIGHT_M - (1.56 * lf - 0.8);
  return 46.3 + 33.9 * lf - 13.82 * Math.log10(hb) - aHm + (44.9 - 6.55 * Math.log10(hb)) * Math.log10(d);
};

/** 天线下倾角与垂直半功率波束宽度（度），3GPP TR 36.814 的宏站取值 */
const DOWNTILT_DEG = 6;
const VERTICAL_BEAM_DEG = 10;
const VERTICAL_MAX_DB = 20;

/**
 * 天线垂直方向图衰减（dB，3GPP TR 36.814）：主瓣朝下倾 6° 打向几百米外，站正下方反而落在旁瓣里。
 * 没有这一项，车从塔下开过时 Hata 会算出一个几十 dB 的尖峰，真实路测里看不到这种尖峰。
 */
export const verticalLossDb = (distanceKm: number) => {
  const elevation = (Math.atan2(BASE_HEIGHT_M - MOBILE_HEIGHT_M, distanceKm * 1000) * 180) / Math.PI;
  return Math.min(12 * ((elevation - DOWNTILT_DEG) / VERTICAL_BEAM_DEG) ** 2, VERTICAL_MAX_DB);
};

/** 中值 RSRP（dBm）：等效发射功率 − Hata 路径损耗 − 垂直方向图衰减，不含阴影衰落 */
export const estimateRsrp = (distanceKm: number, mhz: number) =>
  EFFECTIVE_RS_DBM - hataLossDb(distanceKm, mhz) - verticalLossDb(distanceKm);

/** 阴影衰落：对数正态，标准差 6 dB、相关距离 50 米（3GPP 城区宏站 NLOS 取值，Gudmundson 指数相关） */
export const SHADOW_SIGMA_DB = 6;
export const SHADOW_DECORR_M = 50;

/** 确定性伪随机（mulberry32）：同一个站每次算出同一条阴影衰落曲线，页面刷新数字不变 */
const mulberry32 = (seed: number) => {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
};

/** 标准正态（Box–Muller） */
const gaussian = (rand: () => number) => {
  const u = Math.max(rand(), 1e-12);
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * rand());
};

/** 无服务：附近 6 公里内没有这家这种制式的站 */
export const NO_SERVICE_DBM = -140;

/** 路测常用的五档：好、较好、一般、差、很差 */
export const RSRP_BINS = [
  { min: -80, color: '#1a9641' },
  { min: -90, color: '#a6d96a' },
  { min: -100, color: '#fee08b' },
  { min: -110, color: '#fdae61' },
  { min: -Infinity, color: '#d7191c' },
] as const;

export const rsrpBin = (rsrp: number) => RSRP_BINS.findIndex((b) => rsrp >= b.min);

/**
 * 滑动平均（前后各 half 秒，跳过数据缺口）：每秒的 RSRP 叠了 6 dB 阴影衰落，逐秒上色时路线像撒了一地彩纸、
 * 剖面图是一团锯齿。路测软件看趋势也是看平滑后的曲线，逐秒原值只做底纹。
 */
export const smoothSeries = (values: Float32Array, gap: Uint8Array, half = 4) => {
  const out = new Float32Array(values.length);
  for (let k = 0; k < values.length; k += 1) {
    let sum = 0;
    let count = 0;
    for (let j = Math.max(0, k - half); j <= Math.min(values.length - 1, k + half); j += 1) {
      if (gap[j]) continue;
      sum += values[j];
      count += 1;
    }
    out[k] = count ? sum / count : values[k];
  }
  return out;
};

/* ------------------------------ 路测分析 ------------------------------ */

export const HANDOVER_OFFSET_DB = 3;
export const HANDOVER_TTT_SEC = 2;
const SEARCH_KM = 6;
/**
 * 最近的已知基站超过这个距离，就当作数据缺口：OpenCelliD 是众包的，有的路段某家运营商几乎没人测过，
 * 这时算出来的「弱覆盖」只说明数据少，不说明网络差，界面上单独标灰，不计入覆盖分档。
 */
export const GAP_KM = 2;
const GRID_DEG = 0.02;

export interface DriveSite {
  lon: number;
  lat: number;
  /** 基站号（eNB / gNB） */
  node: number;
  /** 这个基站里样本最多的小区，代表这个站 */
  cell: number;
  /** 这个基站在数据里的小区（扇区、载波）数 */
  cells: number;
}

export interface Handover {
  /** 第几秒（样本下标） */
  sec: number;
  km: number;
  from: number;
  to: number;
  /** 切换时新旧站的信号差（dB） */
  gainDb: number;
}

export interface DriveAnalysis {
  operator: OperatorKey;
  radio: 'LTE' | 'NR';
  sites: DriveSite[];
  /** 每秒一个样本 */
  lon: Float64Array;
  lat: Float64Array;
  km: Float64Array;
  /** 服务站下标（sites），无服务为 -1 */
  serving: Int32Array;
  rsrp: Float32Array;
  /** 最强的其他站 */
  neighbour: Float32Array;
  /** 到服务站的距离（公里） */
  distance: Float32Array;
  /** 1 = 这一秒附近 GAP_KM 内没有已知基站（数据缺口） */
  gap: Uint8Array;
  /** 数据缺口的里程（公里） */
  gapKm: number;
  handovers: Handover[];
  /** 各档 RSRP 的里程（公里），下标同 RSRP_BINS；不含数据缺口 */
  binKm: number[];
  /** 用到的站（当过服务站的）在 sites 里的下标 */
  usedSites: number[];
}

/** 基站号：LTE 的 ECI 高 20 位是 eNB；NR 按 24 位 gNB（T-Mobile 的配置，NCI 低 12 位是小区） */
export const nodeOf = (cells: CellDataset, i: number) => {
  const id = cells.cell[i];
  return radioOf(cells, i) === 'NR' ? Math.floor(id / 4096) : Math.floor(id / 256);
};

/**
 * 收集一个经纬度范围内这家这种制式的基站。
 * OpenCelliD 给的是每个小区各自的估算位置（多半落在测量者走过的路上），同一个基站的几个扇区会散在几处；
 * 这里像 CellMapper 那样按「运营商 + 基站号」把扇区并成一个站，位置取各扇区按样本数加权的平均。
 */
export const collectSitesIn = (
  cells: CellDataset,
  operator: OperatorKey,
  radio: Radio,
  [w, s, e, n]: [number, number, number, number],
) => {
  const groups = new Map<
    string,
    { lon: number; lat: number; weight: number; node: number; cell: number; cells: number }
  >();
  for (let i = 0; i < cells.count; i += 1) {
    const lon = cells.lon[i];
    const lat = cells.lat[i];
    if (lon < w || lon > e || lat < s || lat > n) continue;
    if (operatorOf(cells, i) !== operator || radioOf(cells, i) !== radio) continue;
    const node = nodeOf(cells, i);
    const key = `${cells.plmn[i]}:${node}`;
    const weight = Math.max(1, cells.samples[i]);
    const g = groups.get(key);
    if (!g) groups.set(key, { lon: lon * weight, lat: lat * weight, weight, node, cell: i, cells: 1 });
    else {
      g.lon += lon * weight;
      g.lat += lat * weight;
      g.weight += weight;
      g.cells += 1;
      if (cells.samples[i] > cells.samples[g.cell]) g.cell = i;
    }
  }
  // 按位置排序，结果与解码顺序无关
  return [...groups.values()]
    .map((g): DriveSite => ({
      lon: g.lon / g.weight,
      lat: g.lat / g.weight,
      node: g.node,
      cell: g.cell,
      cells: g.cells,
    }))
    .sort((a, b) => a.lat - b.lat || a.lon - b.lon);
};

/** 路线附近（外扩约 8 公里）的基站 */
export const collectSites = (route: DriveRoute, cells: CellDataset, operator: OperatorKey, radio: Radio) => {
  let w = Infinity;
  let e = -Infinity;
  let s = Infinity;
  let n = -Infinity;
  for (let i = 0; i < route.lon.length; i += 1) {
    w = Math.min(w, route.lon[i]);
    e = Math.max(e, route.lon[i]);
    s = Math.min(s, route.lat[i]);
    n = Math.max(n, route.lat[i]);
  }
  const pad = 0.08;
  return collectSitesIn(cells, operator, radio, [w - pad, s - pad, e + pad, n + pad]);
};

export const analyzeDrive = (
  route: DriveRoute,
  cells: CellDataset,
  operator: OperatorKey,
  radio: 'LTE' | 'NR',
): DriveAnalysis => {
  const sites = collectSites(route, cells, operator, radio);
  const mhz = CARRIER_MHZ[radio];
  const grid = new Map<string, number[]>();
  const keyOf = (lon: number, lat: number) => `${Math.floor(lon / GRID_DEG)},${Math.floor(lat / GRID_DEG)}`;
  sites.forEach((site, i) => {
    const key = keyOf(site.lon, site.lat);
    const list = grid.get(key);
    if (list) list.push(i);
    else grid.set(key, [i]);
  });

  const count = Math.floor(route.durationSec) + 1;
  const lon = new Float64Array(count);
  const lat = new Float64Array(count);
  const km = new Float64Array(count);
  const serving = new Int32Array(count).fill(-1);
  const rsrp = new Float32Array(count);
  const neighbour = new Float32Array(count);
  const distance = new Float32Array(count);
  const gap = new Uint8Array(count);
  let gapKm = 0;
  const handovers: Handover[] = [];
  const binKm = RSRP_BINS.map(() => 0);
  const used = new Set<number>();
  const reach = Math.ceil(SEARCH_KM / 111 / GRID_DEG);

  // 每个站一条沿路相关的阴影衰落：s_k = ρ·s_(k−1) + √(1−ρ²)·σ·n，ρ 由两次采样间走过的距离决定
  const shadow = new Map<number, { value: number; rand: () => number; km: number }>();
  const shadowAt = (si: number, atKm: number) => {
    let state = shadow.get(si);
    if (!state) {
      const rand = mulberry32((sites[si].node * 2654435761) ^ (radio === 'NR' ? 0x9e3779b9 : 0x85ebca6b));
      state = { value: gaussian(rand) * SHADOW_SIGMA_DB, rand, km: atKm };
      shadow.set(si, state);
    } else if (atKm !== state.km) {
      const rho = Math.exp(-(Math.abs(atKm - state.km) * 1000) / SHADOW_DECORR_M);
      state.value = rho * state.value + Math.sqrt(1 - rho * rho) * SHADOW_SIGMA_DB * gaussian(state.rand);
      state.km = atKm;
    }
    return state.value;
  };

  let current = -1;
  let candidate = -1;
  let candidateSince = 0;
  for (let k = 0; k < count; k += 1) {
    const p = positionAt(route, k);
    lon[k] = p.lon;
    lat[k] = p.lat;
    km[k] = p.km;
    const gx = Math.floor(p.lon / GRID_DEG);
    const gy = Math.floor(p.lat / GRID_DEG);
    // 附近每个站的 RSRP，同时记下最强的站
    const levels = new Map<number, number>();
    let best = -1;
    let bestLevel = NO_SERVICE_DBM;
    let nearest = Infinity;
    for (let dx = -reach; dx <= reach; dx += 1) {
      for (let dy = -reach; dy <= reach; dy += 1) {
        for (const si of grid.get(`${gx + dx},${gy + dy}`) ?? []) {
          const d = haversineKm(p.lon, p.lat, sites[si].lon, sites[si].lat);
          if (d > SEARCH_KM) continue;
          nearest = Math.min(nearest, d);
          const level = estimateRsrp(d, mhz) + shadowAt(si, p.km);
          levels.set(si, level);
          if (level > bestLevel) {
            bestLevel = level;
            best = si;
          }
        }
      }
    }
    // 服务站失去覆盖（出了搜索半径）时直接换到最强的站
    if (current < 0 || !levels.has(current)) {
      current = best;
      candidate = -1;
    } else if (best !== current && bestLevel > (levels.get(current) ?? NO_SERVICE_DBM) + HANDOVER_OFFSET_DB) {
      if (candidate !== best) {
        candidate = best;
        candidateSince = k;
      } else if (k - candidateSince >= HANDOVER_TTT_SEC) {
        handovers.push({
          sec: k,
          km: p.km,
          from: current,
          to: best,
          gainDb: bestLevel - (levels.get(current) ?? NO_SERVICE_DBM),
        });
        current = best;
        candidate = -1;
      }
    } else candidate = -1;

    serving[k] = current;
    const level = current >= 0 ? (levels.get(current) ?? NO_SERVICE_DBM) : NO_SERVICE_DBM;
    rsrp[k] = level;
    let other = NO_SERVICE_DBM;
    for (const [si, v] of levels) if (si !== current && v > other) other = v;
    neighbour[k] = other;
    distance[k] = current >= 0 ? haversineKm(p.lon, p.lat, sites[current].lon, sites[current].lat) : Number.NaN;
    if (current >= 0) used.add(current);
    gap[k] = nearest > GAP_KM ? 1 : 0;
    if (k > 0) {
      const step = km[k] - km[k - 1];
      if (gap[k]) gapKm += step;
      else binKm[rsrpBin(level)] += step;
    }
  }

  return {
    operator,
    radio,
    sites,
    lon,
    lat,
    km,
    serving,
    rsrp,
    neighbour,
    distance,
    gap,
    gapKm,
    handovers,
    binKm,
    usedSites: [...used].sort((a, b) => a - b),
  };
};

/** 弱覆盖（RSRP 低于 -100 dBm，数据缺口不算）连续最长的一段：起止样本下标与里程 */
export const longestWeakStretch = (a: DriveAnalysis, threshold = -100) => {
  let best = { start: -1, end: -1, km: 0 };
  let start = -1;
  for (let k = 0; k <= a.rsrp.length; k += 1) {
    const weak = k < a.rsrp.length && !a.gap[k] && a.rsrp[k] < threshold;
    if (weak && start < 0) start = k;
    if (!weak && start >= 0) {
      const km = a.km[k - 1] - a.km[start];
      if (km > best.km) best = { start, end: k - 1, km };
      start = -1;
    }
  }
  return best;
};

export const meanServingKm = (a: DriveAnalysis) => {
  let sum = 0;
  let n = 0;
  a.distance.forEach((d) => {
    if (!Number.isNaN(d)) {
      sum += d;
      n += 1;
    }
  });
  return n ? sum / n : Number.NaN;
};

/** 车程秒数写成 分:秒 */
export const fmtDriveTime = (sec: number) => {
  const s = Math.max(0, Math.round(sec));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
};

export const roadLabel = (road: DriveRoad) => road.ref ?? road.name;
