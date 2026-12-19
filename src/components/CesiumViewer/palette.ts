/** Cesium 场景共用的连续量色带（密度 / 场强），取值在暗色底图上校验过对比度。 */

/**
 * 数值色带（仿 magma / inferno 的单调亮度色带）：暗紫 → 品红 → 橙 → 淡黄。
 * 亮度单调上升，暗底图上「越亮越多」一眼可读，也不会像彩虹色带那样在中段制造假的分界；
 * 最暗一端仍比暗色底图亮一档，稀疏的格子不会融进底图。
 */
export const RAMP_CSS = [
  '#3a2a7a',
  '#5a2a96',
  '#7e2f9a',
  '#a63a8e',
  '#cc4c74',
  '#ea6a52',
  '#f9933a',
  '#fcc04a',
  '#fdf0a6',
];

/** 连续量 → 色带插值（0..1），返回 css 颜色 */
export const rampColor = (ratio: number) => {
  const t = Math.min(1, Math.max(0, ratio)) * (RAMP_CSS.length - 1);
  const i = Math.floor(t);
  if (i >= RAMP_CSS.length - 1) return RAMP_CSS[RAMP_CSS.length - 1];
  const frac = t - i;
  const parse = (css: string) => {
    const n = parseInt(css.slice(1), 16);
    return [(n >> 16) & 0xff, (n >> 8) & 0xff, n & 0xff];
  };
  const a = parse(RAMP_CSS[i]);
  const b = parse(RAMP_CSS[i + 1]);
  const mix = a.map((v, k) => Math.round(v + (b[k] - v) * frac));
  return `rgb(${mix[0]},${mix[1]},${mix[2]})`;
};

/** 色带 css 渐变（图例条用） */
export const rampGradientCss = () => `linear-gradient(90deg, ${RAMP_CSS.join(', ')})`;
