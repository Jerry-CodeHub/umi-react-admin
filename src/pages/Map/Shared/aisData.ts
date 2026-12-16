/**
 * 洛杉矶港 / 长滩港 AIS 航迹（public/data/map/lalb-ais.json，NOAA Nationwide AIS 2024，公有领域）。
 * 文件里 t / lon / lat 是差分编码的整数，这里还原成类型化数组；航行状态、事件都从真实报告推出来，不做模拟。
 */

export type VesselCategory =
  'cargo' | 'tanker' | 'passenger' | 'tug' | 'pleasure' | 'fishing' | 'service' | 'highspeed' | 'other' | 'unknown';

export const CATEGORIES: VesselCategory[] = [
  'cargo',
  'tanker',
  'passenger',
  'tug',
  'service',
  'fishing',
  'highspeed',
  'pleasure',
  'other',
  'unknown',
];

/** 船型配色沿用船舶跟踪类产品的通行约定：货船绿、油轮红、客船蓝、拖轮青、游艇紫、渔船橙、高速船黄 */
export const CATEGORY_COLOR: Record<VesselCategory, string> = {
  cargo: '#3aa655',
  tanker: '#e0443e',
  passenger: '#3b7bea',
  tug: '#17a2b8',
  service: '#8d6e4a',
  fishing: '#f08a24',
  highspeed: '#e8c21a',
  pleasure: '#c056d8',
  other: '#8c8c8c',
  unknown: '#b5b5b5',
};

interface RawVessel {
  mmsi: string;
  name: string | null;
  callsign: string | null;
  imo: string | null;
  type: number | null;
  category: VesselCategory;
  length: number | null;
  width: number | null;
  draft: number | null;
  class: string | null;
  t: number[];
  lon: number[];
  lat: number[];
  sog: (number | null)[];
  cog: (number | null)[];
  heading: (number | null)[];
}

export interface AisMeta {
  source: string;
  license: string;
  attribution: string;
  sourceUrl: string;
  window: [string, string];
  bbox: [number, number, number, number];
  vesselCount: number;
  pointCount: number;
}

export interface Vessel {
  mmsi: string;
  name: string | null;
  callsign: string | null;
  imo: string | null;
  type: number | null;
  category: VesselCategory;
  length: number | null;
  width: number | null;
  draft: number | null;
  aisClass: string | null;
  /** 相对窗口起点的秒数 */
  t: Float64Array;
  lon: Float64Array;
  lat: Float64Array;
  /** 节；NaN = 未报 */
  sog: Float32Array;
  /** 度；NaN = 未报 */
  cog: Float32Array;
  /** 度；NaN = 未报 */
  heading: Float32Array;
  /** 窗口内航行距离（公里，按相邻报告大圆距离累加） */
  distanceKm: number;
  maxSog: number;
  /** 整个窗口里最高航速不到 1 节：系泊或锚泊 */
  stationary: boolean;
}

export interface AisDataset {
  meta: AisMeta;
  /** 窗口起点（Unix 毫秒） */
  startMs: number;
  durationSec: number;
  vessels: Vessel[];
}

const R_KM = 6371.0088;
export const haversineKm = (lon1: number, lat1: number, lon2: number, lat2: number) => {
  const rad = Math.PI / 180;
  const dLat = (lat2 - lat1) * rad;
  const dLon = (lon2 - lon1) * rad;
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(lat1 * rad) * Math.cos(lat2 * rad) * Math.sin(dLon / 2) ** 2;
  return 2 * R_KM * Math.asin(Math.min(1, Math.sqrt(a)));
};

const undelta = (values: number[], scale = 1) => {
  const out = new Float64Array(values.length);
  let acc = 0;
  for (let i = 0; i < values.length; i += 1) {
    acc += values[i];
    out[i] = acc / scale;
  }
  return out;
};

const tenths = (values: (number | null)[]) => Float32Array.from(values, (v) => (v === null ? Number.NaN : v / 10));

/** 相邻两个报告间隔超过这么久，就不在中间插值、也不算在场、不计里程（设备关机或驶出范围又回来） */
export const MAX_GAP_SEC = 600;

export const decodeAis = (raw: { meta: AisMeta; vessels: RawVessel[] }): AisDataset => {
  const startMs = Date.parse(raw.meta.window[0]);
  const durationSec = (Date.parse(raw.meta.window[1]) - startMs) / 1000;
  const vessels = raw.vessels.map((v): Vessel => {
    const lon = undelta(v.lon, 1e5);
    const lat = undelta(v.lat, 1e5);
    const sog = tenths(v.sog);
    const t = undelta(v.t);
    let distanceKm = 0;
    for (let i = 1; i < lon.length; i += 1) {
      if (t[i] - t[i - 1] <= MAX_GAP_SEC) distanceKm += haversineKm(lon[i - 1], lat[i - 1], lon[i], lat[i]);
    }
    const maxSog = sog.reduce((m, s) => (Number.isNaN(s) ? m : Math.max(m, s)), 0);
    return {
      mmsi: v.mmsi,
      name: v.name,
      callsign: v.callsign,
      imo: v.imo,
      type: v.type,
      category: v.category,
      length: v.length,
      width: v.width,
      draft: v.draft,
      aisClass: v.class,
      t,
      lon,
      lat,
      sog,
      cog: tenths(v.cog),
      heading: Float32Array.from(v.heading, (h) => (h === null ? Number.NaN : h)),
      distanceKm,
      maxSog,
      stationary: maxSog < 1,
    };
  });
  return { meta: raw.meta, startMs, durationSec, vessels };
};

let pending: Promise<AisDataset> | undefined;

export const loadAis = () => {
  pending ??= fetch(`${PUBLIC_PATH}data/map/lalb-ais.json`)
    .then((res) => {
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return res.json();
    })
    .then(decodeAis)
    .catch((error: unknown) => {
      pending = undefined;
      throw error;
    });
  return pending;
};

/** 不晚于 sec 的最后一个报告下标；早于第一个报告时为 -1 */
export const reportIndexAt = (v: Vessel, sec: number) => {
  let lo = 0;
  let hi = v.t.length - 1;
  if (sec < v.t[0]) return -1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (v.t[mid] <= sec) lo = mid;
    else hi = mid - 1;
  }
  return lo;
};

/**
 * 与 reportIndexAt 结果相同，但先从上次的下标往后找几步：顺序回放时每帧只挪 0–1 个报告，
 * 300 艘船每帧省掉 600 次二分；跳得远（拖时间轴、循环回到开头）再二分
 */
export const reportIndexFrom = (v: Vessel, sec: number, hint: number) => {
  const { t } = v;
  if (hint >= 0 && hint < t.length && t[hint] <= sec) {
    let i = hint;
    for (let step = 0; step < 4; step += 1) {
      if (i + 1 >= t.length || t[i + 1] > sec) return i;
      i += 1;
    }
  }
  return reportIndexAt(v, sec);
};

/** 已知 sec 所在的报告下标 i 时判断是否在场（isPresent 的内核） */
export const isPresentAt = (v: Vessel, sec: number, i: number) => {
  if (i < 0) return false;
  if (i === v.t.length - 1) return sec - v.t[i] <= 60;
  return v.t[i + 1] - v.t[i] <= MAX_GAP_SEC;
};

/** sec 时刻是否在场：处于首末报告之间，且所在区间没有长时间断报 */
export const isPresent = (v: Vessel, sec: number) => isPresentAt(v, sec, reportIndexAt(v, sec));

/** 对地航速不低于 1 节算航行中（系泊船的 GPS 漂移通常在 0.1–0.5 节） */
export const UNDERWAY_KNOTS = 1;

export interface VesselState {
  lon: number;
  lat: number;
  /** 节；NaN = 未报 */
  sog: number;
  /** 船头朝向：优先用艏向，没有就用对地航向（度）；NaN = 都没有 */
  bearing: number;
  cog: number;
  heading: number;
  underway: boolean;
}

/**
 * 已知报告下标 i（且在场）时把 sec 时刻的状态写进 out，不新建对象：三维图层每帧给 300 艘船复用同一个 out
 */
export const writeStateAt = (v: Vessel, sec: number, i: number, out: VesselState): VesselState => {
  const j = Math.min(i + 1, v.t.length - 1);
  const f = j === i ? 0 : Math.min(1, Math.max(0, (sec - v.t[i]) / (v.t[j] - v.t[i])));
  const sog = v.sog[i];
  const heading = v.heading[i];
  const cog = v.cog[i];
  out.lon = v.lon[i] + (v.lon[j] - v.lon[i]) * f;
  out.lat = v.lat[i] + (v.lat[j] - v.lat[i]) * f;
  out.sog = sog;
  out.heading = heading;
  out.cog = cog;
  out.bearing = Number.isNaN(heading) ? cog : heading;
  out.underway = !Number.isNaN(sog) && sog >= UNDERWAY_KNOTS;
  return out;
};

export const stateAt = (v: Vessel, sec: number): VesselState | undefined => {
  const i = reportIndexAt(v, sec);
  if (!isPresentAt(v, sec, i)) return undefined;
  return writeStateAt(v, sec, i, {
    lon: 0,
    lat: 0,
    sog: 0,
    bearing: 0,
    cog: 0,
    heading: 0,
    underway: false,
  });
};

export type AisEventKind = 'appear' | 'vanish' | 'depart' | 'stop';

export interface AisEvent {
  id: string;
  mmsi: string;
  kind: AisEventKind;
  /** 相对窗口起点的秒数 */
  sec: number;
}

/** 状态至少持续这么久才算一次起航或停船，过滤掉靠泊时的走走停停 */
const RUN_SEC = 300;

/**
 * 从报告里推出事件：首次出现（窗口开始 10 分钟后才第一次报告）、消失（窗口结束前 10 分钟以上就不再报告）、
 * 起航（静止 ≥5 分钟后航速升到 3 节以上并保持 ≥5 分钟）、停船（反过来）。全部是对真实报告的判读。
 * 出现、消失的门槛与断线阈值一致（10 分钟）：B 类设备、锚泊船最慢 3 分钟才报一次，门槛低了开场会刷出一串假的「进入」
 */
export const deriveEvents = (ds: AisDataset): AisEvent[] => {
  const events: AisEvent[] = [];
  for (const v of ds.vessels) {
    const n = v.t.length;
    if (!n) continue;
    if (v.t[0] > MAX_GAP_SEC) events.push({ id: `${v.mmsi}-a`, mmsi: v.mmsi, kind: 'appear', sec: v.t[0] });
    if (v.t[n - 1] < ds.durationSec - MAX_GAP_SEC)
      events.push({ id: `${v.mmsi}-v`, mmsi: v.mmsi, kind: 'vanish', sec: v.t[n - 1] });
    // 连续段：still（≤0.5 节）/ moving（≥3 节），中间值和未报不改变当前段
    type Run = { state: 'still' | 'moving'; from: number; to: number };
    const runs: Run[] = [];
    for (let i = 0; i < n; i += 1) {
      const s = v.sog[i];
      const state = Number.isNaN(s) ? undefined : s <= 0.5 ? 'still' : s >= 3 ? 'moving' : undefined;
      if (!state) continue;
      const last = runs.at(-1);
      if (last && last.state === state) last.to = v.t[i];
      else runs.push({ state, from: v.t[i], to: v.t[i] });
    }
    const solid = runs.filter((r) => r.to - r.from >= RUN_SEC);
    for (let k = 1; k < solid.length; k += 1) {
      const prev = solid[k - 1];
      const cur = solid[k];
      if (prev.state === cur.state) continue;
      events.push({
        id: `${v.mmsi}-${cur.from}`,
        mmsi: v.mmsi,
        kind: cur.state === 'moving' ? 'depart' : 'stop',
        sec: cur.from,
      });
    }
  }
  return events.sort((a, b) => a.sec - b.sec || a.mmsi.localeCompare(b.mmsi));
};

/** 港口当地时间（太平洋夏令时，UTC−7；数据窗口在 6 月，不跨夏令时切换） */
export const PORT_UTC_OFFSET_HOURS = -7;

export const portClock = (ds: AisDataset, sec: number, withSeconds = false) => {
  const d = new Date(ds.startMs + sec * 1000 + PORT_UTC_OFFSET_HOURS * 3_600_000);
  const pad = (x: number) => String(x).padStart(2, '0');
  const hm = `${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}`;
  return withSeconds ? `${hm}:${pad(d.getUTCSeconds())}` : hm;
};

export const vesselLabel = (v: Vessel) => v.name ?? `MMSI ${v.mmsi}`;
