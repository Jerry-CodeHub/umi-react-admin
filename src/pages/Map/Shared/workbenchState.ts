/**
 * 地图工作台的「地址即视图」（kepler.gl / Felt / OSM 官网的做法）：缩放、中心、筛选、着色、底图、
 * 选中的小区、表格开关都写进查询串，复制链接给同事看到的就是同一个画面。只写和默认值不同的字段。
 */
import type { Freshness, OperatorKey, Radio } from './cellData';

export type Basemap = 'light' | 'dark' | 'osm';
export type ColorBy = 'operator' | 'radio';

export interface WorkbenchState {
  zoom?: number;
  center?: [number, number];
  operators?: OperatorKey[];
  radios?: Radio[];
  freshness?: Freshness;
  colorBy?: ColorBy;
  basemap?: Basemap;
  cell?: string;
  /** 底部表格默认展开；只有收起时才写进地址栏 */
  table?: boolean;
}

export const ALL_OPERATORS: readonly OperatorKey[] = ['tmobile', 'att', 'verizon', 'boost', 'other'];
export const ALL_RADIOS: readonly Radio[] = ['NR', 'LTE', 'UMTS', 'GSM', 'CDMA'];
const FRESHNESS: readonly Freshness[] = ['all', 'recent', 'stale'];
const BASEMAPS: readonly Basemap[] = ['light', 'dark', 'osm'];

const pickList = <T extends string>(value: string | null, allowed: readonly T[]) => {
  if (value === null) return undefined;
  const items = value.split(',').filter((v): v is T => (allowed as readonly string[]).includes(v));
  return [...new Set(items)];
};

const inRange = (v: number, min: number, max: number) => Number.isFinite(v) && v >= min && v <= max;

export const parseWorkbenchState = (search: string): WorkbenchState => {
  const p = new URLSearchParams(search);
  const state: WorkbenchState = {};
  const zoom = Number(p.get('z'));
  if (p.has('z') && inRange(zoom, 2, 20)) state.zoom = zoom;
  const parts = (p.get('c') ?? '').split(',');
  if (parts.length === 2 && parts.every((x) => x.trim() !== '')) {
    const [lng, lat] = parts.map(Number);
    if (inRange(lng, -180, 180) && inRange(lat, -85, 85)) state.center = [lng, lat];
  }
  state.operators = pickList(p.get('op'), ALL_OPERATORS);
  state.radios = pickList(p.get('rat'), ALL_RADIOS);
  const fresh = p.get('fresh');
  if (fresh && (FRESHNESS as readonly string[]).includes(fresh)) state.freshness = fresh as Freshness;
  if (p.get('color') === 'radio') state.colorBy = 'radio';
  const basemap = p.get('basemap');
  if (basemap && (BASEMAPS as readonly string[]).includes(basemap)) state.basemap = basemap as Basemap;
  const cell = p.get('cell')?.trim();
  if (cell && /^\d{3}-\d{3}-\d+-\d+$/.test(cell)) state.cell = cell;
  // 属性表默认收起：table=1 记住「展开」；旧链接里的 table=0 仍按收起读
  if (p.get('table') === '1') state.table = true;
  else if (p.get('table') === '0') state.table = false;
  if (!state.operators) delete state.operators;
  if (!state.radios) delete state.radios;
  return state;
};

const sameSet = (a: readonly string[] | undefined, all: readonly string[]) =>
  !a || (a.length === all.length && all.every((x) => a.includes(x)));

export const serializeWorkbenchState = (state: WorkbenchState, defaultBasemap: Basemap) => {
  const p = new URLSearchParams();
  if (state.cell) p.set('cell', state.cell);
  if (state.zoom !== undefined) p.set('z', state.zoom.toFixed(2).replace(/\.?0+$/, ''));
  // 中心取整到 0.01°（约 1 公里），够复现「看的是哪一片」，地址栏也短
  if (state.center) p.set('c', state.center.map((v) => v.toFixed(2)).join(','));
  if (!sameSet(state.operators, ALL_OPERATORS))
    p.set('op', ALL_OPERATORS.filter((o) => state.operators?.includes(o)).join(','));
  if (!sameSet(state.radios, ALL_RADIOS)) p.set('rat', ALL_RADIOS.filter((r) => state.radios?.includes(r)).join(','));
  if (state.freshness && state.freshness !== 'all') p.set('fresh', state.freshness);
  if (state.colorBy === 'radio') p.set('color', 'radio');
  if (state.basemap && state.basemap !== defaultBasemap) p.set('basemap', state.basemap);
  if (state.table) p.set('table', '1');
  const query = p.toString().replace(/%2C/g, ',');
  return query ? `?${query}` : '';
};
