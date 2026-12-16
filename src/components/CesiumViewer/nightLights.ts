/** 夜间灯光的淡入区间（相机离地高度，米）：低于 FADE_LOW 全是街道底图，高于 FADE_HIGH 全是夜景。
 *  下限取街区尺度（热力图 78 km、轨迹 190 km 的定妆镜头仍以街道为主），上限取省域尺度。 */
export const NIGHT_FADE_LOW = 160_000;
export const NIGHT_FADE_HIGH = 650_000;

/** 相机高度 → 夜景层透明度（0..1，线性）。高度未知时按远景处理 */
export const nightLightsAlpha = (height: number) => {
  if (!Number.isFinite(height)) return 1;
  return Math.min(1, Math.max(0, (height - NIGHT_FADE_LOW) / (NIGHT_FADE_HIGH - NIGHT_FADE_LOW)));
};
