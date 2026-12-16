/**
 * 洛杉矶盆地基站数据（public/data/map/la-cells.json，OpenCelliD CC BY-SA 4.0，由 scripts/map-data/build.mjs 生成）。
 * 文件是列式的整数数组（经纬度 ×1e5 再差分、下标编码），这里解码成类型化数组，不为两万多个小区各建一个对象。
 * 位置是 OpenCelliD 按众包测量估算的小区位置，不是铁塔的实测坐标；界面上的数据来源角标会写明这一点。
 */

export type OperatorKey = 'tmobile' | 'att' | 'verizon' | 'boost' | 'other';
export type Radio = 'NR' | 'LTE' | 'UMTS' | 'GSM' | 'CDMA';

export interface CellMeta {
  source: string;
  license: string;
  attribution: string;
  sourceSha256: string;
  bbox: [number, number, number, number];
  count: number;
  /** 数据快照日（Unix 天数） */
  snapshotDay: number;
}

interface RawCells {
  meta: CellMeta;
  operators: { key: OperatorKey; name: string }[];
  radios: Radio[];
  plmns: string[];
  plmnOp: number[];
  areas: number[];
  /** 差分编码 */
  lon: number[];
  /** 差分编码 */
  lat: number[];
  radio: number[];
  plmn: number[];
  area: number[];
  cell: number[];
  range: number[];
  samples: number[];
  /** 距快照日的天数 */
  age: number[];
}

export interface CellDataset {
  meta: CellMeta;
  count: number;
  operators: OperatorKey[];
  radios: Radio[];
  plmns: string[];
  lon: Float64Array;
  lat: Float64Array;
  radio: Uint8Array;
  op: Uint8Array;
  plmn: Uint8Array;
  area: number[];
  cell: number[];
  /** OpenCelliD 估算的覆盖半径（米） */
  range: Uint32Array;
  samples: Uint32Array;
  /** 最近一次被测到的日期，Unix 天数 */
  updated: Uint16Array;
  /** 数据快照日（最大的 updated），「多久没被测到」以它为基准，不以浏览器当天为基准 */
  snapshotDay: number;
  /** 同一位置（经纬度完全相同）的小区共用一个站址编号 */
  site: Int32Array;
  siteCount: number;
}

/** 品牌色：分析时一眼认出运营商；其他运营商用中性灰 */
export const OPERATOR_COLOR: Record<OperatorKey, string> = {
  tmobile: '#e20074',
  att: '#00a8e0',
  verizon: '#ee1c25',
  boost: '#f7931e',
  other: '#8c8c8c',
};

export const RADIO_COLOR: Record<Radio, string> = {
  NR: '#7c5cff',
  LTE: '#13a8a8',
  UMTS: '#d48806',
  GSM: '#8c8c8c',
  CDMA: '#8c8c8c',
};

export const RADIO_GENERATION: Record<Radio, string> = { NR: '5G', LTE: '4G', UMTS: '3G', GSM: '2G', CDMA: '2G' };

export const decodeCells = (raw: RawCells): CellDataset => {
  const count = raw.lon.length;
  const lon = new Float64Array(count);
  const lat = new Float64Array(count);
  const site = new Int32Array(count);
  const op = new Uint8Array(count);
  const area: number[] = new Array(count);
  const updated = new Uint16Array(count);
  const siteIndex = new Map<number, number>();
  const snapshotDay = raw.meta.snapshotDay;
  let x = 0;
  let y = 0;
  for (let i = 0; i < count; i += 1) {
    x += raw.lon[i];
    y += raw.lat[i];
    lon[i] = x / 1e5;
    lat[i] = y / 1e5;
    op[i] = raw.plmnOp[raw.plmn[i]];
    area[i] = raw.areas[raw.area[i]];
    updated[i] = snapshotDay - raw.age[i];
    // 1e5 网格里经度最多 36,000,000 个取值：组合键在安全整数范围内
    const key = x * 40_000_000 + y;
    let s = siteIndex.get(key);
    if (s === undefined) {
      s = siteIndex.size;
      siteIndex.set(key, s);
    }
    site[i] = s;
  }
  return {
    meta: raw.meta,
    count,
    operators: raw.operators.map((o) => o.key),
    radios: raw.radios,
    plmns: raw.plmns,
    lon,
    lat,
    radio: Uint8Array.from(raw.radio),
    op,
    plmn: Uint8Array.from(raw.plmn),
    area,
    cell: raw.cell,
    range: Uint32Array.from(raw.range),
    samples: Uint32Array.from(raw.samples),
    updated,
    snapshotDay,
    site,
    siteCount: siteIndex.size,
  };
};

let pending: Promise<CellDataset> | undefined;

/** 整个会话只下载、解码一次（约 280 KB gzip）；失败后允许重试 */
export const loadCells = () => {
  pending ??= fetch(`${PUBLIC_PATH}data/map/la-cells.json`)
    .then((res) => {
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return res.json() as Promise<RawCells>;
    })
    .then(decodeCells)
    .catch((error: unknown) => {
      pending = undefined;
      throw error;
    });
  return pending;
};

export const operatorOf = (ds: CellDataset, i: number): OperatorKey => ds.operators[ds.op[i]];
export const radioOf = (ds: CellDataset, i: number): Radio => ds.radios[ds.radio[i]];
export const plmnOf = (ds: CellDataset, i: number) => ds.plmns[ds.plmn[i]];

/** 小区全局键：PLMN-区域码-小区号，跨运营商唯一；用于地址栏和表格行键 */
export const cellKey = (ds: CellDataset, i: number) => `${plmnOf(ds, i)}-${ds.area[i]}-${ds.cell[i]}`;

export const findCell = (ds: CellDataset, key: string) => {
  for (let i = 0; i < ds.count; i += 1) if (cellKey(ds, i) === key) return i;
  return -1;
};

/**
 * 小区号拆成运维人员习惯看的形式：
 * - LTE：28 位 ECI = eNB 号（高 20 位）+ 扇区号（低 8 位）；
 * - UMTS：28 位 = RNC 号（高 12 位）+ 小区号（低 16 位）；
 * - NR / GSM / CDMA：gNB 号位长因运营商配置而异，GSM 本身就是短号，原样显示。
 */
export const cellParts = (ds: CellDataset, i: number): { node?: number; local?: number } => {
  const id = ds.cell[i];
  switch (radioOf(ds, i)) {
    case 'LTE':
      return { node: Math.floor(id / 256), local: id % 256 };
    case 'UMTS':
      return { node: Math.floor(id / 65536), local: id % 65536 };
    default:
      return {};
  }
};

export const dayToIso = (day: number) => new Date(day * 86_400_000).toISOString().slice(0, 10);

export type Freshness = 'all' | 'recent' | 'stale';
/** 快照前 90 天内被测到算「近期活跃」，否则「久未测到」（可能已拆除、改频或只是没人路过） */
export const STALE_DAYS = 90;
export const isStale = (ds: CellDataset, i: number) => ds.snapshotDay - ds.updated[i] > STALE_DAYS;

export interface CellFilter {
  operators: ReadonlySet<OperatorKey>;
  radios: ReadonlySet<Radio>;
  freshness: Freshness;
}

export const matches = (ds: CellDataset, i: number, filter: CellFilter) => {
  if (!filter.operators.has(operatorOf(ds, i)) || !filter.radios.has(radioOf(ds, i))) return false;
  if (filter.freshness === 'all') return true;
  return isStale(ds, i) === (filter.freshness === 'stale');
};

export const filterCells = (ds: CellDataset, filter: CellFilter) => {
  const out: number[] = [];
  for (let i = 0; i < ds.count; i += 1) if (matches(ds, i, filter)) out.push(i);
  return out;
};

export interface CellStats {
  total: number;
  sites: number;
  byOperator: Record<OperatorKey, number>;
  byRadio: Record<Radio, number>;
  stale: number;
}

export const cellStats = (ds: CellDataset, indices: Iterable<number>): CellStats => {
  const byOperator: Record<OperatorKey, number> = { tmobile: 0, att: 0, verizon: 0, boost: 0, other: 0 };
  const byRadio: Record<Radio, number> = { NR: 0, LTE: 0, UMTS: 0, GSM: 0, CDMA: 0 };
  const sites = new Set<number>();
  let total = 0;
  let stale = 0;
  for (const i of indices) {
    total += 1;
    byOperator[operatorOf(ds, i)] += 1;
    byRadio[radioOf(ds, i)] += 1;
    sites.add(ds.site[i]);
    if (isStale(ds, i)) stale += 1;
  }
  return { total, sites: sites.size, byOperator, byRadio, stale };
};

/** 同址小区（同一经纬度），按制式、扇区排序 */
export const coSited = (ds: CellDataset, i: number) => {
  const out: number[] = [];
  for (let j = 0; j < ds.count; j += 1) if (ds.site[j] === ds.site[i]) out.push(j);
  return out.sort((a, b) => ds.radio[a] - ds.radio[b] || ds.cell[a] - ds.cell[b]);
};

// CC BY-SA：CSV 也逐行带上署名与许可（和 GeoJSON 导出一致），标准 CSV 解析器照常能读
const CSV_HEADER = [
  'plmn',
  'operator',
  'radio',
  'area',
  'cell',
  'lon',
  'lat',
  'range_m',
  'samples',
  'updated',
  'attribution',
  'license',
];

const csvCell = (value: string | number) => {
  const text = String(value);
  return /[",\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
};

export const toCsv = (ds: CellDataset, indices: readonly number[]) =>
  [
    CSV_HEADER.join(','),
    ...indices.map((i) =>
      [
        plmnOf(ds, i),
        operatorOf(ds, i),
        radioOf(ds, i),
        ds.area[i],
        ds.cell[i],
        ds.lon[i].toFixed(5),
        ds.lat[i].toFixed(5),
        ds.range[i],
        ds.samples[i],
        dayToIso(ds.updated[i]),
        ds.meta.attribution,
        ds.meta.license,
      ]
        .map(csvCell)
        .join(','),
    ),
  ].join('\n');

export const toGeoJson = (ds: CellDataset, indices: readonly number[]) =>
  JSON.stringify({
    type: 'FeatureCollection',
    // CC BY-SA：导出的数据继续带上署名与许可
    attribution: ds.meta.attribution,
    license: ds.meta.license,
    features: indices.map((i) => ({
      type: 'Feature',
      geometry: { type: 'Point', coordinates: [Number(ds.lon[i].toFixed(5)), Number(ds.lat[i].toFixed(5))] },
      properties: {
        plmn: plmnOf(ds, i),
        operator: operatorOf(ds, i),
        radio: radioOf(ds, i),
        area: ds.area[i],
        cell: ds.cell[i],
        range_m: ds.range[i],
        samples: ds.samples[i],
        updated: dayToIso(ds.updated[i]),
      },
    })),
  });

export const downloadText = (name: string, text: string, type: string) => {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
};
