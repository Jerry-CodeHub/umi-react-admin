/**
 * 地图视图状态 ⇄ URL 查询串（借鉴 kepler.gl / uMap / OSM 官网的「地址即视图」）：
 * 缩放、中心、状态筛选、底图、热力开关都写回地址栏，复制链接给同事看到的就是同一个画面。
 * `focus` 永远排在第一位：设备页「在地图中定位」生成的就是 `?focus=DEV-…`，深链接与回归测试都按这个形状匹配。
 */
import type { DeviceStatus } from '@/services/types';

export type Basemap = 'light' | 'dark' | 'osm';

export interface MapViewState {
  focus?: string;
  status?: DeviceStatus;
  zoom?: number;
  center?: [number, number];
  /** 选中站点时，视野中心相对站点的偏移（度）；收件人把它加在自己有权看到的站点坐标上 */
  offset?: [number, number];
  basemap?: Basemap;
  heat?: boolean;
}

const STATUSES: readonly DeviceStatus[] = ['online', 'offline', 'fault'];
const BASEMAPS: readonly Basemap[] = ['light', 'dark', 'osm'];

/** Web Mercator 的纬度上限：地图能停到这里，地址栏就得能还原到这里 */
const MERCATOR_MAX_LAT = 85.0511287798;

const inRange = (value: number, min: number, max: number) => Number.isFinite(value) && value >= min && value <= max;

export const parseViewState = (search: string): MapViewState => {
  const params = new URLSearchParams(search);
  const state: MapViewState = {};
  const focus = params.get('focus')?.trim();
  if (focus) state.focus = focus;
  const status = params.get('status');
  if (status && (STATUSES as readonly string[]).includes(status)) state.status = status as DeviceStatus;
  const zoom = Number(params.get('z'));
  if (params.has('z') && inRange(zoom, 2, 20)) state.zoom = zoom;
  // 必须恰好两个非空分量：`?c=116,` 不能被 Number('') 读成赤道上的 [116, 0]
  const parts = (params.get('c') ?? '').split(',');
  if (parts.length === 2 && parts.every((part) => part.trim() !== '')) {
    const [lng, lat] = parts.map(Number);
    if (inRange(lng, -180, 180) && inRange(lat, -MERCATOR_MAX_LAT, MERCATOR_MAX_LAT)) state.center = [lng, lat];
  }
  // 偏移只在带 focus 时有意义；限制在 ±10° 内，防止手改地址把视野甩出地图
  const offsetParts = (params.get('o') ?? '').split(',');
  if (state.focus && offsetParts.length === 2 && offsetParts.every((part) => part.trim() !== '')) {
    const [dLng, dLat] = offsetParts.map(Number);
    if (inRange(dLng, -10, 10) && inRange(dLat, -10, 10)) state.offset = [dLng, dLat];
  }
  const basemap = params.get('basemap');
  if (basemap && (BASEMAPS as readonly string[]).includes(basemap)) state.basemap = basemap as Basemap;
  if (params.get('heat') === '1') state.heat = true;
  return state;
};

/**
 * 没有选中站点时，分享链接里的中心只保留 2 位小数（纬向约 1.1 公里），足够复现「看的是哪一片」。
 * 选中站点时不写绝对中心，只写相对站点的偏移 `o`：站点坐标受权限控制（无权限者拿到约 10 公里格网的
 * 粗化坐标，见 services/types），偏移本身不含站点位置，收件人在自己有权看到的坐标上还原视野。
 */
export const SHARE_CENTER_DIGITS = 2;

/** 把经纬度取整到分享精度；同时用于判断视野中心是否「就停在」某个站点上 */
export const roundShareCenter = ([lng, lat]: [number, number]): [number, number] => [
  Number(lng.toFixed(SHARE_CENTER_DIGITS)),
  Number(lat.toFixed(SHARE_CENTER_DIGITS)),
];

/**
 * 只写和默认值不同的字段，地址栏保持短；中心按 SHARE_CENTER_DIGITS 取整。
 * `defaultBasemap` 随主题变化（浅色主题默认 light，暗色主题默认 dark），等于默认值时不写。
 */
export const serializeViewState = (state: MapViewState, defaultBasemap: Basemap) => {
  const params = new URLSearchParams();
  if (state.focus) params.set('focus', state.focus);
  if (state.status) params.set('status', state.status);
  if (state.zoom !== undefined) params.set('z', state.zoom.toFixed(2).replace(/\.?0+$/, ''));
  if (state.center) params.set('c', state.center.map((v) => v.toFixed(SHARE_CENTER_DIGITS)).join(','));
  if (state.focus && state.offset) params.set('o', state.offset.map((v) => v.toFixed(4)).join(','));
  if (state.basemap && state.basemap !== defaultBasemap) params.set('basemap', state.basemap);
  if (state.heat) params.set('heat', '1');
  const query = params.toString().replace(/%2C/g, ',');
  return query ? `?${query}` : '';
};
