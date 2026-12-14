/**
 * 状态环形聚合点（借鉴 Leaflet.markercluster 的「数字气泡」与 kepler.gl 的分类环图）：
 * 几百个站缩到全国视图时，单色数字气泡只能告诉你「这里很多」；把簇画成按状态分段的环，
 * 一眼就能看出哪一簇里藏着故障站——这正是运维地图要回答的问题。
 */
import { DEVICE_STATUS_CSS } from '@/constants/semantic';
import type { DeviceStatus } from '@/services/types';
import { Fill, Icon, Stroke, Style, Text } from 'ol/style';

/** 画环的顺序：故障从 12 点钟方向开始，最先被看到 */
const ORDER: readonly DeviceStatus[] = ['fault', 'offline', 'online'];

export interface DonutSegment {
  status: DeviceStatus;
  /** 起止角（弧度），0 = 12 点钟方向，顺时针 */
  start: number;
  end: number;
}

/**
 * 按数量分段。异常段至少占 18°：一簇 80 个站里只有 1 个故障时，按比例只有 4.5°，
 * 在 32px 的环上不到 1 像素——看不见的提示等于没有提示。
 */
export const donutSegments = (counts: Record<DeviceStatus, number>, minAnomalyRad = Math.PI / 10): DonutSegment[] => {
  const total = ORDER.reduce((sum, status) => sum + counts[status], 0);
  if (total === 0) return [];
  const present = ORDER.filter((status) => counts[status] > 0);
  const raw = present.map((status) => (counts[status] / total) * Math.PI * 2);
  const boosted = present.map((status, i) => (status !== 'online' ? Math.max(raw[i], minAnomalyRad) : raw[i]));
  const extra = boosted.reduce((s, v) => s + v, 0) - Math.PI * 2;
  // 补给异常段的角度从在线段里扣回；没有在线段（全是异常）时按比例收缩
  const onlineIndex = present.indexOf('online');
  if (extra > 0) {
    if (onlineIndex >= 0 && boosted[onlineIndex] - extra > 0) boosted[onlineIndex] -= extra;
    else {
      const scale = (Math.PI * 2) / (extra + Math.PI * 2);
      boosted.forEach((_, i) => (boosted[i] *= scale));
    }
  }
  let angle = 0;
  return present.map((status, i) => {
    const segment = { status, start: angle, end: angle + boosted[i] };
    angle += boosted[i];
    return segment;
  });
};

/** 半径随数量对数增长，16–30px，避免全国视图里北京一簇大到盖住半个华北 */
export const clusterRadius = (total: number) => Math.round(Math.min(30, 14 + Math.log2(Math.max(1, total)) * 2.6));

const cache = new Map<string, Style>();

/** 带状态环的簇样式；同一组计数共享一个 Style（OpenLayers 推荐复用样式对象） */
export const clusterStyle = (counts: Record<DeviceStatus, number>, dark: boolean): Style => {
  const key = `${counts.online}/${counts.offline}/${counts.fault}/${dark ? 1 : 0}`;
  const hit = cache.get(key);
  if (hit) return hit;
  const total = counts.online + counts.offline + counts.fault;
  const radius = clusterRadius(total);
  const ring = Math.max(4, Math.round(radius * 0.32));
  const ratio = typeof window === 'undefined' ? 1 : Math.min(2, window.devicePixelRatio || 1);
  const size = (radius + 2) * 2;
  const canvas = document.createElement('canvas');
  canvas.width = size * ratio;
  canvas.height = size * ratio;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.scale(ratio, ratio);
    const c = size / 2;
    // 内芯：半透明底，数字在任何底图上都读得清
    ctx.beginPath();
    ctx.arc(c, c, radius - ring / 2, 0, Math.PI * 2);
    ctx.fillStyle = dark ? 'rgba(20,24,33,0.88)' : 'rgba(255,255,255,0.92)';
    ctx.fill();
    ctx.lineWidth = ring;
    donutSegments(counts).forEach(({ status, start, end }) => {
      ctx.beginPath();
      ctx.arc(c, c, radius - ring / 2, start - Math.PI / 2, end - Math.PI / 2);
      ctx.strokeStyle = DEVICE_STATUS_CSS[status];
      ctx.stroke();
    });
    // 外描边：环和底图之间留一道细缝，密集处相邻的簇不会粘成一团
    ctx.beginPath();
    ctx.arc(c, c, radius, 0, Math.PI * 2);
    ctx.lineWidth = 1;
    ctx.strokeStyle = dark ? 'rgba(0,0,0,0.6)' : 'rgba(255,255,255,0.9)';
    ctx.stroke();
  }
  const style = new Style({
    image: new Icon({ img: canvas, size: [canvas.width, canvas.height], scale: 1 / ratio }),
    text: new Text({
      text: String(total),
      font: `600 ${radius > 20 ? 13 : 12}px system-ui, sans-serif`,
      fill: new Fill({ color: dark ? '#f0f0f0' : '#1f1f1f' }),
      stroke: new Stroke({ color: dark ? 'rgba(20,24,33,0.6)' : 'rgba(255,255,255,0.6)', width: 2 }),
    }),
    // 含故障的簇压在其他簇上面
    zIndex: 10 + (counts.fault > 0 ? 2 : counts.offline > 0 ? 1 : 0),
  });
  cache.set(key, style);
  return style;
};
