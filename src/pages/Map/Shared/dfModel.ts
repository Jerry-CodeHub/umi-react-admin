/**
 * AIS 位置核验：岸上三个测向站各自测出船上 AIS 电台（VHF 161.975 / 162.025 MHz）的来波方位，
 * 用最小二乘把几条方位线交成一个独立的定位点，再和船自己报的位置比——这是海事部门查 AIS 欺骗、
 * 定位关了 AIS 的船时常用的办法（多站测向交叉定位）。
 *
 * 船的位置是真实 AIS 报告（NOAA，公有领域）；测向站是假设的站址，放在真实的制高点和码头上；
 * 测量误差按 σ 度的高斯分布模拟，每条 AIS 报告每个站一个固定的随机数，所以同一时刻每次打开都一样。
 */
import { haversineKm, reportIndexAt, stateAt, type Vessel } from './aisData';

export interface DfStation {
  key: string;
  lon: number;
  lat: number;
  /** 天线离海面的高度（米） */
  heightM: number;
}

/** 西边的高山站看得远，码头和东边的海滩站补角度：三站大致围住港外锚地 */
export const DF_STATIONS: DfStation[] = [
  { key: 'sanPedroHill', lon: -118.3346, lat: 33.7462, heightM: 450 },
  { key: 'queenMary', lon: -118.1897, lat: 33.7529, heightM: 35 },
  { key: 'sealBeach', lon: -118.1083, lat: 33.7365, heightM: 20 },
];

/** 船上 AIS 天线高度（米），小船更低，这里取中等商船的典型值 */
export const VESSEL_ANTENNA_M = 10;

/** 无线电视距（4/3 地球半径）：4.12 ×（√h1 + √h2）公里 */
export const horizonKm = (stationM: number, vesselM = VESSEL_ANTENNA_M) =>
  4.12 * (Math.sqrt(stationM) + Math.sqrt(vesselM));

/** 方位：自正北顺时针（度，0–360） */
export const bearingDeg = (lon1: number, lat1: number, lon2: number, lat2: number) => {
  const rad = Math.PI / 180;
  const y = Math.sin((lon2 - lon1) * rad) * Math.cos(lat2 * rad);
  const x =
    Math.cos(lat1 * rad) * Math.sin(lat2 * rad) -
    Math.sin(lat1 * rad) * Math.cos(lat2 * rad) * Math.cos((lon2 - lon1) * rad);
  return (((Math.atan2(y, x) / rad) % 360) + 360) % 360;
};

/** 两个方位的差（-180, 180] */
export const angleDiff = (a: number, b: number) => {
  const d = ((((a - b) % 360) + 540) % 360) - 180;
  return d === -180 ? 180 : d;
};

/** 字符串 + 整数 → [0,1) 的确定性随机数（FNV-1a 再搅一次） */
const hash01 = (text: string) => {
  let h = 2166136261;
  for (let i = 0; i < text.length; i += 1) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  h ^= h >>> 15;
  h = Math.imul(h, 2246822507);
  h ^= h >>> 13;
  return ((h >>> 0) + 0.5) / 4294967296;
};

/** 标准正态（Box–Muller），种子决定结果 */
const gauss = (seed: string) => {
  const u = hash01(`${seed}:u`);
  const v = hash01(`${seed}:v`);
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
};

/**
 * 每条报告每个站的测量噪声（标准正态）按船缓存：噪声只取决于 MMSI、报告下标和站，和 σ、时刻无关。
 * 测向页每 250ms 给全港 300 艘船各测三站，原来每次都要拼种子字符串、哈希两遍
 */
const noiseCache = new WeakMap<Vessel, Map<string, Float64Array>>();
const noiseAt = (vessel: Vessel, report: number, stationKey: string) => {
  let byStation = noiseCache.get(vessel);
  if (!byStation) {
    byStation = new Map();
    noiseCache.set(vessel, byStation);
  }
  let values = byStation.get(stationKey);
  if (!values) {
    values = new Float64Array(vessel.t.length).fill(Number.NaN);
    byStation.set(stationKey, values);
  }
  let g = values[report];
  if (Number.isNaN(g)) {
    g = gauss(`${vessel.mmsi}:${report}:${stationKey}`);
    values[report] = g;
  }
  return g;
};

export interface DfBearing {
  station: number;
  /** 测得的方位（含误差） */
  measured: number;
  /** 按 AIS 自报位置算的方位 */
  reported: number;
  rangeKm: number;
}

export interface DfFix {
  lon: number;
  lat: number;
  /** 95% 误差椭圆半轴（米）与长轴方位（自正北顺时针，度） */
  semiMajorM: number;
  semiMinorM: number;
  orientationDeg: number;
  /** 交会点到 AIS 自报位置的距离（米） */
  offsetM: number;
  /** 自报位置落在 95% 椭圆外：位置对不上 */
  mismatch: boolean;
  /** 两条方位线最大夹角（度）：太小就交不准 */
  spreadDeg: number;
}

export interface DfReading {
  /** AIS 自报位置 */
  lon: number;
  lat: number;
  bearings: DfBearing[];
  fix?: DfFix;
}

/** 95% 二维置信椭圆：卡方（2 自由度）5.991 开方 */
const CHI2_95 = Math.sqrt(5.991);
const KM_PER_DEG_LAT = 110.574;
const kmPerDegLon = (lat: number) => 111.32 * Math.cos((lat * Math.PI) / 180);
/** 方位线夹角小于这个就不给交会结果（几何太差，椭圆拉成一条线） */
export const MIN_SPREAD_DEG = 12;

/**
 * 加权最小二乘交会：每条方位线的法向残差按「σ × 距离」加权（离得越远，同样的角度误差横向偏得越多），
 * 距离先按 AIS 位置估一次，交出点后再按交会点重算一次。协方差 = 法方程矩阵的逆。
 */
export const solveFix = (
  bearings: DfBearing[],
  stations: DfStation[],
  sigmaDeg: number,
  reportedLon: number,
  reportedLat: number,
): DfFix | undefined => {
  if (bearings.length < 2) return undefined;
  let spread = 0;
  bearings.forEach((a, i) =>
    bearings.slice(i + 1).forEach((b) => {
      const d = Math.abs(angleDiff(a.measured, b.measured));
      spread = Math.max(spread, Math.min(d, 180 - d));
    }),
  );
  if (spread < MIN_SPREAD_DEG) return undefined;

  // 本地平面（公里），原点取 AIS 自报位置
  const lat0 = reportedLat;
  const kx = kmPerDegLon(lat0);
  const toXY = (lon: number, lat: number): [number, number] => [
    (lon - reportedLon) * kx,
    (lat - lat0) * KM_PER_DEG_LAT,
  ];
  const sigma = (sigmaDeg * Math.PI) / 180;
  const sites = bearings.map((b) => toXY(stations[b.station].lon, stations[b.station].lat));
  // 一轮法方程：按当前距离加权，返回 A（对称 2×2）和交会点
  const normalEq = (ranges: number[]) => {
    let s11 = 0;
    let s12 = 0;
    let s22 = 0;
    let b1 = 0;
    let b2 = 0;
    bearings.forEach((b, k) => {
      const [px, py] = sites[k];
      const t = (b.measured * Math.PI) / 180;
      // 方位线方向 (sin t, cos t)，法向 (cos t, -sin t)
      const nx = Math.cos(t);
      const ny = -Math.sin(t);
      const w = 1 / (sigma * Math.max(0.3, ranges[k])) ** 2;
      const c = nx * px + ny * py;
      s11 += w * nx * nx;
      s12 += w * nx * ny;
      s22 += w * ny * ny;
      b1 += w * nx * c;
      b2 += w * ny * c;
    });
    const d = s11 * s22 - s12 * s12;
    if (d <= 0) return undefined;
    return {
      a11: s11,
      a12: s12,
      a22: s22,
      x: (s22 * b1 - s12 * b2) / d,
      y: (s11 * b2 - s12 * b1) / d,
    };
  };
  const first = normalEq(bearings.map((b) => b.rangeKm));
  if (!first) return undefined;
  const second = normalEq(sites.map(([px, py]) => Math.hypot(first.x - px, first.y - py)));
  if (!second) return undefined;
  const { a11, a12, a22, x, y } = second;
  const det = a11 * a22 - a12 * a12;
  // 协方差 = A⁻¹
  const c11 = a22 / det;
  const c12 = -a12 / det;
  const c22 = a11 / det;
  const tr = c11 + c22;
  const disc = Math.sqrt(Math.max(0, ((c11 - c22) / 2) ** 2 + c12 * c12));
  const l1 = tr / 2 + disc;
  const l2 = Math.max(1e-12, tr / 2 - disc);
  // 长轴方向（x 东、y 北）→ 自正北顺时针
  const flat = Math.abs(c12) < 1e-15;
  const vx = flat ? Number(c11 >= c22) : c12;
  const vy = flat ? Number(c11 < c22) : l1 - c11;
  const orientation = ((((Math.atan2(vx, vy) * 180) / Math.PI) % 180) + 180) % 180;
  // 自报位置（原点）相对交会点的马氏距离
  // 协方差的逆就是 A 本身
  const mahal2 = a11 * x * x + 2 * a12 * x * y + a22 * y * y;
  return {
    lon: reportedLon + x / kx,
    lat: lat0 + y / KM_PER_DEG_LAT,
    semiMajorM: CHI2_95 * Math.sqrt(l1) * 1000,
    semiMinorM: CHI2_95 * Math.sqrt(l2) * 1000,
    orientationDeg: orientation,
    offsetM: Math.hypot(x, y) * 1000,
    mismatch: mahal2 > 5.991,
    spreadDeg: spread,
  };
};

/**
 * 某艘船在 sec 时刻的测向结果。
 * offset 用于「演练」：把船的自报位置挪开 offset（东、北，公里），模拟 AIS 欺骗，测向仍按真实位置测。
 */
export const readDf = (
  vessel: Vessel,
  sec: number,
  sigmaDeg: number,
  stations: DfStation[] = DF_STATIONS,
  offset?: [number, number],
): DfReading | undefined => {
  const s = stateAt(vessel, sec);
  if (!s) return undefined;
  const report = reportIndexAt(vessel, sec);
  const reportedLon = offset ? s.lon + offset[0] / kmPerDegLon(s.lat) : s.lon;
  const reportedLat = offset ? s.lat + offset[1] / KM_PER_DEG_LAT : s.lat;
  const bearings: DfBearing[] = [];
  stations.forEach((st, k) => {
    const rangeKm = haversineKm(st.lon, st.lat, s.lon, s.lat);
    if (rangeKm > horizonKm(st.heightM) || rangeKm < 0.3) return;
    const truth = bearingDeg(st.lon, st.lat, s.lon, s.lat);
    const noise = noiseAt(vessel, report, st.key) * sigmaDeg;
    bearings.push({
      station: k,
      measured: (truth + noise + 360) % 360,
      reported: bearingDeg(st.lon, st.lat, reportedLon, reportedLat),
      rangeKm,
    });
  });
  return {
    lon: reportedLon,
    lat: reportedLat,
    bearings,
    fix: solveFix(bearings, stations, sigmaDeg, reportedLon, reportedLat),
  };
};
