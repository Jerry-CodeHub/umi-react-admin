/**
 * 三维场景的像素预算。
 *
 * Cesium 每帧的片元开销与绘制缓冲像素数成正比：地球瓦片、半透明贴地面、泛光后处理、FXAA
 * 全按像素计费。Retina 笔记本上全屏按设备像素出图约 6–9 MP，是 1080p 的 3–4 倍，六个场景
 * 在中端显卡上掉到 20 帧上下、拖动发黏。这里把绘制缓冲封顶在 PIXEL_BUDGET：
 * - 1080p 及以下的窗口照常 1:1（像素比 1，标签与细线的清晰度不变）；
 * - Retina 大窗口自动落到 1.2–1.4 倍，仍比按 CSS 像素出图清楚，片元开销降到原来的 40% 左右；
 * - 像素比永远不低于 1，也不高于 2（DPR 3 的手机不跑满 9 倍片元）。
 */
export const PIXEL_BUDGET = 2_400_000;

/** 给定画布 CSS 尺寸与设备像素比，返回实际出图的像素比 */
export const renderPixelRatio = (cssWidth: number, cssHeight: number, devicePixelRatio: number) => {
  const dpr = Math.min(2, Math.max(1, devicePixelRatio || 1));
  const area = cssWidth * cssHeight;
  if (!(area > 0)) return dpr;
  return Math.min(dpr, Math.max(1, Math.sqrt(PIXEL_BUDGET / area)));
};
