/**
 * 工作台的要素样式。样式对象按「颜色 × 状态」缓存复用：两万多个点每帧都 new Style 是 OpenLayers 拖动卡顿的常见原因。
 */
import { Circle, Fill, Stroke, Style } from 'ol/style';
import { pointRadius } from './pick';

/** 六档顺序色（kepler.gl 的做法：密度用单色相由浅到深，不和运营商品牌色混用） */
export const HEX_PALETTE = {
  light: ['#d9f0ea', '#a8dccf', '#6fc2b1', '#3aa093', '#1b7c74', '#0b5550'],
  dark: ['#18383d', '#1d5458', '#237470', '#2f9a85', '#5cc09a', '#b4e9b4'],
};

const cache = new Map<string, Style>();
const cached = (key: string, make: () => Style) => {
  let style = cache.get(key);
  if (!style) {
    style = make();
    cache.set(key, style);
  }
  return style;
};

export const hexStyle = (fill: string, dark: boolean) =>
  cached(
    `hex:${fill}:${dark}`,
    () =>
      new Style({
        fill: new Fill({ color: `${fill}c8` }),
        stroke: new Stroke({ color: dark ? 'rgba(0,0,0,0.35)' : 'rgba(255,255,255,0.7)', width: 0.75 }),
      }),
  );

export const pointStyle = (color: string, dark: boolean, dimmed: boolean, zoom: number) => {
  const radius = pointRadius(zoom);
  return cached(`pt:${color}:${dark}:${dimmed}:${radius}`, () =>
    dimmed
      ? new Style({
          image: new Circle({ radius: radius - 1, fill: new Fill({ color: dark ? '#5a5a5a99' : '#bfbfbf99' }) }),
        })
      : new Style({
          image: new Circle({
            radius,
            fill: new Fill({ color }),
            stroke: new Stroke({ color: dark ? 'rgba(0,0,0,0.6)' : 'rgba(255,255,255,0.9)', width: 1 }),
          }),
        }),
  );
};

export const ringStyle = (color: string, radius: number, width = 2.5) =>
  cached(
    `ring:${color}:${radius}:${width}`,
    () => new Style({ image: new Circle({ radius, stroke: new Stroke({ color, width }) }), zIndex: 3 }),
  );

export const coverageStyle = (color: string) =>
  cached(
    `cov:${color}`,
    () =>
      new Style({
        fill: new Fill({ color: `${color}14` }),
        stroke: new Stroke({ color, width: 1.5, lineDash: [6, 5] }),
      }),
  );

export const shapeStyle = (color: string) =>
  cached(
    `shape:${color}`,
    () => new Style({ fill: new Fill({ color: `${color}10` }), stroke: new Stroke({ color, width: 2 }) }),
  );
