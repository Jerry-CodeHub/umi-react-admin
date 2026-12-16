/** Cesium 场景共用的连续量色带（密度 / 场强），取值在暗色底图上校验过对比度。 */

/** 数值色带（turbo 截断版）：密度/场强这类连续量的统一映射，避免五档色块的断裂感 */
export const RAMP_CSS = [
  '#2c7bb6',
  '#00a6ca',
  '#00ccbc',
  '#90eb9d',
  '#ffff8c',
  '#f9d057',
  '#f29e2e',
  '#e76818',
  '#d7191c',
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
